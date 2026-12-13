package qqbot

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/hex"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/internal/testdb"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

const (
	testAppID = "11111111"
	// QQ's documentation sample, with its published challenge signature.
	testSecret = "DG5g3B4j9X2KOErG"
)

var testTime = time.Unix(1725442341, 0)

func TestWebhookValidation(t *testing.T) {
	bot := newBot(config{appID: testAppID, appSecret: testSecret}, nil)
	t.Cleanup(bot.Close)
	bot.now = func() time.Time { return testTime }

	challenge := `{"d":{"plain_token":"Arq0D5A61EgUu4OxUvOp","event_ts":"1725442341"},"op":13}`
	w := performCallback(bot, challenge, testAppID, "", "")
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, "no-store", w.Header().Get("Cache-Control"))
	assert.JSONEq(t, `{"plain_token":"Arq0D5A61EgUu4OxUvOp","signature":"87befc99c42c651b3aac0278e71ada338433ae26fcb24307bdc5ad38c1adc2d01bcfcadc0842edac85e85205028a1132afe09280305f13aa6909ffc2d652c706"}`, w.Body.String())

	// Production uses the same key for both operations. Check that only the
	// QQ token format can reach the unsigned challenge signer.
	for _, body := range []string{
		`{"op":13,"d":{"plain_token":"{\"op\":0}","event_ts":"1725442341"}}`,
		`{"op":13,"d":{"plain_token":"valid","event_ts":"1725440000"}}`,
		`{"op":13,"d":{"plain_token":"valid","event_ts":"1725442341"}}{}`,
		`{"t":"GROUP_AT_MESSAGE_CREATE","d":{}}`,
	} {
		assert.Equal(t, http.StatusBadRequest, performCallback(bot, body, testAppID, "", "").Code)
	}
	assert.Equal(t, http.StatusUnauthorized, performCallback(bot, challenge, "incorrect-app", "", "").Code)
	assert.Equal(t, http.StatusRequestEntityTooLarge, performCallback(bot, strings.Repeat(" ", 64<<10+1), testAppID, "", "").Code)
}

func TestQQBotDiscoveredGroups(t *testing.T) {
	for _, backend := range []string{"memory", "redis"} {
		t.Run(backend, func(t *testing.T) {
			var redisClient *redis.Client
			if backend == "redis" {
				server := miniredis.RunT(t)
				redisClient = redis.NewClient(&redis.Options{Addr: server.Addr()})
				t.Cleanup(func() { require.NoError(t, redisClient.Close()) })
			}
			state := &Runtime{
				env: SettingsUpdate{
					PublicSettingsFields: PublicSettingsFields{
						AppID: testAppID, Groups: "already-allowed", Enabled: true, ChatSource: ChatSourceDisabled,
					},
					AppSecret: testSecret,
				},
				state:  func() string { return "" },
				redis:  redisClient,
				claims: callbackClaims{expires: make(map[string]time.Time)},
			}
			t.Cleanup(state.Close)
			now := testTime
			bot := state.currentBot()
			require.NotNil(t, bot)
			bot.now = func() time.Time { return now }
			recipient := state
			if backend == "redis" {
				recipient = &Runtime{env: state.env, state: state.state, redis: redisClient}
				t.Cleanup(recipient.Close)
				reader := recipient.currentBot()
				require.NotNil(t, reader)
				reader.now = func() time.Time { return now }
			}

			mention := `{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"1","group_openid":"new-group","content":"hello","author":{"member_openid":"member"}}}`
			joined := `{"op":0,"t":"GROUP_ADD_ROBOT","d":{"group_openid":"another-group"}}`
			assert.Equal(t, http.StatusUnauthorized, performCallback(state, mention, testAppID, "", "").Code)
			groups, err := recipient.DiscoveredGroups(t.Context())
			require.NoError(t, err)
			assert.Empty(t, groups)

			for _, body := range []string{mention, joined, mention} {
				now = now.Add(time.Second)
				timestamp, signature := signCallback(body, now)
				require.Equal(t, http.StatusOK, performCallback(state, body, testAppID, timestamp, signature).Code)
			}
			groups, err = recipient.DiscoveredGroups(t.Context())
			require.NoError(t, err)
			assert.Equal(t, []string{"new-group", "another-group"}, groups)

			now = now.Add(discoveredGroupTTL - time.Second)
			groups, err = recipient.DiscoveredGroups(t.Context())
			require.NoError(t, err)
			assert.Equal(t, []string{"new-group"}, groups)
		})
	}
}

func TestWebhookRejectsUnauthenticatedEvents(t *testing.T) {
	bot := newBot(config{appID: testAppID, appSecret: testSecret, groups: map[string]struct{}{"group": {}}}, nil)
	t.Cleanup(bot.Close)
	bot.now = func() time.Time { return testTime }
	body := `{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"1","group_openid":"group","content":"hello","author":{"member_openid":"member"}}}`
	now, signature := signCallback(body, testTime)
	stale, staleSignature := signCallback(body, testTime.Add(-6*time.Minute))
	future, futureSignature := signCallback(body, testTime.Add(2*time.Minute))
	for _, tt := range []struct {
		name      string
		body      string
		app       string
		timestamp string
		signature string
	}{
		{"unsigned", body, testAppID, "", ""},
		{"other app", body, "another-app", now, signature},
		{"tampered body", strings.Replace(body, "hello", "different", 1), testAppID, now, signature},
		{"expired", body, testAppID, stale, staleSignature},
		{"future", body, testAppID, future, futureSignature},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got := performCallback(bot, tt.body, tt.app, tt.timestamp, tt.signature)
			assert.Equal(t, http.StatusUnauthorized, got.Code)
		})
	}
}

func TestGroupReplyAndReplayProtection(t *testing.T) {
	require.NoError(t, i18n.Init())
	for _, mode := range []string{"memory", "shared Redis"} {
		t.Run(mode, func(t *testing.T) {
			type outboundReply struct {
				MsgID    string `json:"msg_id"`
				MsgSeq   int    `json:"msg_seq"`
				Content  string `json:"content"`
				MsgType  int    `json:"msg_type"`
				Markdown *struct {
					Content string `json:"content"`
				} `json:"markdown"`
				Keyboard *struct {
					Content struct {
						Rows []struct {
							Buttons []struct {
								Action struct {
									Type  int
									Data  string
									Enter *bool
								}
							}
						}
					}
				} `json:"keyboard"`
			}
			var mu sync.Mutex
			var replies []outboundReply
			var prompts []string
			tokenRequests := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, http.MethodPost, r.Method)
				mu.Lock()
				defer mu.Unlock()
				switch r.URL.Path {
				case "/app/getAppAccessToken":
					tokenRequests++
					var credentials map[string]string
					assert.NoError(t, common.DecodeJsonBody(r.Body, &credentials))
					assert.Equal(t, map[string]string{"appId": testAppID, "clientSecret": testSecret}, credentials)
					_, _ = io.WriteString(w, `{"access_token":"qq-token","expires_in":"7200"}`)
				case "/v2/groups/allowed/messages":
					assert.Equal(t, "QQBot qq-token", r.Header.Get("Authorization"))
					var reply outboundReply
					assert.NoError(t, common.DecodeJsonBody(r.Body, &reply))
					if reply.MsgID == "fallback" && reply.MsgType == 2 {
						w.WriteHeader(http.StatusForbidden)
						return
					}
					replies = append(replies, reply)
					_, _ = io.WriteString(w, `{"id":"qq-reply"}`)
				case "/v1/chat/completions":
					assert.Equal(t, "Bearer gateway-key", r.Header.Get("Authorization"))
					var chat struct {
						Model    string              `json:"model"`
						Messages []map[string]string `json:"messages"`
					}
					assert.NoError(t, common.DecodeJsonBody(r.Body, &chat))
					assert.Equal(t, "configured-model", chat.Model)
					if assert.Len(t, chat.Messages, 1) {
						assert.Equal(t, "user", chat.Messages[0]["role"])
						prompts = append(prompts, chat.Messages[0]["content"])
					}
					_, _ = io.WriteString(w, `{"choices":[{"message":{"content":"AI reply"}}]}`)
				default:
					t.Errorf("unexpected HTTP path %q", r.URL.Path)
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			t.Cleanup(server.Close)
			var redisClient *redis.Client
			if mode == "shared Redis" {
				redisClient = redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
				t.Cleanup(func() { require.NoError(t, redisClient.Close()) })
			}
			cfg := config{
				appID: testAppID, appSecret: testSecret, groups: map[string]struct{}{"allowed": {}},
				chatModel: "configured-model", chatKey: "gateway-key",
				chatURL: server.URL + "/v1/chat/completions",
			}
			bot := newBot(cfg, redisClient)
			t.Cleanup(bot.Close)
			bot.now, bot.qqAPI = func() time.Time { return testTime }, server.URL
			duplicateBot := bot
			if redisClient != nil {
				duplicateBot = newBot(cfg, redisClient)
				t.Cleanup(duplicateBot.Close)
				duplicateBot.now, duplicateBot.qqAPI = bot.now, bot.qqAPI
			}
			events := []struct {
				bot     *Bot
				payload string
			}{
				{bot, `{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"help","group_openid":"allowed","author":{"member_openid":"member"},"content":" /帮助 "}}`},
				{bot, `{"op":0,"t":"GROUP_MESSAGE_CREATE","d":{"id":"site","group_openid":"allowed","author":{"member_openid":"member"},"content":"官网"}}`},
				{bot, `{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"chat","group_openid":"allowed","author":{"member_openid":"member"},"content":"<@!bot> hello"}}`},
				{duplicateBot, `{"id":"retried-event","op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"chat","group_openid":"allowed","author":{"member_openid":"member"},"content":"<@!bot> hello"}}`},
				{bot, `{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"cooldown","group_openid":"allowed","author":{"member_openid":"member"},"content":"another question"}}`},
				{duplicateBot, `{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"group-cooldown","group_openid":"allowed","author":{"member_openid":"second-member"},"content":"different member"}}`},
				{bot, `{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"other","group_openid":"blocked","author":{"member_openid":"member"},"content":"no reply"}}`},
				{bot, `{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"bot","group_openid":"allowed","author":{"member_openid":"member","bot":true},"content":"no reply"}}`},
				{bot, `{"op":0,"t":"GROUP_MESSAGE_CREATE","d":{"id":"regular","group_openid":"allowed","content":"no reply"}}`},
				{bot, `{"op":0,"t":"GROUP_MESSAGE_CREATE","d":{"id":"greeting","group_openid":"allowed","author":{"member_openid":"member"},"content":"帮助 他一下"}}`},
				{bot, `{"op":0,"t":"GROUP_MESSAGE_CREATE","d":{"id":"unknown","group_openid":"allowed","author":{"member_openid":"member"},"content":"/other-bot-command"}}`},
				{bot, `{"op":0,"t":"GROUP_MESSAGE_CREATE","d":{"id":"blocked-command","group_openid":"blocked","author":{"member_openid":"member"},"content":"状态"}}`},
				{bot, `{"op":0,"t":"GROUP_MESSAGE_CREATE","d":{"id":"fallback","group_openid":"allowed","author":{"member_openid":"member"},"content":"/"}}`},
			}
			for _, event := range events {
				timestamp, signature := signCallback(event.payload, testTime)
				response := performCallback(event.bot, event.payload, testAppID, timestamp, signature)
				require.Equal(t, http.StatusOK, response.Code)
				assert.JSONEq(t, `{"op":12}`, response.Body.String())
				event.bot.jobs.Wait()
			}
			mu.Lock()
			defer mu.Unlock()
			require.Len(t, replies, 5)
			assert.Equal(t, []string{"hello"}, prompts)
			expectedTokenRequests := 1
			if duplicateBot != bot {
				expectedTokenRequests++
			}
			assert.Equal(t, expectedTokenRequests, tokenRequests)
			help := replies[0]
			assert.Equal(t, "help", help.MsgID)
			assert.Equal(t, 1, help.MsgSeq)
			assert.Equal(t, 2, help.MsgType)
			assert.Empty(t, help.Content)
			require.NotNil(t, help.Markdown)
			assert.Equal(t, "**机器人菜单**\n\n私聊发送「绑定」关联账号。 @ 我即可提问。", help.Markdown.Content)
			require.NotNil(t, help.Keyboard)
			var commands []string
			for _, row := range help.Keyboard.Content.Rows {
				for _, button := range row.Buttons {
					commands = append(commands, button.Action.Data)
					assert.Equal(t, 2, button.Action.Type)
					require.NotNil(t, button.Action.Enter)
					assert.True(t, *button.Action.Enter)
				}
			}
			assert.Equal(t, []string{"余额", "签到", "抽奖"}, commands)
			assert.Equal(t, outboundReply{
				MsgID: "fallback", MsgSeq: 1, Content: `机器人菜单
余额 · 签到 · 抽奖 [次数]
私聊发送「绑定」关联账号。 @ 我即可提问。`,
			}, replies[4])
			assert.Equal(t, outboundReply{MsgID: "chat", MsgSeq: 1, Content: "AI reply"}, replies[1])
			assert.Equal(t, outboundReply{MsgID: "cooldown", MsgSeq: 1, Content: i18n.Translate(i18n.LangZhCN, i18n.MsgQQBotChatCooldown)}, replies[2])
			assert.Equal(t, outboundReply{MsgID: "group-cooldown", MsgSeq: 1, Content: i18n.Translate(i18n.LangZhCN, i18n.MsgQQBotChatCooldown)}, replies[3])
		})
	}
}

func TestQQBotPublicSiteCommands(t *testing.T) {
	require.NoError(t, i18n.Init())
	previousLanguage := common.DefaultLanguage
	common.DefaultLanguage = i18n.LangEn
	t.Cleanup(func() { common.DefaultLanguage = previousLanguage })
	common.OptionMapRWMutex.Lock()
	previousOptions := common.OptionMap
	common.OptionMap = map[string]string{"ServerAddress": "https://dashboard.example"}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousOptions
		common.OptionMapRWMutex.Unlock()
	})

	gateway := gin.New()
	gateway.GET("/api/pricing", middleware.HeaderNavModuleAuth("pricing"), func(c *gin.Context) {
		assert.Empty(t, c.GetHeader("Authorization"))
		assert.Empty(t, c.GetHeader("Cookie"))
		c.Data(http.StatusOK, "application/json", []byte(`{"success":true,"data":[
		    {"model_name":"text/model","quota_type":0,"model_ratio":1.5,"completion_ratio":4,"cache_ratio":0.2,"enable_groups":["default"]},
		    {"model_name":"text-tiers","quota_type":0,"model_ratio":1,"completion_ratio":2,"billing_mode":"tiered_expr"},
		    {"model_name":"image-fixed","quota_type":1,"model_price":0.04}
		]}`))
	})
	gateway.GET("/api/uptime/status", middleware.SiteStatusTabAuth("uptime"), func(c *gin.Context) {
		assert.Equal(t, "requests", c.Query("source"))
		assert.Empty(t, c.GetHeader("Authorization"))
		c.Data(http.StatusOK, "application/json", []byte(`{"success":true,"request_stats":{"1h":{"has_data":true,"request_count":10,"success_rate":90},"by_group":{"default":{"1h":{"has_data":true,"request_count":8,"success_rate":87.5}}}}}`))
	})

	replies := make(chan string, 1)
	qq := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/app/getAppAccessToken":
			_, _ = io.WriteString(w, `{"access_token":"qq-token","expires_in":"7200"}`)
		case "/v2/groups/allowed/files":
			w.WriteHeader(http.StatusForbidden)
		case "/v2/groups/allowed/messages":
			var reply struct {
				Content  string
				Markdown struct{ Content string }
			}
			if assert.NoError(t, common.DecodeJsonBody(req.Body, &reply)) {
				replies <- reply.Content + reply.Markdown.Content
			}
			_, _ = io.WriteString(w, `{"id":"reply-id"}`)
		default:
			assert.Failf(t, "unexpected request", "%s", req.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(qq.Close)
	bot := newBot(config{
		appID: testAppID, appSecret: testSecret, groups: map[string]struct{}{"allowed": {}},
		gateway: gateway, chatModel: "configured-model", chatURL: qq.URL + "/v1/chat/completions", chatKey: "model-secret",
	}, nil)
	t.Cleanup(bot.Close)
	bot.now, bot.qqAPI = func() time.Time { return testTime }, qq.URL
	for i, tc := range []struct {
		command, policy    string
		includes, excludes []string
	}{
		{"帮助", "", []string{"**机器人菜单**", "私聊发送「绑定」"}, []string{"Mention me", "官网", "/", "斜杠"}},
		{"状态", "", []string{"网站状态", "default · 8 次请求"}, []string{"机器人在线", "text/model"}},
		{"状态 default", "", []string{"default · 8 次请求", "公开模型（1 个）：text/model"}, []string{"全部分组"}},
		{"/状态 default", "", []string{"default · 8 次请求", "公开模型（1 个）：text/model"}, []string{"全部分组"}},
		{"/状态 default", `{"pricing":{"requireAuth":true}}`, []string{"default · 8 次请求"}, []string{"text/model"}},
		{"/模型　TEXT", "", []string{"找到 2 个公开模型", "text/model", "text-tiers"}, []string{"image-fixed"}},
		{"/价格 text/model", "", []string{"输入 USD 3", "输出 USD 12", "USD 0.6", "/pricing/text%2Fmodel"}, nil},
		{"/price image-fixed", "", []string{"每次 USD 0.04"}, nil},
		{"/价格 text-tiers", "", []string{"完整计费规则", "/pricing/text-tiers"}, []string{"USD"}},
		{"/价格", "", []string{"价格 完整模型名"}, []string{"/价格"}},
		{"/价格 private-model", "", []string{"未找到模型", "模型 关键词"}, []string{"/模型"}},
		{"渠道状态", "", []string{"全部分组 · 10 次请求", "default · 8 次请求 · 成功率 87.5%"}, nil},
		{"/渠道状态 default", "", []string{"default · 8 次请求"}, []string{"全部分组"}},
		{"/channels no-samples", "", []string{"暂无样本"}, []string{"0.0%"}},
		{"/模型", `{"pricing":{"requireAuth":true}}`, []string{"本站未公开此信息"}, []string{"text/model"}},
		{"/渠道状态", `{"siteStatus":{"tabs":{"uptime":false}}}`, []string{"本站未公开此信息"}, []string{"全部分组"}},
	} {
		t.Run(tc.command, func(t *testing.T) {
			common.OptionMapRWMutex.Lock()
			common.OptionMap["HeaderNavModules"] = tc.policy
			common.OptionMapRWMutex.Unlock()
			eventType := groupAtMessageCreate
			if tc.command != "渠道状态" {
				eventType = groupMessageCreate
			}
			data, err := common.Marshal(map[string]any{
				"op": 0, "t": eventType, "d": map[string]any{
					"id": strconv.Itoa(i), "group_openid": "allowed", "content": tc.command,
					"author": map[string]string{"member_openid": "member"},
				},
			})
			require.NoError(t, err)
			body := string(data)
			ts, signature := signCallback(body, testTime)
			require.Equal(t, http.StatusOK, performCallback(bot, body, testAppID, ts, signature).Code)
			bot.jobs.Wait()
			require.Len(t, replies, 1)
			reply := <-replies
			for _, text := range tc.includes {
				assert.Contains(t, reply, text)
			}
			for _, text := range tc.excludes {
				assert.NotContains(t, reply, text)
			}
		})
	}
}

func TestQQBotPersonalRepliesAndNotificationsUseSeparateTargets(t *testing.T) {
	require.NoError(t, i18n.Init())
	type outbound struct {
		path, messageID, content string
	}
	sent := make(chan outbound, 3)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/app/getAppAccessToken" {
			_, _ = io.WriteString(w, `{"access_token":"qq-token","expires_in":"7200"}`)
			return
		}
		var request struct {
			MessageID string `json:"msg_id"`
			Content   string `json:"content"`
		}
		assert.NoError(t, common.DecodeJsonBody(r.Body, &request))
		sent <- outbound{r.URL.Path, request.MessageID, request.Content}
		_, _ = io.WriteString(w, `{"id":"qq-reply"}`)
	}))
	t.Cleanup(server.Close)
	settings := SettingsUpdate{
		PublicSettingsFields: PublicSettingsFields{
			AppID: testAppID, Enabled: true, Groups: "allowed, other", NotifyGroups: "other, other", ChatSource: ChatSourceDisabled,
		}, AppSecret: testSecret,
	}
	cfg, err := settings.compile("localhost", "3001")
	require.NoError(t, err)
	invalid := settings
	invalid.NotifyGroups = "unknown"
	_, err = invalid.compile("localhost", "3001")
	require.ErrorContains(t, err, "allowed QQ groups")
	bot := newBot(cfg, nil)
	t.Cleanup(bot.Close)
	bot.now, bot.qqAPI = func() time.Time { return testTime }, server.URL
	for _, body := range []string{
		`{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"group","group_openid":"allowed","content":"/绑定 test@example.com","author":{"member_openid":"member"}}}`,
		`{"op":0,"t":"C2C_MESSAGE_CREATE","d":{"id":"private","content":"/帮助","author":{"user_openid":"private-user"}}}`,
	} {
		ts, sig := signCallback(body, testTime)
		require.Equal(t, http.StatusOK, performCallback(bot, body, testAppID, ts, sig).Code)
		bot.jobs.Wait()
	}
	bot.deliverChannelNotice(channelNotice{id: 3, name: "Test channel", status: common.ChannelStatusAutoDisabled})
	require.Len(t, sent, 3)
	assert.Equal(t, outbound{"/v2/groups/allowed/messages", "group", i18n.Translate(i18n.LangZhCN, i18n.MsgQQBotGroupBindingRequired)}, <-sent)
	assert.Equal(t, outbound{"/v2/users/private-user/messages", "private", "绑定 · 余额 · 签到 · 抽奖 [次数]"}, <-sent)
	assert.Equal(t, outbound{"/v2/groups/other/messages", "", i18n.Translate(i18n.LangZhCN, i18n.MsgQQBotChannelFault, map[string]any{"Name": "Test channel"})}, <-sent)
}

func TestQQBotCatalogNotices(t *testing.T) {
	require.NoError(t, i18n.Init())
	pricing := `{"success":true,"group_ratio":{"default":1},"data":[{"model_name":"old"},{"model_name":"shared","enable_groups":["default"],"group_request_prices":{"default":0.1}}]}`
	pricingStatus := http.StatusOK
	bot := newBot(config{
		appID: testAppID, appSecret: testSecret, notifyGroups: []string{"notices", "retry"},
		gateway: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			assert.Equal(t, "/api/pricing", r.URL.Path)
			assert.Empty(t, r.Header.Get("Authorization"))
			w.WriteHeader(pricingStatus)
			_, _ = io.WriteString(w, pricing)
		}),
	}, nil)
	t.Cleanup(bot.Close)
	notices := make(map[string][]string)
	canDeliver := false
	bot.qqClient.Transport = modelListTransport(func(r *http.Request) (*http.Response, error) {
		defer r.Body.Close()
		response := `{"access_token":"qq-token","expires_in":"7200"}`
		if r.URL.Path != "/app/getAppAccessToken" {
			assert.Contains(t, []string{"/v2/groups/notices/messages", "/v2/groups/retry/messages"}, r.URL.Path)
			if r.URL.Path == "/v2/groups/retry/messages" && !canDeliver {
				return &http.Response{StatusCode: http.StatusServiceUnavailable, Body: http.NoBody}, nil
			}
			var payload struct{ Content string }
			assert.NoError(t, common.DecodeJsonBody(r.Body, &payload))
			notices[r.URL.Path] = append(notices[r.URL.Path], payload.Content)
			response = `{"id":"qq-notice"}`
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(response))}, nil
	})
	baselines := make(map[string]*sitePricing)
	bot.pollCatalogNotices(t.Context(), baselines)
	assert.Empty(t, notices)
	pricing = `{"success":true,"group_ratio":{"default":2},"data":[{"model_name":"new"},{"model_name":"shared","enable_groups":["default"],"group_request_prices":{"default":0.2}}]}`
	pricingStatus = http.StatusServiceUnavailable
	bot.pollCatalogNotices(t.Context(), baselines)
	assert.Empty(t, notices)
	pricingStatus = http.StatusOK
	bot.pollCatalogNotices(t.Context(), baselines)
	assert.Empty(t, notices["/v2/groups/retry/messages"])
	canDeliver = true
	bot.pollCatalogNotices(t.Context(), baselines)
	bot.pollCatalogNotices(t.Context(), baselines)
	first := notices["/v2/groups/notices/messages"]
	require.Len(t, first, 1)
	assert.Equal(t, first, notices["/v2/groups/retry/messages"])
	assert.Contains(t, first[0], "分组倍率 default：1 → 2")
	assert.Contains(t, first[0], "分组定价 default / shared：USD 0.1 → 0.2/次")
	assert.Contains(t, first[0], "模型上架：new")
	assert.Contains(t, first[0], "模型下架：old")
	pricingStatus = http.StatusForbidden
	bot.pollCatalogNotices(t.Context(), baselines)
	pricingStatus = http.StatusOK
	pricing = `{"success":true,"data":[{"model_name":"reopened"}]}`
	bot.pollCatalogNotices(t.Context(), baselines)
	assert.Len(t, notices["/v2/groups/notices/messages"], 1)
	assert.Len(t, notices["/v2/groups/retry/messages"], 1)
}

func TestQQBotGroupAccountCommands(t *testing.T) {
	require.NoError(t, i18n.Init())
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dsn := testdb.IsolatedDSN(t, dialect)
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				driver = mysql.Open(dsn)
			case "postgres":
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
			tables := []any{
				&model.User{}, &model.Log{}, &model.AuthFlow{}, &model.UserSession{}, &model.ExternalIdentityClaim{}, &model.Checkin{},
				&model.LotteryCampaign{}, &model.LotteryProfile{}, &model.LotteryDailyActivity{}, &model.LotteryChanceGrant{},
				&model.LotteryDraw{}, &model.BillingTransaction{}, &model.TopUp{},
			}
			for _, table := range tables {
				require.False(t, db.Migrator().HasTable(table), "the integration test needs an isolated database")
			}
			require.NoError(t, db.AutoMigrate(tables...))
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("%s version %s", dialect, version)

			previousDB, previousLogDB := model.DB, model.LOG_DB
			mainType, logType := common.MainDatabaseType(), common.LogDatabaseType()
			previousRedis := common.RedisEnabled
			model.DB, model.LOG_DB = db, db
			common.RedisEnabled = false
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			common.SetLogDatabaseType(common.DatabaseType(dialect))
			checkin := operation_setting.GetCheckinSetting()
			previousCheckin, previousTurnstile := *checkin, common.TurnstileCheckEnabled
			*checkin = operation_setting.CheckinSetting{Enabled: true, MinQuota: 100, MaxQuota: 100}
			common.TurnstileCheckEnabled = false
			t.Cleanup(func() {
				model.DB, model.LOG_DB = previousDB, previousLogDB
				common.RedisEnabled = previousRedis
				common.SetMainDatabaseType(mainType)
				common.SetLogDatabaseType(logType)
				*checkin, common.TurnstileCheckEnabled = previousCheckin, previousTurnstile
			})

			alice := model.User{Username: "alice", AffCode: "alice", Email: "alice@example.com", Status: common.UserStatusEnabled, AuthVersion: 1, Quota: 600}
			bob := model.User{Username: "bob", AffCode: "bob", Email: "bob@example.com", Status: common.UserStatusEnabled, AuthVersion: 1, Quota: 700}
			for _, user := range []*model.User{&alice, &bob} {
				require.NoError(t, db.Create(user).Error)
				require.NoError(t, db.Create(&model.UserSession{
					SID: user.Username, UserID: user.Id, Version: 1, UserAuthVersion: 1,
					Status: model.UserSessionStatusActive, ExpiresAt: time.Now().Add(time.Hour).Unix(),
				}).Error)
			}
			aliceSession := model.AuthSessionIdentity{UserID: alice.Id, SessionID: "alice", UserAuthVersion: 1, SessionVersion: 1}
			bobSession := model.AuthSessionIdentity{UserID: bob.Id, SessionID: "bob", UserAuthVersion: 1, SessionVersion: 1}
			groups := map[string]struct{}{"allowed": {}, "other": {}}
			expired, err := model.BeginQQBotBinding(testAppID, "alice-private", "name:alice", false)
			require.NoError(t, err)
			require.NoError(t, db.Model(&model.AuthFlow{}).Where("consumed_at IS NULL").Update("expires_at", time.Now().Add(-time.Minute)).Error)
			assert.ErrorIs(t, model.BindQQBotTargetIdentity(expired, testAppID, aliceSession, groups), model.ErrAuthFlowExpired)
			require.NoError(t, db.Create(&model.LotteryChanceGrant{UserId: alice.Id, EventKey: "test-grant", Chances: 2}).Error)

			now := time.Date(2026, 11, 26, 17, 0, 0, 0, time.UTC)

			type reply struct{ path, messageID, text string }
			replies := make(chan reply, 12)
			decisions := make(chan map[string]string, 20)
			bot := newBot(config{appID: testAppID, appSecret: testSecret, groups: groups, admissionGroups: map[string]struct{}{"allowed": {}}}, nil)
			t.Cleanup(bot.Close)
			bot.now = func() time.Time { return now }
			bot.qqClient.Transport = modelListTransport(func(r *http.Request) (*http.Response, error) {
				defer r.Body.Close()
				if r.URL.Path == "/app/getAppAccessToken" {
					return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(
						`{"access_token":"qq-token","expires_in":"7200"}`,
					))}, nil
				}
				if strings.Contains(r.URL.Path, "/approval_join_request/") {
					assert.Equal(t, "/v2/groups/allowed/approval_join_request/applicant", r.URL.Path)
					var approval map[string]string
					assert.NoError(t, common.DecodeJsonBody(r.Body, &approval))
					decisions <- approval
					return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{}`))}, nil
				}
				var message struct {
					ID   string `json:"msg_id"`
					Text string `json:"content"`
				}
				assert.NoError(t, common.DecodeJsonBody(r.Body, &message))
				replies <- reply{r.URL.Path, message.ID, message.Text}
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"id":"qq-reply"}`))}, nil
			})
			body := func(event, group, member, id, content string) string {
				raw, err := common.Marshal(map[string]any{"op": 0, "t": event, "d": map[string]any{
					"id": id, "group_openid": group, "content": content,
					"author": map[string]string{"member_openid": member, "user_openid": "alice-private"},
				}})
				require.NoError(t, err)
				return string(raw)
			}
			send := func(body string) {
				ts, sig := signCallback(body, now)
				require.Equal(t, http.StatusOK, performCallback(bot, body, testAppID, ts, sig).Code)
				bot.jobs.Wait()
			}
			send(body(privateMessageCreate, "", "", "admission", "入群"))
			require.Len(t, replies, 1)
			assert.Equal(t, "申请入群时填写网站用户名即可。", (<-replies).text)
			disabled := model.User{Username: "disabled", AffCode: "disabled", Status: common.UserStatusDisabled}
			deleted := model.User{Username: "deleted", AffCode: "deleted", Status: common.UserStatusEnabled}
			require.NoError(t, db.Create(&disabled).Error)
			require.NoError(t, db.Create(&deleted).Error)
			require.NoError(t, db.Delete(&deleted).Error)
			for _, request := range []struct{ id, group, answer, risk, question string }{
				{"no-answer", "allowed", "", "", ""},
				{"empty-qa", "allowed", "   ", "", "网站用户名"},
				{"invalid", "allowed", strings.Repeat("中", 21), "", "网站用户名"},
				{"wrong-group", "other", "alice", "", ""},
				{"risky", "allowed", "alice", "warning", ""},
				{"old-question", "allowed", "alice", "", "网站入群验证码"},
				{"missing", "allowed", "ha", "", "网站用户名"},
				{"missing", "allowed", "ha", "", "网站用户名"},
				{"email", "allowed", "alice@example.com", "", "网站用户名"},
				{"case", "allowed", "Alice", "", "网站用户名"},
				{"disabled", "allowed", "disabled", "", "网站用户名"},
				{"deleted", "allowed", "deleted", "", "网站用户名"},
				{"lookup-error", "allowed", "alice", "", "网站用户名"},
				{"correct-answer", "allowed", " alice ", "", "网站用户名"},
				{"correct-answer", "allowed", " alice ", "", "网站用户名"},
				{"message", "allowed", "@bob", "", ""},
			} {
				now = now.Add(6 * time.Second)
				verification := map[string]any{"method": "verify_message", "verify_message": request.answer}
				if request.question != "" {
					verification = map[string]any{
						"method":         "admin_review_qa",
						"review_qa_list": []map[string]string{{"question": request.question, "answer": request.answer}},
					}
				}
				payload, err := common.Marshal(map[string]any{"op": 0, "t": groupJoinRequestType, "d": map[string]any{
					"join_request_id": request.id, "group_openid": request.group, "member_openid": "applicant", "risk_tips": request.risk,
					"verify_info": verification,
				}})
				require.NoError(t, err)
				if request.id == "correct-answer" {
					require.Equal(t, http.StatusUnauthorized, performCallback(bot, string(payload), testAppID, "", "").Code)
				}
				if request.id == "lookup-error" {
					model.DB = db.Session(&gorm.Session{NewDB: true})
					model.DB.AddError(context.DeadlineExceeded)
				}
				send(string(payload))
				model.DB = db
				if request.id == "message" {
					send(strings.Replace(string(payload), `"join_request_id":"message"`, `"join_request_id":"rapid-retry"`, 1))
				}
			}
			require.Len(t, decisions, 10)
			for _, id := range []string{"no-answer", "empty-qa", "invalid", "missing", "email", "case", "disabled", "deleted"} {
				assert.Equal(t, map[string]string{
					"op": "decline", "join_request_id": id,
					"reject_reason": "网站用户名验证未通过，请核对用户名和大小写后重新申请。",
				}, <-decisions)
			}
			for _, id := range []string{"correct-answer", "message"} {
				assert.Equal(t, map[string]string{"op": "approve", "join_request_id": id}, <-decisions)
			}
			_, err = model.GetQQBotGroupUser(testAppID, "allowed", "applicant")
			assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
			bound, err := model.HasQQBotIdentity(alice.Id)
			require.NoError(t, err)
			assert.False(t, bound)

			send(body(privateMessageCreate, "", "", "private-binding", "/绑定 私聊 alice"))
			require.Len(t, replies, 1)
			binding := <-replies
			require.Equal(t, "/v2/users/alice-private/messages", binding.path)
			_, privateCode, hasCode := strings.Cut(binding.text, "\n")
			require.True(t, hasCode)
			assert.ErrorIs(t, model.BindQQBotTargetIdentity(privateCode, testAppID, bobSession, groups), model.ErrAuthFlowInvalid)
			require.NoError(t, model.BindQQBotTargetIdentity(privateCode, testAppID, aliceSession, groups))
			assert.ErrorIs(t, model.BindQQBotTargetIdentity(privateCode, testAppID, aliceSession, groups), model.ErrAuthFlowConsumed)
			send(body(privateMessageCreate, "", "", "private-balance", "/余额"))
			require.Len(t, replies, 1)
			assert.Contains(t, (<-replies).text, "钱包余额")
			now = now.Add(31 * time.Second)
			send(body(privateMessageCreate, "", "", "group-request", "绑定 群聊 id:"+strconv.Itoa(alice.Id)))
			require.Len(t, replies, 1)
			_, reference, hasCode := strings.Cut((<-replies).text, "\n绑定 ")
			require.True(t, hasCode)
			send(body(groupAtMessageCreate, "allowed", "alice-member", "group-receipt", "绑定 "+reference))
			require.Len(t, replies, 1)
			_, receipt, hasCode := strings.Cut((<-replies).text, "\n确认绑定 ")
			require.True(t, hasCode)
			_, err = model.ConfirmQQBotGroupBindingReceipt(receipt, testAppID, "bob-private", groups)
			assert.ErrorIs(t, err, model.ErrAuthFlowInvalid)
			send(body(privateMessageCreate, "", "", "group-confirm", "确认绑定 "+receipt))
			require.Len(t, replies, 1)
			_, groupCode, hasCode := strings.Cut((<-replies).text, "\n")
			require.True(t, hasCode)
			assert.ErrorIs(t, model.BindQQBotTargetIdentity(groupCode, "other-app", aliceSession, groups), model.ErrAuthFlowInvalid)
			assert.ErrorIs(t, model.BindQQBotTargetIdentity(groupCode, testAppID, aliceSession, nil), model.ErrAuthFlowInvalid)
			require.NoError(t, model.BindQQBotTargetIdentity(groupCode, testAppID, aliceSession, groups))
			_, err = model.ConfirmQQBotGroupBindingReceipt(receipt, testAppID, "alice-private", groups)
			assert.ErrorIs(t, err, model.ErrAuthFlowConsumed)
			balance := body(groupMessageCreate, "allowed", "alice-member", "balance", "我的余额")
			assert.Equal(t, http.StatusUnauthorized, performCallback(bot, balance, testAppID, "", "").Code)
			send(body(groupMessageCreate, "blocked", "alice-member", "blocked", "今日用量"))
			send(body(groupMessageCreate, "allowed", "alice-member", "chatter", "今日用量有点高"))
			send(balance)
			send(body(groupAtMessageCreate, "allowed", "alice-member", "balance", "我的余额"))
			send(body(groupMessageCreate, "allowed", "alice-member", "usage", "今日用量"))
			send(body(groupAtMessageCreate, "allowed", "bob-member", "unbound", "我的余额"))
			send(body(groupAtMessageCreate, "other", "alice-member", "wrong-group", "我的余额"))
			send(body(groupMessageCreate, "allowed", "alice-member", "checkin", "签到"))
			send(body(groupAtMessageCreate, "allowed", "alice-member", "checkin", "签到"))
			send(body(groupMessageCreate, "allowed", "alice-member", "lottery", "抽奖 2"))
			send(body(groupAtMessageCreate, "allowed", "alice-member", "lottery", "抽奖 2"))
			require.Len(t, replies, 6)
			assert.Contains(t, (<-replies).text, "钱包余额")
			assert.Equal(t, "请登录网站查看用量。", (<-replies).text)
			for range 2 {
				assert.Contains(t, (<-replies).text, "请先私聊机器人")
			}
			assert.Contains(t, (<-replies).text, "签到成功")
			assert.Contains(t, (<-replies).text, "剩余 0 次")

			var checkins int64
			require.NoError(t, db.Model(&model.Checkin{}).Where("user_id = ?", alice.Id).Count(&checkins).Error)
			assert.EqualValues(t, 1, checkins)
			var draws int64
			require.NoError(t, db.Model(&model.LotteryDraw{}).Where("user_id = ?", alice.Id).Count(&draws).Error)
			assert.EqualValues(t, 2, draws)

			require.NoError(t, model.UnbindQQBotIdentity(aliceSession))
			_, err = model.GetQQBotGroupUser(testAppID, "allowed", "alice-member")
			assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
		})
	}
}

func TestNewFromEnvRequiresCompleteConfiguration(t *testing.T) {
	t.Setenv("QQ_BOT_ENABLED", "false")
	disabled := NewRuntime("", "3000", nil, func() string { return "" })
	t.Cleanup(disabled.Close)
	require.Nil(t, disabled.currentBot())

	file := filepath.Join(t.TempDir(), "qq-bot-secret")
	require.NoError(t, os.WriteFile(file, []byte(testSecret+"\n"), 0600))
	t.Setenv("QQ_BOT_ENABLED", "true")
	t.Setenv("QQ_BOT_APP_ID", testAppID)
	t.Setenv("QQ_BOT_APP_SECRET", "")
	t.Setenv("QQ_BOT_APP_SECRET_FILE", file)
	t.Setenv("QQ_BOT_GROUP_OPENIDS", "")
	t.Setenv("QQ_BOT_CHAT_MODEL", "example")
	t.Setenv("QQ_BOT_CHAT_API_KEY", "")
	t.Setenv("QQ_BOT_CHAT_API_KEY_FILE", "")
	draft, err := settingsFromEnv()
	require.NoError(t, err)
	_, err = draft.compile("", "3000")
	require.ErrorContains(t, err, "must be configured together")

	t.Setenv("QQ_BOT_CHAT_API_KEY", "gateway-key")
	t.Setenv("QQ_BOT_GROUP_OPENIDS", "first, second")
	runtime := NewRuntime("::", "3001", nil, func() string { return "" })
	t.Cleanup(runtime.Close)
	bot := runtime.currentBot()
	require.NotNil(t, bot)
	assert.Equal(t, "http://[::1]:3001/v1/chat/completions", bot.chatURL)
	assert.Equal(t, map[string]struct{}{"first": {}, "second": {}}, bot.groups)
	assert.Equal(t, testSecret, bot.appSecret)
}

func TestQQBotChatProtocolsAndExternalDestination(t *testing.T) {
	for _, tc := range []struct {
		protocol string
		path     string
		limitKey string
		response string
	}{
		{ChatProtocolCompletions, "/v1/chat/completions", "max_completion_tokens", `{"choices":[{"message":{"content":"hello"}}]}`},
		{ChatProtocolResponses, "/v1/responses", "max_output_tokens", `{"output":[{"type":"message","content":[{"type":"output_text","text":"hello"}]}]}`},
		{ChatProtocolMessages, "/v1/messages", "max_tokens", `{"content":[{"type":"text","text":"hello"}]}`},
	} {
		t.Run(tc.protocol, func(t *testing.T) {
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
				assert.Equal(t, tc.path, req.URL.Path)
				if tc.protocol == ChatProtocolMessages {
					assert.Equal(t, "external-test-key", req.Header.Get("x-api-key"))
					assert.Empty(t, req.Header.Get("Authorization"))
				} else {
					assert.Equal(t, "Bearer external-test-key", req.Header.Get("Authorization"))
					assert.Empty(t, req.Header.Get("x-api-key"))
				}
				var payload map[string]common.RawMessage
				if assert.NoError(t, common.DecodeJsonBody(req.Body, &payload)) {
					assert.Equal(t, "1024", string(payload[tc.limitKey]))
				}
				_, _ = io.WriteString(w, tc.response)
			}))
			t.Cleanup(server.Close)
			client := service.NewPublicHTTPSClient()
			_, err := client.Get(server.URL + tc.path)
			require.ErrorContains(t, err, "private IP address not allowed")

			bot := newBot(config{appSecret: testSecret, chatModel: "test-model", chatKey: "external-test-key", chatProtocol: tc.protocol, chatURL: server.URL + tc.path}, nil)
			t.Cleanup(bot.Close)
			bot.chatClient = server.Client()
			answer, err := bot.chat(context.Background(), "test prompt")
			require.NoError(t, err)
			assert.Equal(t, "hello", answer)
		})
	}
}

type modelListTransport func(*http.Request) (*http.Response, error)

func (f modelListTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestQQBotExternalModels(t *testing.T) {
	runtime := &Runtime{storeKey: "model-list-test-secret"}
	saved, err := runtime.PrepareUpdate("", SettingsUpdate{
		Revision: settingsRevision(""),
		PublicSettingsFields: PublicSettingsFields{
			ChatSource: ChatSourceExternal, ChatBaseURL: "https://provider.example/proxy/api",
			ChatModel: "old-model", ChatProtocol: ChatProtocolMessages,
		},
		ChatKey: "saved-provider-key",
	}, 1)
	require.NoError(t, err)

	t.Run("uses the unsaved OpenAI key and lists the same base path", func(t *testing.T) {
		client := &http.Client{Transport: modelListTransport(func(req *http.Request) (*http.Response, error) {
			assert.Equal(t, http.MethodGet, req.Method)
			assert.Equal(t, "https://another.example/v1/models", req.URL.String())
			assert.Equal(t, "Bearer unsaved-provider-key", req.Header.Get("Authorization"))
			assert.Empty(t, req.Header.Get("x-api-key"))
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(
				`{"data":[{"id":"z-model"},{"id":"a-model"},{"id":"z-model"},{"id":""},{"id":"unsaved-provider-key"}]}`,
			))}, nil
		})}
		models, err := runtime.fetchExternalModels(context.Background(), saved, ExternalModelsInput{
			ChatBaseURL: "https://another.example/", ChatProtocol: ChatProtocolResponses, ChatKey: "unsaved-provider-key",
		}, client)
		require.NoError(t, err)
		assert.Equal(t, []string{"a-model", "z-model"}, models)
	})

	t.Run("uses the saved Anthropic key and follows cursor pagination", func(t *testing.T) {
		client := &http.Client{Transport: modelListTransport(func(req *http.Request) (*http.Response, error) {
			assert.Equal(t, "/proxy/api/models", req.URL.Path)
			assert.Equal(t, "saved-provider-key", req.Header.Get("x-api-key"))
			assert.Equal(t, "2023-06-01", req.Header.Get("anthropic-version"))
			assert.Empty(t, req.Header.Get("Authorization"))
			body := `{"data":[{"id":"claude-first"}],"has_more":true,"last_id":"next/token"}`
			if req.URL.RawQuery != "" {
				assert.Equal(t, "next/token", req.URL.Query().Get("after_id"))
				body = `{"data":[{"id":"claude-second"}],"has_more":false}`
			}
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
		})}
		models, err := runtime.fetchExternalModels(context.Background(), saved, ExternalModelsInput{
			ChatBaseURL: "https://provider.example/proxy/api/", ChatProtocol: ChatProtocolMessages,
		}, client)
		require.NoError(t, err)
		assert.Equal(t, []string{"claude-first", "claude-second"}, models)
	})

	t.Run("blocks private destinations and reusing the key with a different base", func(t *testing.T) {
		client := &http.Client{Transport: modelListTransport(func(req *http.Request) (*http.Response, error) {
			t.Fatal("must reject before contacting the provider")
			return nil, nil
		})}
		_, err := runtime.fetchExternalModels(context.Background(), saved, ExternalModelsInput{
			ChatBaseURL: "https://127.0.0.1:3001/v1", ChatProtocol: ChatProtocolMessages, ChatKey: "new-provider-key",
		}, client)
		require.ErrorContains(t, err, "public HTTPS")
		_, err = runtime.fetchExternalModels(context.Background(), saved, ExternalModelsInput{
			ChatBaseURL: "https://provider.example/other-tenant/api", ChatProtocol: ChatProtocolMessages,
		}, client)
		require.ErrorContains(t, err, "API key is required")
	})

	t.Run("returns a safe error for an invalid or unsuccessful upstream response", func(t *testing.T) {
		for _, status := range []int{http.StatusOK, http.StatusUnauthorized, http.StatusTemporaryRedirect} {
			client := &http.Client{Transport: modelListTransport(func(req *http.Request) (*http.Response, error) {
				return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(
					`{"error":"should not expose upstream detail"}`,
				))}, nil
			})}
			_, err := runtime.fetchExternalModels(context.Background(), saved, ExternalModelsInput{
				ChatBaseURL: "https://provider.example/proxy/api", ChatProtocol: ChatProtocolMessages,
			}, client)
			assert.ErrorIs(t, err, ErrExternalModelFetch)
		}
	})
}

func performCallback(bot http.Handler, body, appID, timestamp, signature string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, WebhookPath, strings.NewReader(body))
	req.Header.Set("X-Bot-Appid", appID)
	req.Header.Set("X-Signature-Timestamp", timestamp)
	req.Header.Set("X-Signature-Ed25519", signature)
	w := httptest.NewRecorder()
	bot.ServeHTTP(w, req)
	return w
}

func signCallback(body string, at time.Time) (timestamp, signature string) {
	seed := []byte(testSecret + testSecret)
	timestamp = strconv.FormatInt(at.Unix(), 10)
	return timestamp, hex.EncodeToString(ed25519.Sign(ed25519.NewKeyFromSeed(seed), []byte(timestamp+body)))
}

func TestQQGroupRemarks(t *testing.T) {
	r := &Runtime{storeKey: "test"}
	input := SettingsUpdate{Revision: settingsRevision(""), PublicSettingsFields: PublicSettingsFields{
		AppID: testAppID, Groups: "one,two", GroupRemarks: map[string]string{"one": " Support ", "two": "  ", "unknown": "hidden"},
	}}
	saved, err := r.PrepareUpdate("", input, 1)
	require.NoError(t, err)
	settings, err := r.Settings(saved)
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"one": "Support"}, settings.GroupRemarks)
	input.Revision = settings.Revision
	input.GroupRemarks = map[string]string{"one": strings.Repeat("群", 65)}
	_, err = r.PrepareUpdate(saved, input, 1)
	require.Error(t, err)
	for _, tc := range []struct {
		app, groups   string
		remarks, want map[string]string
	}{
		{testAppID, "one", nil, settings.GroupRemarks},
		{testAppID, "one", map[string]string{}, nil},
		{testAppID, "two", nil, nil},
		{"other", "one", nil, nil},
	} {
		input.AppID, input.Groups, input.GroupRemarks = tc.app, tc.groups, tc.remarks
		next, err := r.PrepareUpdate(saved, input, 1)
		require.NoError(t, err)
		got, err := r.Settings(next)
		require.NoError(t, err)
		assert.Equal(t, tc.want, got.GroupRemarks)
	}
}

func TestQQGroupInfo(t *testing.T) {
	state := &Runtime{
		env: SettingsUpdate{
			PublicSettingsFields: PublicSettingsFields{AppID: testAppID, Enabled: true, Groups: "allowed,second,third", ManagedGroups: []string{"managed"}, ChatSource: ChatSourceDisabled},
			AppSecret:            testSecret,
		},
		state: func() string { return "" },
	}
	t.Cleanup(state.Close)
	bot := state.currentBot()
	require.NotNil(t, bot)
	now := testTime
	bot.now = func() time.Time { return now }
	require.NoError(t, bot.discoverGroup(t.Context(), "discovered", now))
	calls := 0
	bot.qqClient.Transport = modelListTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/app/getAppAccessToken" {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"access_token":"test","expires_in":7200}`))}, nil
		}
		calls++
		assert.Equal(t, "QQBot test", r.Header.Get("Authorization"))
		assert.Equal(t, "GET", r.Method)
		code, body := 200, `{"group_openid":"discovered","group_name":" Support ","group_member_num":256}`
		switch r.URL.Path {
		case "/v2/groups/managed/info":
			body = `{"group_openid":"managed","group_name":"Pending"}`
		case "/v2/groups/allowed/info":
			code, body = 403, `{"code":11253}`
		case "/v2/groups/second/info":
			code, body = 429, ""
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	for _, input := range [][2]string{{"other", "allowed"}, {testAppID, "unknown"}, {testAppID, "../allowed"}} {
		_, ok := state.GroupInfo(t.Context(), input[0], input[1])
		assert.False(t, ok)
	}
	assert.Zero(t, calls)
	for range 2 {
		info, ok := state.GroupInfo(t.Context(), testAppID, "discovered")
		require.True(t, ok)
		assert.Equal(t, "Support", info.Name)
		assert.Equal(t, "available", info.Status)
		require.NotNil(t, info.MemberCount)
		assert.Equal(t, 256, *info.MemberCount)
	}
	assert.Equal(t, 1, calls)
	managed, ok := state.GroupInfo(t.Context(), testAppID, "managed")
	require.True(t, ok)
	assert.Equal(t, "Pending", managed.Name)
	assert.NotContains(t, state.ActiveGroups(testAppID), "managed")
	for _, id := range []string{"allowed", "third"} {
		info, ok := state.GroupInfo(t.Context(), testAppID, id)
		require.True(t, ok)
		assert.Equal(t, "permission_required", info.Status)
	}
	assert.Equal(t, 3, calls)
	now = now.Add(5 * time.Minute)
	for _, id := range []string{"second", "third"} {
		info, ok := state.GroupInfo(t.Context(), testAppID, id)
		require.True(t, ok)
		assert.Equal(t, "rate_limited", info.Status)
	}
	assert.Equal(t, 4, calls)
	now = now.Add(time.Minute)
	info, ok := state.GroupInfo(t.Context(), testAppID, "third")
	require.True(t, ok)
	assert.Equal(t, "unavailable", info.Status)
	assert.Empty(t, info.Name)
	assert.Nil(t, info.MemberCount)
	assert.Equal(t, 5, calls)
}

func TestQQGroupInfoRequestLimit(t *testing.T) {
	state := &Runtime{
		env: SettingsUpdate{
			PublicSettingsFields: PublicSettingsFields{AppID: testAppID, Enabled: true, ChatSource: ChatSourceDisabled},
			AppSecret:            testSecret,
		},
		state: func() string { return "" },
	}
	t.Cleanup(state.Close)
	bot := state.currentBot()
	require.NotNil(t, bot)
	now := testTime
	bot.now = func() time.Time { return now }
	bot.accessToken, bot.tokenExpires = "test", now.Add(time.Hour)
	calls := 0
	bot.qqClient.Transport = modelListTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/v2/groups/"), "/info")
		body, err := common.Marshal(map[string]any{"group_openid": id, "group_name": "Support"})
		require.NoError(t, err)
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(string(body)))}, nil
	})
	for i := range 31 {
		id := strconv.Itoa(i)
		require.NoError(t, bot.discoverGroup(t.Context(), id, now))
		info, ok := state.GroupInfo(t.Context(), testAppID, id)
		require.True(t, ok)
		if i == 30 {
			assert.Equal(t, "rate_limited", info.Status)
		} else {
			require.Equal(t, "available", info.Status)
			assert.Nil(t, info.MemberCount)
		}
	}
	cached, ok := state.GroupInfo(t.Context(), testAppID, "0")
	require.True(t, ok)
	assert.Equal(t, "available", cached.Status)
	assert.Equal(t, 30, calls)
	now = now.Add(time.Minute)
	info, ok := state.GroupInfo(t.Context(), testAppID, "30")
	require.True(t, ok)
	assert.Equal(t, "available", info.Status)
	assert.Equal(t, 31, calls)
}

func TestQQManagedGroupsAreNotAllowedAutomatically(t *testing.T) {
	r := &Runtime{storeKey: "test"}
	input := SettingsUpdate{Revision: settingsRevision(""), PublicSettingsFields: PublicSettingsFields{
		AppID: testAppID, Groups: "one", ManagedGroups: []string{"one", "two"}, GroupRemarks: map[string]string{"two": "Support"},
	}}
	saved, err := r.PrepareUpdate("", input, 1)
	require.NoError(t, err)
	got, err := r.Settings(saved)
	require.NoError(t, err)
	assert.Equal(t, []string{"one", "two"}, got.ManagedGroups)
	assert.Equal(t, "Support", got.GroupRemarks["two"])
	assert.Equal(t, "one", got.Groups)
	input.Revision = got.Revision
	input.NotifyGroups = "two"
	_, err = r.PrepareUpdate(saved, input, 1)
	require.Error(t, err)
	input.NotifyGroups = ""
	input.AdmissionGroups = "two"
	_, err = r.PrepareUpdate(saved, input, 1)
	require.Error(t, err)
	input.AdmissionGroups = ""
	input.ManagedGroups = []string{"one", "bad/id"}
	_, err = r.PrepareUpdate(saved, input, 1)
	require.Error(t, err)
}

func TestQQBotCommandKeyboards(t *testing.T) {
	require.NoError(t, i18n.Init())
	type button struct {
		Render struct{ Label string } `json:"render_data"`
		Action struct {
			Type  int
			Data  string
			Enter *bool
		}
	}
	type message struct {
		Markdown struct{ Content string }
		Keyboard struct {
			Content struct{ Rows []struct{ Buttons []button } }
		}
	}
	received := make(chan message, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/app/getAppAccessToken" {
			_, _ = io.WriteString(w, `{"access_token":"qq-token","expires_in":7200}`)
			return
		}
		var msg message
		assert.NoError(t, common.DecodeJsonBody(r.Body, &msg))
		received <- msg
		_, _ = io.WriteString(w, `{"id":"ok"}`)
	}))
	t.Cleanup(server.Close)
	bot := newBot(config{appID: testAppID, appSecret: testSecret, groups: map[string]struct{}{"allowed": {}}, gateway: gin.New()}, nil)
	t.Cleanup(bot.Close)
	bot.now, bot.qqAPI = func() time.Time { return testTime }, server.URL
	for _, tc := range []struct {
		body, prompt string
		data         []string
	}{
		{`{"op":0,"t":"C2C_MESSAGE_CREATE","d":{"id":"bind","content":"绑定","author":{"user_openid":"private-user"}}}`, "选择绑定方式，补上网站用户名后发送。", []string{"绑定 私聊 ", "绑定 群聊 "}},
		{`{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"menu","content":"菜单","group_openid":"allowed","author":{"member_openid":"member"}}}`, "**机器人菜单**\n\n私聊发送「绑定」关联账号。", []string{"状态", "模型", "价格 ", "余额", "签到", "抽奖"}},
	} {
		ts, sig := signCallback(tc.body, testTime)
		require.Equal(t, http.StatusOK, performCallback(bot, tc.body, testAppID, ts, sig).Code)
		bot.jobs.Wait()
		require.Len(t, received, 1)
		msg := <-received
		assert.Equal(t, tc.prompt, msg.Markdown.Content)
		var actions []string
		for _, row := range msg.Keyboard.Content.Rows {
			for _, btn := range row.Buttons {
				actions = append(actions, btn.Action.Data)
				assert.Equal(t, strings.TrimSpace(btn.Action.Data), btn.Render.Label)
				assert.Equal(t, 2, btn.Action.Type)
				require.NotNil(t, btn.Action.Enter)
				switch btn.Render.Label {
				case "绑定 私聊", "绑定 群聊", "价格":
					assert.False(t, *btn.Action.Enter)
				default:
					assert.True(t, *btn.Action.Enter)
				}
			}
		}
		assert.Equal(t, tc.data, actions)
	}
}

func TestQQBotStatusImage(t *testing.T) {
	require.NoError(t, i18n.Init())
	for _, tc := range []struct {
		name          string
		empty, reject bool
	}{
		{"history", false, false}, {"no samples", true, false}, {"media rejected", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			gateway := gin.New()
			gateway.GET("/api/pricing", func(c *gin.Context) {
				c.Data(200, "application/json", []byte(`{"success":true,"group_ratio":{"default":1}}`))
			})
			gateway.GET("/api/uptime/status", func(c *gin.Context) {
				assert.Empty(t, c.GetHeader("Authorization"))
				if tc.empty {
					c.Data(200, "application/json", []byte(`{"success":true,"data":[]}`))
					return
				}
				c.Data(200, "application/json", []byte(`{"success":true,
					"data":[{"monitors":[{"group":"default","heartbeats":[{"status":1,"ping":200},{"status":1,"ping":10000},{"status":0,"ping":11000}]}]}],
					"request_stats":{"1h":{"has_data":true,"request_count":3,"success_rate":66.67},"by_group":{"default":{"1h":{"has_data":true,"request_count":3,"success_rate":66.67}}}}}`))
			})
			images := make(chan []byte, 2)
			messages := make(chan string, 3)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/app/getAppAccessToken" {
					_, _ = io.WriteString(w, `{"access_token":"qq-token","expires_in":7200}`)
					return
				}
				assert.Equal(t, "QQBot qq-token", r.Header.Get("Authorization"))
				switch r.URL.Path {
				case "/v2/groups/allowed/files":
					var upload struct {
						FileType int    `json:"file_type"`
						FileData []byte `json:"file_data"`
						AutoSend *bool  `json:"srv_send_msg"`
					}
					assert.NoError(t, common.DecodeJsonBody(r.Body, &upload))
					assert.Equal(t, 1, upload.FileType)
					if assert.NotNil(t, upload.AutoSend) {
						assert.False(t, *upload.AutoSend)
					}
					images <- upload.FileData
					_, _ = io.WriteString(w, `{"file_info":"png-handle"}`)
				case "/v2/groups/allowed/messages":
					var reply struct {
						ID      string `json:"msg_id"`
						Seq     int    `json:"msg_seq"`
						Type    int    `json:"msg_type"`
						Content string
						Media   map[string]string
					}
					assert.NoError(t, common.DecodeJsonBody(r.Body, &reply))
					assert.Equal(t, "status", reply.ID)
					assert.Equal(t, 1, reply.Seq)
					if reply.Type == 7 {
						assert.Equal(t, "png-handle", reply.Media["file_info"])
						if tc.reject {
							w.WriteHeader(403)
							return
						}
					} else {
						assert.True(t, tc.reject)
						assert.Equal(t, 0, reply.Type)
					}
					messages <- reply.Content
					_, _ = io.WriteString(w, `{"id":"accepted"}`)
				default:
					t.Errorf("unexpected URL %s", r.URL.Path)
					w.WriteHeader(404)
				}
			}))
			t.Cleanup(server.Close)
			bot := newBot(config{appID: testAppID, appSecret: testSecret, gateway: gateway, groups: map[string]struct{}{"allowed": {}}}, nil)
			t.Cleanup(bot.Close)
			bot.now, bot.qqAPI = func() time.Time { return testTime }, server.URL
			body := `{"op":0,"t":"GROUP_AT_MESSAGE_CREATE","d":{"id":"status","content":"状态","group_openid":"allowed","author":{"member_openid":"member"}}}`
			ts, sig := signCallback(body, testTime)
			require.Equal(t, http.StatusOK, performCallback(bot, body, testAppID, ts, sig).Code)
			bot.jobs.Wait()
			require.Len(t, images, 1)
			img, err := png.Decode(bytes.NewReader(<-images))
			require.NoError(t, err)
			require.Len(t, messages, 1)
			caption := <-messages
			if tc.empty {
				assert.Contains(t, caption, "暂无样本")
				assert.NotContains(t, caption, "0.0%")
				return
			}
			assert.Contains(t, caption, "3 次请求 · 成功率 66.7%")
			if tc.reject {
				assert.Contains(t, caption, "default · 3 次请求")
			}
			// Read the middle of each segment to verify order and that a slow failure stays red.
			assert.Equal(t, cardGreen, img.At(510, 192))
			assert.Equal(t, cardGold, img.At(694, 192))
			assert.Equal(t, cardRed, img.At(878, 192))
		})
	}
}

func TestQQBotCommandSettings(t *testing.T) {
	r := &Runtime{storeKey: "test"}
	disabled := []string{"group.balance", "private.lottery", "bind"}
	input := SettingsUpdate{Revision: settingsRevision(""), PublicSettingsFields: PublicSettingsFields{AppID: testAppID, DisabledCommands: disabled}}
	saved, err := r.PrepareUpdate("", input, 1)
	require.NoError(t, err)
	settings, err := r.Settings(saved)
	require.NoError(t, err)
	assert.Equal(t, disabled, settings.DisabledCommands)
	input.Revision = settings.Revision
	for _, invalid := range [][]string{{"private.status"}, {"group.price", "group.price"}, {"group.unknown"}} {
		input.DisabledCommands = invalid
		_, err = r.PrepareUpdate(saved, input, 1)
		require.Error(t, err)
	}
	for _, tc := range []struct{ sent, want []string }{{nil, disabled}, {[]string{}, nil}} {
		input.DisabledCommands = tc.sent
		next, err := r.PrepareUpdate(saved, input, 1)
		require.NoError(t, err)
		updated, err := r.Settings(next)
		require.NoError(t, err)
		assert.Equal(t, tc.want, updated.DisabledCommands)
	}
}

func TestQQBotDisabledCommands(t *testing.T) {
	require.NoError(t, i18n.Init())
	type message struct {
		Content  string
		Keyboard struct {
			Content struct {
				Rows []struct {
					Buttons []struct{ Action struct{ Data string } }
				}
			}
		}
	}
	sent := make(chan message, 24)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/app/getAppAccessToken":
			_, _ = io.WriteString(w, `{"access_token":"qq-token","expires_in":7200}`)
		case "/v2/groups/allowed/messages", "/v2/users/user/messages":
			var msg message
			assert.NoError(t, common.DecodeJsonBody(r.Body, &msg))
			sent <- msg
			if len(msg.Keyboard.Content.Rows) > 0 {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			_, _ = io.WriteString(w, `{"id":"ok"}`)
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(server.Close)
	input := SettingsUpdate{PublicSettingsFields: PublicSettingsFields{
		Enabled: true, AppID: testAppID, Groups: "allowed", AdmissionGroups: "allowed",
		DisabledCommands: []string{"group.balance", "group.usage", "group.status", "group.price", "group.lottery", "private.checkin", "private.admission", "bind"},
	}, AppSecret: testSecret}
	input.normalize()
	cfg, err := input.compile("", "3000")
	require.NoError(t, err)
	cfg.gateway = gin.New()
	cfg.chatModel, cfg.chatURL = "test", server.URL+"/chat"
	bot := newBot(cfg, nil)
	t.Cleanup(bot.Close)
	bot.qqAPI = server.URL
	bot.now = func() time.Time { return testTime }
	send := func(kind, content string) {
		data, err := common.Marshal(map[string]any{"op": 0, "t": kind, "d": map[string]any{
			"id": kind + content, "group_openid": "allowed", "content": content,
			"author": map[string]string{"member_openid": "member", "user_openid": "user"},
		}})
		require.NoError(t, err)
		body := string(data)
		ts, sig := signCallback(body, testTime)
		require.Equal(t, http.StatusOK, performCallback(bot, body, testAppID, ts, sig).Code)
		bot.jobs.Wait()
	}
	for _, text := range []string{"<@!bot> /CHANNELS default", "渠道狀態", "/價格 model", "/balance", "我的餘額", "今日用量", "抽奖 3", "绑定 abc"} {
		send(groupAtMessageCreate, text)
	}
	send(groupMessageCreate, "/价格 example")
	for _, text := range []string{"绑定", "/confirm-bind abc", "/CHECKIN", "入群"} {
		send(privateMessageCreate, text)
	}
	require.Empty(t, sent)
	send(groupAtMessageCreate, "菜单")
	require.Len(t, sent, 2)
	rows := (<-sent).Keyboard.Content.Rows
	require.Len(t, rows, 2)
	for i, want := range []string{"模型", "签到"} {
		require.Len(t, rows[i].Buttons, 1)
		assert.Equal(t, want, rows[i].Buttons[0].Action.Data)
	}
	assert.Equal(t, "机器人菜单\n模型 [关键词]\n签到\n@ 我即可提问。", (<-sent).Content)
	send(privateMessageCreate, "帮助")
	send(privateMessageCreate, "用量")
	require.Len(t, sent, 2)
	assert.Equal(t, "余额 · 抽奖 [次数]", (<-sent).Content)
	assert.Equal(t, "请登录网站查看用量。", (<-sent).Content)
	bot.disabledCommands = append(bot.disabledCommands, "group.menu", "private.menu")
	send(groupAtMessageCreate, "/help")
	send(groupAtMessageCreate, "")
	send(privateMessageCreate, "菜单")
	require.Empty(t, sent)
}
