package qqbot

import (
	"regexp"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/i18n"
)

var (
	pricePrefix = regexp.MustCompile(`(?i)^(?:模型)?(?:[价價]格|[报報][价價]|price\b)\s*[:：]?\s*`)
	priceSuffix = regexp.MustCompile(`(?i)\s*(?:的|现在|目前|当前|現在)?\s*(?:(?:模型)?(?:[价價]格|[报報][价價]|[单單][价價]|[费費]用)(?:是?多少[钱錢]?)?|多少[钱錢]|怎[么麼](?:收[费費]|[计計][费費])|\bprice)(?:呢|啊|呀)?$`)
)

func priceQuestion(text string) (string, bool) {
	query := strings.TrimSpace(strings.TrimRight(text, "？?！!。～~"))
	query = strings.TrimLeft(strings.TrimPrefix(strings.TrimPrefix(query, "请问"), "請問"), " ，,")
	query = statusIntro.ReplaceAllString(query, "")
	name := priceSuffix.ReplaceAllString(query, "")
	if name == query {
		name = pricePrefix.ReplaceAllString(query, "")
	}
	name = strings.TrimSpace(name)
	return name, name != query && statusIdentifier.MatchString(name) && publicMetricName(name)
}

// The webhook may also deliver ordinary group messages. Only accept a
// versioned model or a listed number from the member we just asked.
// Consume the prompt after QQ message deduplication, never during admission.
func (b *Bot) priceFollowup(event groupMessage, text string, consume bool) string {
	h := &b.history
	key := chatIdentity{event.GroupID, event.Author.OpenID}
	h.mu.Lock()
	c := h.entries[key]
	choices := c.priceChoices
	if consume && choices != nil {
		c.priceChoices = nil
		h.entries[key] = c
	}
	h.mu.Unlock()
	if choices == nil || !b.now().Before(c.priceUntil) {
		return ""
	}
	if n, err := strconv.Atoi(text); err == nil && n > 0 && n <= len(choices) {
		return choices[n-1]
	}
	if statusIdentifier.MatchString(text) && (modelVersion.MatchString(text) || event.Mentioned) && publicMetricName(text) {
		return text
	}
	return ""
}

// Only display an entire known token rate table. Request-specific multipliers,
// plugins and other expressions stay on the model detail page. Never execute
// a pricing expression or fall back to inactive ratio fields for a quote.
const priceTierPattern = `tier\s*\(\s*"[^"\\\r\n]*"\s*,\s*([^()]+)\)`

var (
	singleTokenTier  = regexp.MustCompile(`^` + priceTierPattern + `$`)
	lengthTokenTiers = regexp.MustCompile(`^len\s*<=\s*([1-9][0-9]{0,8})\s*\?\s*` + priceTierPattern + `\s*:\s*` + priceTierPattern + `$`)
	tokenRate        = regexp.MustCompile(`^\s*(p|c|cr|cc|cc1h|cc12h)\s*\*\s*([0-9]{1,9}(?:\.[0-9]{1,12})?)\s*$`)
)

func tokenPriceTiers(expression string) []tableSection {
	expression = strings.TrimSpace(strings.TrimPrefix(expression, "v1:"))
	var sections []tableSection
	var bodies []string
	if parts := lengthTokenTiers.FindStringSubmatch(expression); parts != nil {
		for _, key := range []string{i18n.MsgQQBotPriceShortContext, i18n.MsgQQBotPriceLongContext} {
			title := botText(key, map[string]any{"Limit": parts[1]})
			sections = append(sections, tableSection{title: title, accent: cardGreen})
		}
		sections[1].accent = cardBlue
		bodies = parts[2:]
	} else if parts := singleTokenTier.FindStringSubmatch(expression); parts != nil {
		sections = []tableSection{{title: botText(i18n.MsgQQBotPriceItem), accent: cardGreen}}
		bodies = parts[1:]
	} else {
		return nil
	}
	fields := []struct{ key, label, suffix string }{
		{"p", i18n.MsgQQBotInput, ""}, {"c", i18n.MsgQQBotOutput, ""},
		{"cr", i18n.MsgQQBotCacheRead, ""}, {"cc", i18n.MsgQQBotCacheWrite, ""},
		{"cc1h", i18n.MsgQQBotCacheWrite, " (1h)"}, {"cc12h", i18n.MsgQQBotCacheWrite, " (12h)"},
	}
	for i, body := range bodies {
		rates := make(map[string]string)
		for term := range strings.SplitSeq(body, "+") {
			part := tokenRate.FindStringSubmatch(term)
			if part == nil || rates[part[1]] != "" {
				return nil
			}
			rates[part[1]] = part[2]
		}
		if rates["p"] == "" || rates["c"] == "" {
			return nil
		}
		sections[i].unit = botText(i18n.MsgQQBotTokenUnit)
		for _, field := range fields {
			if value := rates[field.key]; value != "" {
				sections[i].rows = append(sections[i].rows, tableRow{name: botText(field.label) + field.suffix, value: value})
			}
		}
	}
	if len(sections) == 2 {
		if len(sections[0].rows) != len(sections[1].rows) {
			return nil
		}
		for i, row := range sections[0].rows {
			if row.name != sections[1].rows[i].name {
				return nil
			}
		}
	}
	return sections
}
