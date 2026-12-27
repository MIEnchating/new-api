package qqbot

import (
	"context"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
)

type chatTool struct {
	name, command, argument, description string
}

// No handler accepts a URL, query, account ID, QQ identity or arbitrary command.
var chatTools = []chatTool{
	{"lookup_error", "diagnose", "", "重新核对提问者在本群最近主动提供的本站请求 ID。没有提供时请提示发送「查错 请求ID」。"},
	{"group_status", "status", "group", "查询一个公开分组本小时的可用率、平均延迟和缓存命中率。"},
	{"all_groups_status", "status", "", "查询全部公开分组本小时的可用率、平均延迟和缓存命中率。"},
	{"model_groups_status", "status", "model", "按完整模型名查询该模型在各公开分组本小时的可用率、平均延迟和缓存命中率。"},
}

var metricName = regexp.MustCompile(`^[\p{L}\p{N}._/+:()（）@ -]{1,128}$`)

func (b *Bot) toolDefinitions() []map[string]any {
	var tools []map[string]any
	for _, tool := range chatTools {
		if !b.commandEnabled(false, tool.command) {
			continue
		}
		properties := map[string]any{}
		required := []string{}
		if tool.argument != "" {
			properties[tool.argument] = map[string]string{"type": "string"}
			required = append(required, tool.argument)
		}
		schema := map[string]any{"type": "object", "properties": properties, "required": required, "additionalProperties": false}
		def := map[string]any{"name": tool.name, "description": tool.description}
		switch b.chatProtocol {
		case ChatProtocolMessages:
			def["input_schema"] = schema
		case ChatProtocolResponses:
			def["type"] = "function"
			def["parameters"] = schema
		default:
			def["parameters"] = schema
			def = map[string]any{"type": "function", "function": def}
		}
		tools = append(tools, def)
	}
	return tools
}

type chatToolCall struct {
	name string
	args string
}

// A model response is untrusted. Validate again at execution, then return a
// locally formatted result directly to QQ. Never dispatch model text as a command.
func (b *Bot) executeChatTool(ctx context.Context, event groupMessage, call chatToolCall) (string, error) {
	if !b.canChat(event) {
		return "", errUnsupportedQuestion
	}
	idx := slices.IndexFunc(chatTools, func(t chatTool) bool { return t.name == call.name })
	if idx < 0 || len(call.args) > 1024 {
		return "", errUnsupportedQuestion
	}
	tool := chatTools[idx]
	if !b.commandEnabled(false, tool.command) {
		return "", errUnsupportedQuestion
	}
	var args map[string]string
	if common.UnmarshalJsonStr(call.args, &args) != nil || args == nil {
		return "", errUnsupportedQuestion
	}
	value := args[tool.argument]
	if tool.argument == "" {
		if len(args) != 0 {
			return "", errUnsupportedQuestion
		}
	} else if len(args) != 1 || !metricName.MatchString(value) || strings.TrimSpace(value) != value || !safeChatText(value) {
		return "", errUnsupportedQuestion
	}
	switch call.name {
	case "lookup_error":
		id := b.conversation(event).request
		if id == "" {
			return botText(i18n.MsgQQBotDiagnoseUsage), nil
		}
		return b.diagnose(event, id), nil
	case "group_status":
		return b.groupHealth(ctx, value, ""), nil
	case "all_groups_status":
		return b.groupHealth(ctx, "", ""), nil
	case "model_groups_status":
		return b.groupHealth(ctx, "", value), nil
	default:
		return "", errUnsupportedQuestion
	}
}

func (b *Bot) groupHealth(ctx context.Context, group, modelName string) string {
	if modelName != "" && (!metricName.MatchString(modelName) || !safeChatText(modelName)) {
		return botText(i18n.MsgQQBotNoChannelSamples)
	}
	// Require both guest-visible pages. Project only exact public model and
	// group identifiers, never descriptions, prices or internal channel names.
	var catalog struct {
		Success bool
		Groups  map[string]common.RawMessage `json:"group_ratio"`
		Data    []struct {
			Name   string   `json:"model_name"`
			Groups []string `json:"enable_groups"`
		} `json:"data"`
	}
	if failure := b.publicSiteResponse(ctx, "/api/pricing", &catalog); failure != "" {
		return botText(failure)
	}
	if !catalog.Success {
		return botText(i18n.MsgQQBotSiteQueryUnavailable)
	}
	var modelGroups []string
	if modelName != "" {
		for _, item := range catalog.Data {
			if item.Name == modelName {
				modelGroups = append(modelGroups, item.Groups...)
			}
		}
	}
	var groups []string
	for name := range catalog.Groups {
		if name == "all" || !metricName.MatchString(name) || !safeChatText(name) || (group != "" && name != group) {
			continue
		}
		if modelName != "" && !slices.Contains(modelGroups, "all") && !slices.Contains(modelGroups, name) {
			continue
		}
		groups = append(groups, name)
	}
	if len(groups) == 0 {
		return botText(i18n.MsgQQBotNoChannelSamples)
	}
	var status struct{ Success bool }
	if failure := b.publicSiteResponse(ctx, "/api/uptime/status?source=requests", &status); failure != "" {
		return botText(failure)
	}
	if !status.Success {
		return botText(i18n.MsgQQBotSiteQueryUnavailable)
	}
	slices.Sort(groups)
	stats, err := perfmetrics.QueryGroupHealth(ctx, groups, modelName)
	if err != nil {
		return botText(i18n.MsgQQBotSiteQueryUnavailable)
	}
	header := botText(i18n.MsgQQBotHealthHeading)
	if modelName != "" {
		header += " · " + modelName
	} else if group != "" {
		header += " · " + group
	}
	lines := []string{header}
	for _, name := range groups {
		row, ok := stats[name]
		if !ok {
			lines = append(lines, name+" · "+botText(i18n.MsgQQBotNoChannelSamples))
			continue
		}
		cache := "—"
		if row.CacheHitRate != nil {
			cache = strconv.FormatFloat(*row.CacheHitRate, 'f', 1, 64) + "%"
		}
		lines = append(lines, botText(i18n.MsgQQBotHealthLine, map[string]any{
			"Name": name, "Rate": strconv.FormatFloat(row.Availability, 'f', 1, 64), "Latency": row.LatencyMs, "Cache": cache,
		}))
	}
	return strings.Join(lines, "\n")
}
