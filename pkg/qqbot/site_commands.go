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
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/shopspring/decimal"
)

const siteResultLimit = 6

func siteCommand(text string) (string, string) {
	body := strings.TrimPrefix(strings.TrimSpace(text), "/")
	name, argument := body, ""
	if i := strings.IndexFunc(body, unicode.IsSpace); i >= 0 {
		name, argument = body[:i], strings.TrimSpace(body[i:])
	}
	switch strings.ToLower(name) {
	case "查错", "查錯", "诊断", "診斷", "diagnose":
		return "diagnose", argument
	case "线路", "線路", "分组", "分組", "route":
		return "route", argument
	case "models", "模型":
		return "models", argument
	case "price", "价格", "價格":
		return "price", argument
	case "全部分组状态", "全部分組狀態":
		if argument == "" {
			return "group-health", ""
		}
	case "分组状态", "分組狀態":
		return "group-health", argument
	case "模型状态", "模型狀態":
		if argument != "" {
			return "model-health", argument
		}
	case "status", "状态", "狀態", "网站状态", "網站狀態", "channels", "渠道状态", "渠道狀態":
		return "status", argument
	case "", "help", "帮助", "幫助", "菜单", "選單":
		if body == name {
			return "menu", ""
		}
	}
	return "", ""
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
	UsableGroups map[string]struct {
		Description string `json:"desc"`
	} `json:"usable_group"`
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

func (b *Bot) modelList(ctx context.Context, keyword string) botMessage {
	var pricing sitePricing
	if failure := b.publicSiteResponse(ctx, "/api/pricing", &pricing); failure != "" {
		return botMessage{text: botText(failure)}
	}
	if !pricing.Success {
		return botMessage{text: botText(i18n.MsgQQBotSiteQueryUnavailable)}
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
		return botMessage{text: botText(i18n.MsgQQBotNoModels)}
	}
	title := botText(i18n.MsgQQBotModelList)
	summary := botText(i18n.MsgQQBotModelsFound, map[string]any{"Count": len(names)})
	result := "【" + title + "】" + summary + "\n" + modelPreview(names)
	md := []string{messageHeading(title), "", summary, ""}
	var rows []tableRow
	var labels []string
	for _, name := range names[:min(len(names), siteResultLimit)] {
		label := qqLabel(name)
		rows = append(rows, tableRow{name: label})
		labels = append(labels, label)
		md = append(md, "- "+markdownEscape.Replace(label))
	}
	footer := ""
	if len(names) > siteResultLimit {
		hint := botText(i18n.MsgQQBotMoreModels)
		result += "\n\n" + hint
		footer = botText(i18n.MsgQQBotModelOverflow, map[string]any{"Count": len(names) - siteResultLimit}) + " · " + hint
		md = append(md, "", "> "+footer)
	}
	return botMessage{
		text:     withSiteLink(result, "pricing"),
		markdown: withSiteLink(strings.Join(md, "\n"), "pricing"),
		filename: "models.png", caption: withSiteLink(strings.Join(labels, "\n"), "pricing"),
		image: renderTable(b.now(), title, summary, []tableSection{{title: botText(i18n.MsgQQBotModelName), rows: rows, accent: cardBlue}}, footer),
	}
}

func modelPreview(names []string) string {
	var lines []string
	for _, name := range names[:min(len(names), siteResultLimit)] {
		lines = append(lines, "• "+qqLabel(name))
	}
	if len(names) > siteResultLimit {
		lines = append(lines, botText(i18n.MsgQQBotModelOverflow, map[string]any{"Count": len(names) - siteResultLimit}))
	}
	return strings.Join(lines, "\n")
}

func (b *Bot) modelPrice(ctx context.Context, name string) botMessage {
	var pricing sitePricing
	if failure := b.publicSiteResponse(ctx, "/api/pricing", &pricing); failure != "" {
		return botMessage{text: botText(failure)}
	}
	if !pricing.Success {
		return botMessage{text: botText(i18n.MsgQQBotSiteQueryUnavailable)}
	}
	for _, item := range pricing.Data {
		if item.Name != name {
			continue
		}
		var base, unit string
		var rows []tableRow
		switch {
		case item.BillingMode != "" && item.BillingMode != "ratio", len(item.PluginVariants) > 0:
			// The model square renders request-dependent and plugin rules.
		case item.QuotaType == 1 && isPriceNumber(item.ModelPrice):
			price := decimal.NewFromFloat(*item.ModelPrice).String()
			unit = botText(i18n.MsgQQBotCallUnit)
			rows = append(rows, tableRow{name: botText(i18n.MsgQQBotCall), value: price})
			base = botText(i18n.MsgQQBotPerCallPrice, map[string]any{
				"Price": price,
			})
		case item.QuotaType == 0 && isPriceNumber(item.ModelRatio) && isPriceNumber(item.CompletionRatio):
			// Match the public model square's base USD credits per million tokens.
			input := decimal.NewFromFloat(*item.ModelRatio).Mul(decimal.NewFromInt(2))
			output := input.Mul(decimal.NewFromFloat(*item.CompletionRatio)).String()
			unit = botText(i18n.MsgQQBotTokenUnit)
			rows = append(rows, tableRow{name: botText(i18n.MsgQQBotInput), value: input.String()}, tableRow{name: botText(i18n.MsgQQBotOutput), value: output})
			base = botText(i18n.MsgQQBotTokenPrice, map[string]any{
				"Input": input.String(), "Output": output,
			})
			if isPriceNumber(item.CacheReadRatio) {
				price := input.Mul(decimal.NewFromFloat(*item.CacheReadRatio)).String()
				rows = append(rows, tableRow{name: botText(i18n.MsgQQBotCacheRead), value: price})
				base += "\n" + botText(i18n.MsgQQBotCacheReadPrice, map[string]any{
					"Price": price,
				})
			}
			if isPriceNumber(item.CacheWriteRatio) {
				price := input.Mul(decimal.NewFromFloat(*item.CacheWriteRatio)).String()
				rows = append(rows, tableRow{name: botText(i18n.MsgQQBotCacheWrite), value: price})
				base += "\n" + botText(i18n.MsgQQBotCacheWritePrice, map[string]any{
					"Price": price,
				})
			}
		}
		if base == "" {
			base = botText(i18n.MsgQQBotComplexPrice)
		} else {
			base += "\n\n" + botText(i18n.MsgQQBotPriceNote)
		}
		title := botText(i18n.MsgQQBotPriceHeading, map[string]any{"Name": qqLabel(item.Name)})
		path := "pricing/" + url.PathEscape(item.Name)
		msg := botMessage{text: withSiteLink(title+"\n\n"+base, path)}
		if len(rows) > 0 {
			msg.filename = "price.png"
			msg.caption = withSiteLink(title, path)
			msg.image = renderTable(b.now(), botText(i18n.MsgQQBotPriceTable), qqLabel(item.Name), []tableSection{
				{title: botText(i18n.MsgQQBotPriceItem), unit: unit, rows: rows, accent: cardGreen},
			}, botText(i18n.MsgQQBotPriceNote))
		}
		return msg
	}
	if !b.commandEnabled(false, "models") {
		return botMessage{text: botText(i18n.MsgQQBotNoModels)}
	}
	return botMessage{text: botText(i18n.MsgQQBotPriceModelMissing)}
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
		return cmp.Or(cmp.Compare(status.Stats.ByGroup[b].ThirtyMinutes.RequestCount, status.Stats.ByGroup[a].ThirtyMinutes.RequestCount), strings.Compare(a, b))
	})

	caption := botText(i18n.MsgQQBotNoChannelSamples)
	if group != "" {
		caption = formatSiteStatus(group, status.Stats.ByGroup[group].ThirtyMinutes)
	} else if status.Stats.ThirtyMinutes.HasData {
		caption = formatSiteStatus(botText(i18n.MsgQQBotAllChannels), status.Stats.ThirtyMinutes)
	}
	lines := []string{"【" + botText(i18n.MsgQQBotChannelStatusHeading) + "】", caption}
	rows := make([]statusGroup, 0, min(len(names), maxStatusGroups))
	for _, name := range names[:min(len(names), maxStatusGroups)] {
		row := statusGroup{name: name, stats: status.Stats.ByGroup[name].ThirtyMinutes, samples: timelines[name]}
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
			lines = append(lines, "• "+formatSiteStatus(name, row.stats))
		}
		if group != "" && len(items) > 0 {
			preview := botText(i18n.MsgQQBotStatusModels, map[string]any{
				"Models": modelPreview(items), "Count": len(items),
			})
			caption += "\n\n" + preview
			lines = append(lines, "\n"+preview)
		}
	}
	if len(names) > maxStatusGroups {
		caption += "\n" + botText(i18n.MsgQQBotMoreChannels)
	}
	if len(names) > siteResultLimit {
		lines = append(lines, "\n"+botText(i18n.MsgQQBotMoreChannels))
	}
	msg := botMessage{text: withSiteLink(strings.Join(lines, "\n"), "site-status")}
	if len(rows) > 0 {
		if data, err := renderStatusCard(b.now(), rows); err == nil {
			msg.image = data
		}
		msg.filename = "status.png"
		msg.caption = withSiteLink(caption, "site-status")
	}
	b.replyMessage(ctx, event, msg)
}

func formatSiteStatus(name string, stats perfmetrics.RequestWindowStats) string {
	name = qqLabel(name)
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
	link := strings.TrimRight(base.String(), "/") + "/" + path
	if utf8.RuneCountInString(text)+utf8.RuneCountInString(link)+2 > qqTextLimit {
		return text
	}
	return text + "\n\n" + link
}
