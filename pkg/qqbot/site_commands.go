package qqbot

import (
	"cmp"
	"context"
	"maps"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/shopspring/decimal"
)

const siteResultLimit = 6

func (b *Bot) handleSiteCommand(ctx context.Context, event groupMessage, text string) bool {
	command, argument := text, ""
	if i := strings.IndexFunc(text, unicode.IsSpace); i >= 0 {
		command, argument = text[:i], strings.TrimSpace(text[i:])
	}
	switch strings.ToLower(command) {
	case "models", "模型":
		b.reply(ctx, event, b.modelList(ctx, argument))
	case "price", "价格", "價格":
		if argument == "" {
			b.reply(ctx, event, botText(i18n.MsgQQBotPriceUsage))
		} else {
			b.reply(ctx, event, b.modelPrice(ctx, argument))
		}
	case "status", "状态", "狀態", "网站状态", "網站狀態", "channels", "渠道状态", "渠道狀態":
		b.replyChannelStatus(ctx, event, argument)
	default:
		return false
	}
	return true
}

// publicSiteResponse uses the ordinary dashboard endpoints as a guest. Bot
// credentials, model API keys and incoming QQ headers never reach these routes.
func (b *Bot) publicSiteResponse(ctx context.Context, path string, data any) string {
	if b.gateway == nil {
		return i18n.MsgQQBotSiteQueryUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://localhost"+path, nil)
	if err != nil {
		return i18n.MsgQQBotSiteQueryUnavailable
	}
	req.RemoteAddr = "127.0.0.1:0"
	req.RequestURI = req.URL.RequestURI()
	response := &gatewayResponseWriter{header: make(http.Header), limit: 8 << 20}
	b.gateway.ServeHTTP(response, req)
	switch response.status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return i18n.MsgQQBotSiteQueryPrivate
	case http.StatusOK:
		if !response.truncated && common.Unmarshal(response.body.Bytes(), data) == nil {
			return ""
		}
	}
	return i18n.MsgQQBotSiteQueryUnavailable
}

type sitePricing struct {
	Data        []siteModelPrice   `json:"data"`
	Success     bool               `json:"success"`
	GroupRatios map[string]float64 `json:"group_ratio"`
}

type siteModelPrice struct {
	Name            string              `json:"model_name"`
	Groups          []string            `json:"enable_groups"`
	GroupPrices     map[string]float64  `json:"group_request_prices"`
	QuotaType       int                 `json:"quota_type"`
	ModelPrice      *float64            `json:"model_price"`
	ModelRatio      *float64            `json:"model_ratio"`
	CompletionRatio *float64            `json:"completion_ratio"`
	CacheReadRatio  *float64            `json:"cache_ratio"`
	CacheWriteRatio *float64            `json:"create_cache_ratio"`
	BillingMode     string              `json:"billing_mode"`
	PluginVariants  []common.RawMessage `json:"billing_plugin_variants"`
}

func (b *Bot) modelList(ctx context.Context, keyword string) string {
	var pricing sitePricing
	if failure := b.publicSiteResponse(ctx, "/api/pricing", &pricing); failure != "" {
		return botText(failure)
	}
	if !pricing.Success {
		return botText(i18n.MsgQQBotSiteQueryUnavailable)
	}
	names := make([]string, 0, len(pricing.Data))
	keyword = strings.ToLower(keyword)
	for _, item := range pricing.Data {
		if item.Name != "" && strings.Contains(strings.ToLower(item.Name), keyword) {
			names = append(names, item.Name)
		}
	}
	slices.Sort(names)
	names = slices.Compact(names)
	if len(names) == 0 {
		return botText(i18n.MsgQQBotNoModels)
	}
	header := botText(i18n.MsgQQBotModelsFound, map[string]any{"Count": len(names)})
	result := header + "\n" + strings.Join(names[:min(len(names), siteResultLimit)], "\n")
	if len(names) > siteResultLimit {
		result += "\n" + botText(i18n.MsgQQBotMoreModels)
	}
	return withSiteLink(result, "pricing")
}

func (b *Bot) modelPrice(ctx context.Context, name string) string {
	var pricing sitePricing
	if failure := b.publicSiteResponse(ctx, "/api/pricing", &pricing); failure != "" {
		return botText(failure)
	}
	if !pricing.Success {
		return botText(i18n.MsgQQBotSiteQueryUnavailable)
	}
	for _, item := range pricing.Data {
		if item.Name != name {
			continue
		}
		base := botText(i18n.MsgQQBotComplexPrice)
		switch {
		case item.BillingMode != "" && item.BillingMode != "ratio", len(item.PluginVariants) > 0:
			// The model square renders request-dependent and plugin rules.
		case item.QuotaType == 1 && isPriceNumber(item.ModelPrice):
			base = botText(i18n.MsgQQBotPerCallPrice, map[string]any{
				"Price": decimal.NewFromFloat(*item.ModelPrice).String(),
			})
		case item.QuotaType == 0 && isPriceNumber(item.ModelRatio) && isPriceNumber(item.CompletionRatio):
			// Match the public model square's base USD credits per million tokens.
			input := decimal.NewFromFloat(*item.ModelRatio).Mul(decimal.NewFromInt(2))
			base = botText(i18n.MsgQQBotTokenPrice, map[string]any{
				"Input": input.String(), "Output": input.Mul(decimal.NewFromFloat(*item.CompletionRatio)).String(),
			})
			if isPriceNumber(item.CacheReadRatio) {
				base += "\n" + botText(i18n.MsgQQBotCacheReadPrice, map[string]any{
					"Price": input.Mul(decimal.NewFromFloat(*item.CacheReadRatio)).String(),
				})
			}
			if isPriceNumber(item.CacheWriteRatio) {
				base += "\n" + botText(i18n.MsgQQBotCacheWritePrice, map[string]any{
					"Price": input.Mul(decimal.NewFromFloat(*item.CacheWriteRatio)).String(),
				})
			}
		}
		return withSiteLink(item.Name+"\n"+base, "pricing/"+url.PathEscape(item.Name))
	}
	return botText(i18n.MsgQQBotPriceModelMissing)
}

func isPriceNumber(value *float64) bool {
	return value != nil && *value >= 0 && !math.IsInf(*value, 0) && !math.IsNaN(*value)
}

type statusSample struct {
	Status int `json:"status"`
	Ping   int `json:"ping"`
}

type statusGroup struct {
	name    string
	stats   perfmetrics.RequestWindowStats
	samples []statusSample
	detail  string
}

const maxStatusGroups = 16

func (b *Bot) replyChannelStatus(ctx context.Context, event groupMessage, group string) {
	var status struct {
		Success     bool                           `json:"success"`
		Unavailable bool                           `json:"request_stats_unavailable"`
		Stats       perfmetrics.RecentRequestStats `json:"request_stats"`
		Data        []struct {
			Monitors []struct {
				Group      string         `json:"group"`
				Heartbeats []statusSample `json:"heartbeats"`
			} `json:"monitors"`
		} `json:"data"`
	}
	if failure := b.publicSiteResponse(ctx, "/api/uptime/status?source=requests", &status); failure != "" {
		b.reply(ctx, event, botText(failure))
		return
	}
	if !status.Success || status.Unavailable {
		b.reply(ctx, event, botText(i18n.MsgQQBotSiteQueryUnavailable))
		return
	}
	timelines := make(map[string][]statusSample)
	for _, category := range status.Data {
		for _, monitor := range category.Monitors {
			timelines[monitor.Group] = monitor.Heartbeats
		}
	}
	models := make(map[string][]string)
	for name := range status.Stats.ByGroup {
		models[name] = nil
	}
	var pricing sitePricing
	if failure := b.publicSiteResponse(ctx, "/api/pricing", &pricing); failure == "" && pricing.Success {
		for name := range pricing.GroupRatios {
			models[name] = nil
		}
		for _, item := range pricing.Data {
			for _, name := range item.Groups {
				models[name] = append(models[name], item.Name)
			}
		}
	} else {
		pricing.GroupRatios = nil
	}
	globalModels := models["all"]
	delete(models, "all")
	names := slices.Collect(maps.Keys(models))
	if group != "" {
		if _, ok := models[group]; !ok {
			b.reply(ctx, event, botText(i18n.MsgQQBotNoChannelSamples))
			return
		}
		names = []string{group}
	}
	slices.SortFunc(names, func(a, b string) int {
		return cmp.Or(cmp.Compare(status.Stats.ByGroup[b].OneHour.RequestCount, status.Stats.ByGroup[a].OneHour.RequestCount), strings.Compare(a, b))
	})

	caption := botText(i18n.MsgQQBotNoChannelSamples)
	if group != "" {
		caption = formatSiteStatus(group, status.Stats.ByGroup[group].OneHour)
	} else if status.Stats.OneHour.HasData {
		caption = formatSiteStatus(botText(i18n.MsgQQBotAllChannels), status.Stats.OneHour)
	}
	lines := []string{botText(i18n.MsgQQBotChannelStatusHeading), caption}
	rows := make([]statusGroup, 0, min(len(names), maxStatusGroups))
	for _, name := range names[:min(len(names), maxStatusGroups)] {
		row := statusGroup{name: name, stats: status.Stats.ByGroup[name].OneHour, samples: timelines[name]}
		var detail []string
		if ratio, ok := pricing.GroupRatios[name]; ok {
			detail = append(detail, botText(i18n.MsgQQBotStatusRatio, map[string]any{"Ratio": strconv.FormatFloat(ratio, 'f', -1, 64)}))
		}
		items := append(models[name], globalModels...)
		slices.Sort(items)
		items = slices.Compact(items)
		if len(items) > 0 {
			detail = append(detail, botText(i18n.MsgQQBotStatusModelCount, map[string]any{"Count": len(items)}))
		}
		row.detail = strings.Join(detail, " · ")
		rows = append(rows, row)
		if group == "" && row.stats.HasData && len(lines) < siteResultLimit+2 {
			lines = append(lines, formatSiteStatus(name, row.stats))
		}
		if group != "" && len(items) > 0 {
			caption = botText(i18n.MsgQQBotStatusModels, map[string]any{
				"Models": strings.Join(items[:min(len(items), siteResultLimit)], "、"), "Count": len(items),
			})
			lines = append(lines, caption)
		}
	}
	if len(names) > maxStatusGroups {
		caption += "\n" + botText(i18n.MsgQQBotMoreChannels)
	}
	if len(rows) > 0 {
		png, err := renderStatusCard(b.now(), rows)
		if err == nil {
			err = b.sendStatusImage(ctx, event, png, withSiteLink(caption, "site-status"))
		}
		if err == nil || ctx.Err() != nil {
			return
		}
		logger.LogWarn(ctx, common.LogText("QQ bot status image failed, falling back to text: %v", err))
	}
	if len(names) > siteResultLimit {
		lines = append(lines, botText(i18n.MsgQQBotMoreChannels))
	}
	b.reply(ctx, event, withSiteLink(strings.Join(lines, "\n"), "site-status"))
}

func formatSiteStatus(name string, stats perfmetrics.RequestWindowStats) string {
	if !stats.HasData {
		return name + " · " + botText(i18n.MsgQQBotNoChannelSamples)
	}
	return botText(i18n.MsgQQBotChannelStatusLine, map[string]any{
		"Name": name, "Count": stats.RequestCount, "Rate": strconv.FormatFloat(stats.SuccessRate, 'f', 1, 64),
	})
}

func withSiteLink(text, path string) string {
	common.OptionMapRWMutex.RLock()
	address := common.OptionMap["ServerAddress"]
	common.OptionMapRWMutex.RUnlock()
	base, err := url.Parse(strings.TrimSpace(address))
	if err != nil || base.Scheme != "https" || base.Hostname() == "" || base.User != nil || base.RawQuery != "" || base.Fragment != "" {
		return text
	}
	return text + "\n" + strings.TrimRight(base.String(), "/") + "/" + path
}
