package qqbot

import (
	"context"
	"crypto/ed25519"
	"errors"
	"maps"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/service"
	"github.com/go-redis/redis/v8"
)

const (
	WebhookPath = "/api/qqbot/webhook"
	qqAPI       = "https://api.bot.qq.com"
)

var groupOpenID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

type config struct {
	disabledCommands      []string
	disabledNotifications []string
	appID                 string
	appSecret             string
	groups                map[string]struct{}
	managedGroups         map[string]struct{}
	notifyGroups          []string
	admissionGroups       map[string]struct{}
	aiAdmissionEnabled    bool
	chatModel             string
	chatKey               string
	chatURL               string
	chatProtocol          string
	chatReasoningEffort   string
	chatSource            string
	chatTokenID           int
	chatOwnerID           int
	gateway               http.Handler
}

// Bot accepts signed QQ callbacks and sends group or private messages.
type Bot struct {
	config
	qqAPI       string
	signingKey  ed25519.PrivateKey
	qqClient    *http.Client
	chatClient  *http.Client
	imageClient *http.Client
	now         func() time.Time
	redis       *redis.Client

	claims    *callbackClaims
	history   chatHistory
	discovery *groupDiscovery

	ctx    context.Context
	cancel context.CancelFunc
	slots  chan struct{}
	jobsMu sync.Mutex
	jobs   sync.WaitGroup

	tokenGate    chan struct{}
	accessToken  string
	tokenExpires time.Time
}

func newBot(cfg config, redisClient *redis.Client) *Bot {
	if cfg.chatReasoningEffort == "" {
		cfg.chatReasoningEffort = defaultChatReasoningEffort
	}
	seed := make([]byte, ed25519.SeedSize)
	for i := range seed {
		seed[i] = cfg.appSecret[i%len(cfg.appSecret)]
	}
	noRedirect := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	ctx, cancel := context.WithCancel(context.Background())
	chatClient := &http.Client{
		Timeout: 30 * time.Second, CheckRedirect: noRedirect,
		Transport: &http.Transport{MaxIdleConnsPerHost: 8, IdleConnTimeout: 30 * time.Second},
	}
	switch {
	case cfg.chatSource == ChatSourceExternal:
		chatClient = service.NewPublicHTTPSClient()
	case cfg.chatTokenID > 0:
		chatClient.Transport = builtinChatTransport{gateway: cfg.gateway, ownerID: cfg.chatOwnerID, tokenID: cfg.chatTokenID}
	}
	return &Bot{
		config:      cfg,
		qqAPI:       qqAPI,
		signingKey:  ed25519.NewKeyFromSeed(seed),
		qqClient:    &http.Client{Timeout: 8 * time.Second, CheckRedirect: noRedirect},
		chatClient:  chatClient,
		imageClient: service.NewPublicHTTPSClient(),
		now:         time.Now,
		redis:       redisClient,
		claims:      &callbackClaims{expires: make(map[string]time.Time)},
		discovery:   &groupDiscovery{},
		ctx:         ctx,
		cancel:      cancel,
		slots:       make(chan struct{}, 8),
		tokenGate:   make(chan struct{}, 1),
	}
}

// Close stops accepting jobs, cancels active requests and waits for them to exit.
func (b *Bot) Close() {
	b.jobsMu.Lock()
	b.cancel()
	b.jobsMu.Unlock()
	b.jobs.Wait()
	b.chatClient.CloseIdleConnections()
	b.imageClient.CloseIdleConnections()
}

// claim prevents two callbacks from processing the same message or passing the
// same cooldown. Redis shares the claim across replicas when configured.
type callbackClaims struct {
	mu          sync.Mutex
	expires     map[string]time.Time
	nextCleanup time.Time
}

func (b *Bot) claim(ctx context.Context, key string, ttl time.Duration) (bool, error) {
	key = "qqbot:" + b.appID + ":" + key
	if b.redis != nil {
		return b.redis.SetNX(ctx, key, "1", ttl).Result()
	}
	claims := b.claims
	claims.mu.Lock()
	defer claims.mu.Unlock()
	now := b.now()
	if now.After(claims.nextCleanup) {
		maps.DeleteFunc(claims.expires, func(_ string, expires time.Time) bool { return !now.Before(expires) })
		claims.nextCleanup = now.Add(time.Minute)
	}
	if now.Before(claims.expires[key]) {
		return false, nil
	}
	if len(claims.expires) >= 8192 {
		return false, errors.New("QQ bot callback capacity exhausted")
	}
	claims.expires[key] = now.Add(ttl)
	return true, nil
}

func (b *Bot) reply(ctx context.Context, event groupMessage, text string) {
	b.replyMessage(ctx, event, botMessage{text: text})
}

func (b *Bot) replyMessage(ctx context.Context, event groupMessage, msg botMessage) {
	if err := b.sendMessage(ctx, event, msg); err != nil && ctx.Err() == nil {
		logger.LogWarn(ctx, common.LogText("QQ bot reply failed: %v", err))
	}
}

func botText(key string, args ...map[string]any) string {
	return i18n.Translate(i18n.LangZhCN, key, args...)
}

func (b *Bot) commandEnabled(private bool, command string) bool {
	if command == "group-health" || command == "model-health" {
		command = "status"
	}
	// A group binding starts and finishes in private chat. Gate all steps together.
	if command == "bind" || command == "confirm-bind" {
		return !slices.Contains(b.disabledCommands, "bind")
	}
	if private {
		return !slices.Contains(b.disabledCommands, "private."+command)
	}
	return !slices.Contains(b.disabledCommands, "group."+command)
}

func (b *Bot) respond(ctx context.Context, event groupMessage) {
	if event.Admission != nil {
		b.reviewJoin(ctx, *event.Admission)
		return
	}
	text := strings.TrimSpace(event.Content)
	if event.Private {
		command, argument := accountCommand(text)
		if !b.commandEnabled(true, command) {
			return
		}
		switch command {
		case "bind", "confirm-bind":
			if command == "bind" && argument == "" {
				b.replyWithCommands(ctx, event, botText(i18n.MsgQQBotBindScope), messageHeading(botText(i18n.MsgQQBotBindTitle))+"\n\n> "+botText(i18n.MsgQQBotBindPrompt),
					[][]commandButton{{
						{label: "绑定 私聊", needsArgument: true},
						{label: "绑定 群聊", needsArgument: true},
					}})
				return
			}
			b.reply(ctx, event, b.privateBindingReply(ctx, event.Author.UserOpenID, command, argument))
		case "balance", "checkin", "lottery", "usage", "admission":
			b.replyMessage(ctx, event, accountReceipt(b.accountReply(ctx, event, command, argument)))
		default:
			if b.commandEnabled(true, "menu") {
				b.replyPrivateHelp(ctx, event)
			}
		}
		return
	}
	// Some QQ payloads include a mention before the user's text.
	if rest, ok := strings.CutPrefix(text, "<@!"); ok {
		if _, following, ok := strings.Cut(rest, ">"); ok {
			text = strings.TrimSpace(following)
		}
	}
	if text == "清空上下文" || text == "/清空上下文" {
		b.clearConversation(event)
		b.reply(ctx, event, botText(i18n.MsgQQBotHistoryCleared))
		return
	}
	if command, argument := accountCommand(text); command != "" {
		if command != "confirm-bind" && command != "admission" && b.commandEnabled(false, command) {
			text := b.accountReply(ctx, event, command, argument)
			if command == "bind" {
				b.reply(ctx, event, text)
			} else {
				b.replyMessage(ctx, event, accountReceipt(text))
			}
		}
		return
	}
	command, argument := siteCommand(text)
	var imageURLs []string
	for _, file := range event.Attachments {
		if strings.HasPrefix(strings.ToLower(file.ContentType), "image/") {
			imageURLs = append(imageURLs, file.URL)
		}
	}
	if len(imageURLs) > 0 && text == "" {
		command = ""
	}
	if len(text) > 8000 {
		b.reply(ctx, event, botText(i18n.MsgQQBotInputTooLong))
		return
	}
	naturalQuestion := command == ""
	if naturalQuestion {
		command, argument = supportQuestion(text)
		if statusQuestion.MatchString(text) && !requestID.MatchString(text) {
			if !b.commandEnabled(false, "status") {
				return
			}
			command, argument = "", ""
		}
	}
	if !b.commandEnabled(false, command) {
		return
	}
	if naturalQuestion || command == "route" || command == "diagnose" {
		if sensitiveQuestion.MatchString(text) || credentialText.MatchString(text) {
			b.reply(ctx, event, botText(i18n.MsgQQBotSupportScope))
			return
		}
	}
	// Only a typed request ID can select an account-scoped lookup.
	imageQuestion := len(imageURLs) > 0 && (naturalQuestion || command == "diagnose") && !requestID.MatchString(text)
	if imageQuestion || (naturalQuestion && command == "diagnose" && argument == "") {
		command = ""
	}
	switch command {
	case "route", "diagnose", "group-health", "model-health":
		allowed, err := b.claim(ctx, "support:"+event.GroupID+":"+event.Author.OpenID, 3*time.Second)
		if err != nil || !allowed {
			b.reply(ctx, event, botText(i18n.MsgQQBotChatCooldown))
			return
		}
		switch command {
		case "group-health", "model-health":
			group, modelName := argument, ""
			if command == "model-health" {
				group, modelName = "", argument
			}
			value := b.groupHealth(ctx, group, modelName)
			b.remember(event, chatTurn{text, value}, "")
			b.reply(ctx, event, value)
		case "route":
			b.reply(ctx, event, b.publicRoute(ctx, argument))
		case "diagnose":
			if ids := requestID.FindAllString(argument, 2); len(ids) == 1 {
				b.remember(event, chatTurn{}, ids[0])
			}
			b.reply(ctx, event, b.diagnose(event, argument))
		}
	case "menu":
		b.replyGroupHelp(ctx, event)
	case "models":
		b.replyMessage(ctx, event, b.modelList(ctx, argument))
	case "price":
		if argument == "" {
			b.reply(ctx, event, botText(i18n.MsgQQBotPriceUsage))
		} else {
			b.replyMessage(ctx, event, b.modelPrice(ctx, argument))
		}
	case "status":
		b.replyChannelStatus(ctx, event, argument)
	default:
		if b.chatModel == "" || (strings.HasPrefix(text, "/") && len(imageURLs) == 0) {
			b.reply(ctx, event, botText(i18n.MsgQQBotChatUnsupported))
			return
		}
		allowed, err := b.claim(ctx, "chat:"+event.GroupID+":"+event.Author.OpenID, 8*time.Second)
		if err != nil {
			b.reply(ctx, event, botText(i18n.MsgQQBotChatUnavailable))
			return
		}
		if !allowed {
			b.reply(ctx, event, botText(i18n.MsgQQBotChatCooldown))
			return
		}
		allowed, err = b.claim(ctx, "chat-group:"+event.GroupID, 8*time.Second)
		if err != nil {
			b.reply(ctx, event, botText(i18n.MsgQQBotChatUnavailable))
			return
		}
		if !allowed {
			b.reply(ctx, event, botText(i18n.MsgQQBotChatCooldown))
			return
		}
		answer, err := b.chat(ctx, event, text, imageURLs...)
		if errors.Is(err, errUnsupportedQuestion) {
			answer = botText(i18n.MsgQQBotChatUnsupported)
		} else if err != nil {
			logger.LogWarn(ctx, common.LogText("QQ bot chat failed: %v", err))
			answer = botText(i18n.MsgQQBotChatUnavailable)
		}
		if credentialText.MatchString(answer) {
			answer = botText(i18n.MsgQQBotSupportScope)
		}
		b.reply(ctx, event, answer)
	}
}
