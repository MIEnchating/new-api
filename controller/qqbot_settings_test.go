package controller

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/qqbot"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestQQBotSettingsSaveAndApply(t *testing.T) {
	user, _ := setupSecurityEnrollmentTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.SystemTask{}))
	require.NoError(t, model.DB.Model(user).Update("role", common.RoleRootUser).Error)
	require.NoError(t, model.PublishUserAuthCache(user.Id))
	bundle, err := service.CreateLoginSession(user.Id, "password", "127.0.0.1", "qq-bot-settings-test")
	require.NoError(t, err)

	t.Setenv("SESSION_SECRET", "test-explicit-session-secret")
	t.Setenv("QQ_BOT_ENABLED", "false")
	t.Setenv("QQ_BOT_APP_ID", "")
	t.Setenv("QQ_BOT_APP_SECRET", "")
	t.Setenv("QQ_BOT_APP_SECRET_FILE", "")
	t.Setenv("QQ_BOT_GROUP_OPENIDS", "")
	t.Setenv("QQ_BOT_CHAT_MODEL", "")
	t.Setenv("QQ_BOT_CHAT_API_KEY", "")
	t.Setenv("QQ_BOT_CHAT_API_KEY_FILE", "")
	common.OptionMapRWMutex.Lock()
	previousOptions := common.OptionMap
	common.OptionMap = make(map[string]string)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousOptions
		common.OptionMapRWMutex.Unlock()
	})

	runtime := qqbot.NewRuntime("", "3001", nil, model.CachedQQBotSettings)
	t.Cleanup(runtime.Close)
	settings := QQBotSettings{Runtime: runtime}
	engine := gin.New()
	engine.GET("/settings", middleware.RootAuth(), middleware.DisableCache(), settings.Get)
	engine.GET("/settings/chat-options", middleware.RootAuth(), settings.ChatOptions)
	engine.GET("/settings/discovered-groups", middleware.RootAuth(), middleware.DisableCache(), settings.DiscoveredGroups)
	engine.GET("/settings/group-info", middleware.RootAuth(), middleware.DisableCache(), settings.GroupInfo)
	engine.POST("/settings/external-models", middleware.RootAuth(), settings.ExternalModels)
	engine.PUT("/settings", middleware.RootAuth(), middleware.DisableCache(), settings.Update)
	engine.POST(qqbot.WebhookPath, gin.WrapH(runtime))

	request := func(method, path string, body any) *httptest.ResponseRecorder {
		var payload []byte
		if body != nil {
			payload, err = common.Marshal(body)
			require.NoError(t, err)
		}
		req := httptest.NewRequest(method, path, strings.NewReader(string(payload)))
		req.Header.Set("Authorization", "Bearer "+bundle.AccessToken)
		req.Header.Set("New-Api-User", strconv.Itoa(user.Id))
		req.Header.Set("X-Bot-Appid", "123456")
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		engine.ServeHTTP(res, req)
		return res
	}
	var result struct {
		Success bool                 `json:"success"`
		Data    qqbot.PublicSettings `json:"data"`
	}
	got := request(http.MethodGet, "/settings", nil)
	require.Equal(t, http.StatusOK, got.Code, got.Body.String())
	assert.Contains(t, got.Header().Get("Cache-Control"), "no-store")
	require.NoError(t, common.Unmarshal(got.Body.Bytes(), &result))
	require.True(t, result.Success)
	assert.NotContains(t, got.Body.String(), "site_url")
	assert.False(t, result.Data.Enabled)
	assert.Equal(t, "low", result.Data.ChatReasoningEffort)
	assert.False(t, result.Data.AIAdmissionEnabled)
	assert.Equal(t, qqbot.WebhookPath, result.Data.CallbackPath)

	discoveryRequest := httptest.NewRecorder()
	engine.ServeHTTP(discoveryRequest, httptest.NewRequest(http.MethodGet, "/settings/discovered-groups", nil))
	assert.Equal(t, http.StatusUnauthorized, discoveryRequest.Code)
	got = request(http.MethodGet, "/settings/discovered-groups", nil)
	require.Equal(t, http.StatusOK, got.Code, got.Body.String())
	assert.Contains(t, got.Header().Get("Cache-Control"), "no-store")
	assert.Contains(t, got.Body.String(), `"data":[]`)

	info := httptest.NewRecorder()
	engine.ServeHTTP(info, httptest.NewRequest(http.MethodGet, "/settings/group-info", nil))
	assert.Equal(t, http.StatusUnauthorized, info.Code)
	got = request(http.MethodGet, "/settings/group-info?app_id=123456&group_openid=unknown", nil)
	assert.Equal(t, http.StatusBadRequest, got.Code)
	assert.Contains(t, got.Header().Get("Cache-Control"), "no-store")

	anonymous := httptest.NewRecorder()
	engine.ServeHTTP(anonymous, httptest.NewRequest(http.MethodPost, "/settings/external-models", nil))
	assert.Equal(t, http.StatusUnauthorized, anonymous.Code)
	got = request(http.MethodPost, "/settings/external-models", qqbot.ExternalModelsInput{
		ChatBaseURL: "https://127.0.0.1:3001/v1", ChatProtocol: qqbot.ChatProtocolCompletions, ChatKey: "preview-provider-key",
	})
	assert.Equal(t, http.StatusBadRequest, got.Code)
	assert.Contains(t, got.Body.String(), "public HTTPS")
	assert.NotContains(t, got.Body.String(), "preview-provider-key")

	input := qqbot.SettingsUpdate{
		PublicSettingsFields: qqbot.PublicSettingsFields{Enabled: true, AppID: "123456", Groups: "group-1", AdmissionGroups: "group-1"},
		Revision:             result.Data.Revision, AppSecret: "qq-secret-a349c3-test",
	}
	got = request(http.MethodPut, "/settings", input)
	require.Equal(t, http.StatusOK, got.Code, got.Body.String())
	assert.NotContains(t, got.Body.String(), input.AppSecret)
	require.NoError(t, common.Unmarshal(got.Body.Bytes(), &result))
	assert.True(t, result.Data.Enabled)
	assert.True(t, result.Data.AppSecretConfigured)
	assert.Equal(t, "group-1", result.Data.AdmissionGroups)
	assert.NotEqual(t, input.Revision, result.Data.Revision)
	var option model.Option
	require.NoError(t, model.DB.Where(&model.Option{Key: model.QQBotSettingsOptionKey}).Take(&option).Error)
	require.NotEmpty(t, option.Value)
	assert.NotContains(t, option.Value, input.AppSecret)
	assert.NotContains(t, option.Value, input.Groups)
	require.ErrorIs(t, model.SaveQQBotSettings(context.Background(), "", "parallel-update"), model.ErrQQBotSettingsChanged)
	require.Error(t, model.UpdateOption(model.QQBotSettingsOptionKey, "general-settings-update"))

	challenge := map[string]any{"op": 13, "d": map[string]string{
		"plain_token": "qq_settings_test", "event_ts": strconv.FormatInt(time.Now().Unix(), 10),
	}}
	got = request(http.MethodPost, qqbot.WebhookPath, challenge)
	require.Equal(t, http.StatusOK, got.Code)
	assert.Contains(t, got.Body.String(), "signature")

	stale := input
	got = request(http.MethodPut, "/settings", stale)
	assert.Equal(t, http.StatusConflict, got.Code)
	input.Revision = result.Data.Revision
	input.AppSecret = ""
	input.Enabled = false
	got = request(http.MethodPut, "/settings", input)
	require.Equal(t, http.StatusOK, got.Code, got.Body.String())
	require.NoError(t, common.Unmarshal(got.Body.Bytes(), &result))
	assert.True(t, result.Data.AppSecretConfigured)
	assert.False(t, result.Data.Enabled)
	assert.Equal(t, http.StatusNotFound, request(http.MethodPost, qqbot.WebhookPath, challenge).Code)

	input.Revision = result.Data.Revision

	previousGroups := setting.UserUsableGroups2JSONString()
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP","auto":"Auto"}`))
	t.Cleanup(func() { require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(previousGroups)) })
	previousCache := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false
	t.Cleanup(func() { common.MemoryCacheEnabled = previousCache })
	require.NoError(t, model.DB.AutoMigrate(&model.Token{}, &model.Ability{}, &model.Channel{}))
	key := model.Token{
		UserId: user.Id, Key: "qbotfixtureinternalkey", Name: "Bot key",
		Status: common.TokenStatusEnabled, ExpiredTime: -1, RemainQuota: 100_000,
		GroupRouteConfig:   `[{"group":"default","priority":2,"cooldown_seconds":1},{"group":"vip","priority":1,"cooldown_seconds":1}]`,
		ModelLimitsEnabled: true, ModelLimits: "available-text,shared-text,default-text,outside-text",
	}
	unlimitedKey := key
	unlimitedKey.Key = "qbotfixtureunlimitedkey"
	unlimitedKey.UnlimitedQuota = true
	otherKey := model.Token{UserId: user.Id + 1000, Key: "qbotfixtureotherkey", Status: common.TokenStatusEnabled, ExpiredTime: -1}
	require.NoError(t, model.DB.Create(&key).Error)
	require.NoError(t, model.DB.Create(&unlimitedKey).Error)
	require.NoError(t, model.DB.Create(&otherKey).Error)
	channel := model.Channel{Type: constant.ChannelTypeOpenAI, Key: "fixture", Name: "Fixture", Status: common.ChannelStatusEnabled}
	require.NoError(t, model.DB.Create(&channel).Error)
	require.NoError(t, model.DB.Create([]model.Ability{
		{Group: "default", Model: "default-text", ChannelId: channel.Id, Enabled: true},
		{Group: "default", Model: "shared-text", ChannelId: channel.Id, Enabled: true},
		{Group: "vip", Model: "shared-text", ChannelId: channel.Id, Enabled: true},
		{Group: "outside", Model: "outside-text", ChannelId: channel.Id, Enabled: true},
		{Group: "vip", Model: "available-text", ChannelId: channel.Id, Enabled: true},
		{Group: "vip", Model: "excluded-text", ChannelId: channel.Id, Enabled: true},
	}).Error)

	optionPath := "/settings/chat-options?protocol=chat_completions&token_id="
	got = request(http.MethodGet, optionPath+strconv.Itoa(key.Id), nil)
	require.Equal(t, http.StatusOK, got.Code, got.Body.String())
	var options struct {
		Data struct {
			Models []string `json:"models"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(got.Body.Bytes(), &options))
	assert.Equal(t, []string{"available-text", "default-text", "shared-text"}, options.Data.Models)
	assert.JSONEq(t, got.Body.String(), request(http.MethodGet, optionPath+strconv.Itoa(key.Id)+"&group=outside", nil).Body.String())
	assert.NotContains(t, got.Body.String(), key.Key)
	for _, tc := range []struct {
		name, group, auto, routes string
		want                      []string
	}{
		{"fixed", "vip", "", "", []string{"available-text", "shared-text"}},
		{"inherit", "", "", "", []string{"default-text", "shared-text"}},
		{"auto", "auto", `["vip","outside"]`, "", []string{"available-text", "shared-text"}},
		{"disabled", "", "", `[{"group":"default","priority":2,"cooldown_seconds":1},{"group":"vip","priority":1,"cooldown_seconds":1,"enabled":false}]`, []string{"default-text", "shared-text"}},
	} {
		routed := key
		routed.Id, routed.Key = 0, "qbotfixture"+tc.name
		routed.Group, routed.AutoGroups, routed.GroupRouteConfig = tc.group, tc.auto, tc.routes
		require.NoError(t, model.DB.Create(&routed).Error)
		got = request(http.MethodGet, optionPath+strconv.Itoa(routed.Id), nil)
		require.Equal(t, http.StatusOK, got.Code, tc.name)
		require.NoError(t, common.Unmarshal(got.Body.Bytes(), &options))
		assert.Equal(t, tc.want, options.Data.Models, tc.name)
	}
	got = request(http.MethodGet, optionPath+strconv.Itoa(otherKey.Id), nil)
	require.Equal(t, http.StatusBadRequest, got.Code)
	assert.Contains(t, got.Body.String(), "The selected API key is unavailable.")
	got = request(http.MethodGet, optionPath+strconv.Itoa(unlimitedKey.Id), nil)
	require.Equal(t, http.StatusBadRequest, got.Code)
	assert.Contains(t, got.Body.String(), "Set a quota limit for this API key")
	assert.NotContains(t, got.Body.String(), unlimitedKey.Key)

	input.ChatSource, input.ChatProtocol = qqbot.ChatSourceBuiltin, qqbot.ChatProtocolCompletions
	input.ChatTokenID, input.ChatModel = unlimitedKey.Id, "available-text"
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPut, "/settings", input).Code)
	input.ChatTokenID, input.ChatModel = key.Id, "excluded-text"
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPut, "/settings", input).Code)
	input.ChatModel = "outside-text"
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPut, "/settings", input).Code)
	input.ChatModel = "available-text"
	for _, effort := range []string{"invalid", "none", "minimal", "xhigh", "max"} {
		input.ChatReasoningEffort = effort
		assert.Equal(t, http.StatusBadRequest, request(http.MethodPut, "/settings", input).Code, effort)
	}
	input.ChatProtocol, input.ChatReasoningEffort = qqbot.ChatProtocolCompletions, "high"
	input.AIAdmissionEnabled = true
	got = request(http.MethodPut, "/settings", input)
	require.Equal(t, http.StatusOK, got.Code, got.Body.String())
	require.NoError(t, common.Unmarshal(got.Body.Bytes(), &result))
	assert.Equal(t, key.Id, result.Data.ChatTokenID)
	assert.Equal(t, "high", result.Data.ChatReasoningEffort)
	assert.True(t, result.Data.AIAdmissionEnabled)
	assert.NotContains(t, got.Body.String(), "chat_group")
	assert.NotContains(t, got.Body.String(), key.Key)

	engine.POST("/v1/chat/completions", middleware.TokenAuth(), func(c *gin.Context) {
		initial := common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
		selected, group, err := service.CacheGetRandomSatisfiedChannel(&service.RetryParam{
			Ctx: c, TokenGroup: initial, ModelName: c.Query("model"), RequestPath: c.FullPath(),
		})
		require.NoError(t, err)
		require.NotNil(t, selected)
		c.JSON(http.StatusOK, gin.H{"group": group})
	})
	for _, tc := range []struct{ model, header, want string }{
		{"shared-text", "vip", "default"},
		{"available-text", "outside", "vip"},
	} {
		req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions?model="+tc.model, nil)
		req.Header.Set("Authorization", "Bearer "+key.Key)
		req.Header.Set("X-QQ-Bot-Group", tc.header)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		require.Equal(t, http.StatusOK, rec.Code)
		assert.JSONEq(t, `{"group":"`+tc.want+`"}`, rec.Body.String())
	}

	input.Revision = result.Data.Revision
	input.AdmissionGroups = ""
	input.ChatSource, input.ChatBaseURL, input.ChatKey = qqbot.ChatSourceExternal, "https://provider.example/v1", "external-test-key"
	got = request(http.MethodPut, "/settings", input)
	require.Equal(t, http.StatusOK, got.Code, got.Body.String())
	require.NoError(t, common.Unmarshal(got.Body.Bytes(), &result))
	assert.True(t, result.Data.ChatKeyConfigured)
	assert.False(t, result.Data.AIAdmissionEnabled)
	assert.Zero(t, result.Data.ChatTokenID)
	assert.NotContains(t, got.Body.String(), input.ChatKey)

	changed, before, after := model.UpdateChannelStatusWithTransition(channel.Id, "", common.ChannelStatusAutoDisabled, "fixture outage")
	assert.True(t, changed)
	assert.Equal(t, common.ChannelStatusEnabled, before)
	assert.Equal(t, common.ChannelStatusAutoDisabled, after)
	changed, _, _ = model.UpdateChannelStatusWithTransition(channel.Id, "", common.ChannelStatusAutoDisabled, "fixture outage")
	assert.False(t, changed)
	changed, before, after = model.UpdateChannelStatusWithTransition(channel.Id, "", common.ChannelStatusEnabled, "")
	assert.True(t, changed)
	assert.Equal(t, common.ChannelStatusAutoDisabled, before)
	assert.Equal(t, common.ChannelStatusEnabled, after)
	input.Revision, input.ChatBaseURL, input.ChatKey = result.Data.Revision, "https://another.example/v1", ""
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPut, "/settings", input).Code)
	input.ChatBaseURL, input.ChatKey = "https://169.254.169.254/v1", "replacement"
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPut, "/settings", input).Code)

	var audit []model.AuditLog
	require.NoError(t, model.LOG_DB.Find(&audit).Error)
	auditBytes, err := common.Marshal(audit)
	require.NoError(t, err)
	assert.NotContains(t, string(auditBytes), stale.AppSecret)
}

func TestQQBotBindingRequiresSessionProofAndSingleUse(t *testing.T) {
	user, _ := setupSecurityEnrollmentTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.ExternalIdentityClaim{}))
	user.Email = "qq-binding@example.com"
	require.NoError(t, model.DB.Model(user).Update("email", user.Email).Error)
	t.Setenv("QQ_BOT_ENABLED", "true")
	t.Setenv("QQ_BOT_APP_ID", "123456")
	t.Setenv("QQ_BOT_APP_SECRET", "fixture-secret")
	t.Setenv("QQ_BOT_APP_SECRET_FILE", "")
	t.Setenv("QQ_BOT_CHAT_MODEL", "")
	t.Setenv("QQ_BOT_CHAT_API_KEY", "")
	t.Setenv("QQ_BOT_CHAT_API_KEY_FILE", "")
	t.Setenv("QQ_BOT_GROUP_OPENIDS", "allowed")
	bundle, err := service.CreateLoginSession(user.Id, "password", "127.0.0.1", "qq-bot-binding-test")
	require.NoError(t, err)
	identity, err := service.ParseAccessToken(bundle.AccessToken)
	require.NoError(t, err)

	t.Setenv("SESSION_SECRET", "qq-binding-settings-test")
	var saved string
	runtime := qqbot.NewRuntime("", "3001", nil, func() string { return saved })
	t.Cleanup(runtime.Close)
	handler := QQBotBinding{Runtime: runtime}
	router := gin.New()
	group := router.Group("/qqbot", middleware.UserAuth(), middleware.DisableCache())
	group.GET("", handler.Get)
	group.POST("", handler.Bind)
	group.POST("/group-command", handler.GroupCommand)
	group.DELETE("", handler.Unbind)
	request := func(method, code, proof string, authenticated bool) *httptest.ResponseRecorder {
		field := "code"
		if method == http.MethodDelete {
			field = "binding_id"
		}
		raw, err := common.Marshal(map[string]string{field: code})
		require.NoError(t, err)
		req := httptest.NewRequest(method, "/qqbot", strings.NewReader(string(raw)))
		if authenticated {
			req.Header.Set("X-Security-Proof", proof)
			req.Header.Set("Authorization", "Bearer "+bundle.AccessToken)
			req.Header.Set("New-Api-User", strconv.Itoa(user.Id))
		}
		result := httptest.NewRecorder()
		router.ServeHTTP(result, req)
		return result
	}
	bindProof := func(code string) string {
		ctx, err := common.Marshal(service.AccountBindingContext{Provider: model.QQBotIdentityProvider, Code: code})
		require.NoError(t, err)
		return issueSecurityEnrollmentProof(t, identity, service.VerificationOperation{Scope: service.VerificationScopeAccountBind, Context: ctx}, service.VerificationMethodPassword)
	}
	// Previously issued private binding credentials cannot be redeemed.
	legacyCode, _, err := model.CreateAuthFlow(model.AuthFlowCreate{
		Purpose: "qq_bot_bind", Provider: "legacy", Intent: model.AuthFlowIntentBind,
		Payload: "private-openid", ExpiresAt: time.Now().Add(time.Minute),
	})
	require.NoError(t, err)
	assert.Equal(t, http.StatusUnauthorized, request(http.MethodPost, legacyCode, "", false).Code)
	assert.Contains(t, request(http.MethodPost, legacyCode, bindProof(legacyCode), true).Body.String(), "AUTH_FLOW_INVALID")
	assert.Contains(t, request(http.MethodGet, "", "", true).Body.String(), `"bound":false`)
	require.NoError(t, model.ClaimQQBotAccountAction("123456", "group:allowed:via-web", "event-id"))
	require.Error(t, model.ClaimQQBotAccountAction("123456", "group:allowed:via-web", "event-id"))

	commandRequest := httptest.NewRequest(http.MethodPost, "/qqbot/group-command", nil)
	unauthenticated := httptest.NewRecorder()
	router.ServeHTTP(unauthenticated, commandRequest)
	require.Equal(t, http.StatusUnauthorized, unauthenticated.Code)
	assert.Contains(t, request(http.MethodGet, "", "", true).Body.String(), `"group_enabled":true`)
	commandRequest.Header.Set("Authorization", "Bearer "+bundle.AccessToken)
	commandRequest.Header.Set("New-Api-User", strconv.Itoa(user.Id))
	issued := httptest.NewRecorder()
	router.ServeHTTP(issued, commandRequest)
	require.Equal(t, http.StatusOK, issued.Code)
	var issuedCommand struct{ Data struct{ Command string } }
	require.NoError(t, common.Unmarshal(issued.Body.Bytes(), &issuedCommand))
	challenge, ok := strings.CutPrefix(issuedCommand.Data.Command, "绑定 "+qqbot.GroupBindingPrefix)
	require.True(t, ok)
	receipt, err := model.ReceiveQQBotGroupLink(challenge, "123456", "allowed", "via-web")
	require.NoError(t, err)
	assert.Contains(t, request(http.MethodPost, receipt, "", true).Body.String(), "SECURITY_PROOF_REQUIRED")
	assert.Contains(t, request(http.MethodPost, receipt, bindProof(legacyCode), true).Body.String(), "SECURITY_PROOF_CONTEXT_MISMATCH")
	settings, err := runtime.Settings("")
	require.NoError(t, err)
	settings.DisabledCommands = []string{"bind"}
	saved, err = runtime.PrepareUpdate("", qqbot.SettingsUpdate{PublicSettingsFields: settings.PublicSettingsFields, Revision: settings.Revision}, user.Id)
	require.NoError(t, err)
	assert.Contains(t, request(http.MethodGet, "", "", true).Body.String(), `"group_enabled":false`)
	blocked := httptest.NewRecorder()
	router.ServeHTTP(blocked, commandRequest)
	assert.Contains(t, blocked.Body.String(), "AUTH_FLOW_INVALID")
	assert.Contains(t, request(http.MethodPost, receipt, bindProof(receipt), true).Body.String(), "AUTH_FLOW_INVALID")
	disabledSettings := saved
	saved = ""
	result := request(http.MethodPost, receipt, bindProof(receipt), true)
	require.Equal(t, http.StatusOK, result.Code, result.Body.String())
	assert.Contains(t, result.Body.String(), `"bound":true`)
	assert.NotContains(t, result.Body.String(), receipt)
	assert.NotContains(t, result.Body.String(), "via-web")
	assert.NotContains(t, result.Body.String(), "allowed")
	var status struct {
		Data struct{ Links []model.QQBotAccountLink }
	}
	require.NoError(t, common.Unmarshal(result.Body.Bytes(), &status))
	require.Len(t, status.Data.Links, 1)
	link := status.Data.Links[0]
	assert.Equal(t, model.QQBotGroupLabel("123456", "allowed"), link.Group)
	assert.Contains(t, request(http.MethodPost, receipt, bindProof(receipt), true).Body.String(), "AUTH_FLOW_INVALID")
	linked, err := model.GetQQBotGroupUser("123456", "allowed", "via-web")
	require.NoError(t, err)
	assert.Equal(t, user.Id, linked.Id)
	otherToken, err := model.StartQQBotGroupLink("123456", identity)
	require.NoError(t, err)
	otherReceipt, err := model.ReceiveQQBotGroupLink(otherToken, "123456", "allowed", "different-member")
	require.NoError(t, err)
	assert.Contains(t, request(http.MethodPost, otherReceipt, bindProof(otherReceipt), true).Body.String(), "ACCOUNT_ALREADY_BOUND")
	// Disabling new bindings must not prevent the owner from unlinking.
	saved = disabledSettings
	legacy := model.ExternalIdentityClaim{UserId: user.Id, Provider: model.QQBotIdentityProvider, Subject: "private-openid"}
	require.NoError(t, model.DB.Create(&legacy).Error)
	unbind := func(id int64) string {
		ctx, err := common.Marshal(service.QQBotUnbindingContext{BindingID: id})
		require.NoError(t, err)
		return issueSecurityEnrollmentProof(t, identity, service.VerificationOperation{Scope: service.VerificationScopeQQBotUnbind, Context: ctx}, service.VerificationMethodPassword)
	}
	linkID := strconv.FormatInt(link.ID, 10)
	assert.Contains(t, request(http.MethodDelete, "", "", true).Body.String(), "AUTH_FLOW_INVALID")
	assert.Contains(t, request(http.MethodDelete, linkID, "", true).Body.String(), "SECURITY_PROOF_REQUIRED")
	assert.Contains(t, request(http.MethodDelete, linkID, unbind(legacy.Id), true).Body.String(), "SECURITY_PROOF_CONTEXT_MISMATCH")
	unbindProof := unbind(link.ID)
	assert.Contains(t, request(http.MethodDelete, linkID, unbindProof, true).Body.String(), `"bound":true`)
	assert.NotEqual(t, http.StatusOK, request(http.MethodDelete, linkID, unbindProof, true).Code)
	_, err = model.GetQQBotGroupUser("123456", "allowed", "via-web")
	require.Error(t, err)
	assert.Contains(t, request(http.MethodDelete, strconv.FormatInt(legacy.Id, 10), unbind(legacy.Id), true).Body.String(), `"bound":false`)

	var audits []model.AuditLog
	require.NoError(t, model.LOG_DB.Find(&audits).Error)
	payload, err := common.Marshal(audits)
	require.NoError(t, err)
	assert.NotContains(t, string(payload), legacyCode)
	assert.NotContains(t, string(payload), otherReceipt)
	assert.NotContains(t, string(payload), challenge)
	assert.NotContains(t, string(payload), receipt)
	assert.NotContains(t, string(payload), "private-openid")
	assert.NotContains(t, string(payload), unbindProof)
}
