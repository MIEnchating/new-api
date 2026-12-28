package qqbot

import (
	"context"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
)

type chatTool struct {
	name, command, argument, description string
}

// No handler accepts a URL, query, account ID, QQ identity or arbitrary command.
var chatTools = []chatTool{
	{"lookup_error", "diagnose", "", "重新核对提问者在本群最近主动提供的本站请求 ID。没有提供时请提示发送「查错 请求ID」。"},
	{"group_status", "status", "group", "查询一个公开分组本小时的可用率、平均延迟和缓存命中率。"},
	{"all_groups_status", "status", "", "查询全部公开分组本小时的可用率、平均延迟和缓存命中率。"},
	{"model_groups_status", "status", "model", "按用户给出的模型名或版本简称比较各公开分组近 30 分钟可用率、本小时平均延迟和缓存命中率。询问某个模型在哪个分组最稳定时用此工具。"},
}

var metricName = regexp.MustCompile(`^[\p{L}\p{N}._/+:()（）@ -]{1,128}$`)

func publicMetricName(name string) bool {
	return metricName.MatchString(name) && strings.TrimSpace(name) == name && safeChatText(name) && !requestVolume.MatchString(name)
}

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
func (b *Bot) executeChatTool(ctx context.Context, event groupMessage, call chatToolCall) (botMessage, error) {
	if !b.canChat(event) {
		return botMessage{}, errUnsupportedQuestion
	}
	idx := slices.IndexFunc(chatTools, func(t chatTool) bool { return t.name == call.name })
	if idx < 0 || len(call.args) > 1024 {
		return botMessage{}, errUnsupportedQuestion
	}
	tool := chatTools[idx]
	if !b.commandEnabled(false, tool.command) {
		return botMessage{}, errUnsupportedQuestion
	}
	var args map[string]string
	if common.UnmarshalJsonStr(call.args, &args) != nil || args == nil {
		return botMessage{}, errUnsupportedQuestion
	}
	value := args[tool.argument]
	if tool.argument == "" {
		if len(args) != 0 {
			return botMessage{}, errUnsupportedQuestion
		}
	} else if len(args) != 1 || !publicMetricName(value) {
		return botMessage{}, errUnsupportedQuestion
	}
	switch call.name {
	case "lookup_error":
		id := b.conversation(event).request
		if id == "" {
			return groupAnswer(botText(i18n.MsgQQBotDiagnoseUsage)), nil
		}
		return groupAnswer(b.diagnose(event, id)), nil
	case "group_status", "all_groups_status":
		return b.groupHealth(ctx, value), nil
	case "model_groups_status":
		var catalog sitePricing
		if failure := b.publicSiteResponse(ctx, "/api/pricing", &catalog); failure != "" {
			return groupAnswer(botText(failure)), nil
		}
		if !catalog.Success {
			return groupAnswer(botText(i18n.MsgQQBotSiteQueryUnavailable)), nil
		}
		return b.modelStatus(ctx, catalog, catalog.statusModels(value), 1), nil
	default:
		return botMessage{}, errUnsupportedQuestion
	}
}

func (b *Bot) groupHealth(ctx context.Context, group string) botMessage {
	var catalog struct {
		Success bool
		Groups  map[string]common.RawMessage `json:"group_ratio"`
	}
	if failure := b.publicSiteResponse(ctx, "/api/pricing", &catalog); failure != "" {
		return groupAnswer(botText(failure))
	}
	if !catalog.Success {
		return groupAnswer(botText(i18n.MsgQQBotSiteQueryUnavailable))
	}
	var groups []string
	for name := range catalog.Groups {
		if name == "all" || !publicMetricName(name) || (group != "" && name != group) {
			continue
		}
		groups = append(groups, name)
	}
	if len(groups) == 0 {
		return groupAnswer(botText(i18n.MsgQQBotNoChannelSamples))
	}
	var status struct{ Success bool }
	if failure := b.publicSiteResponse(ctx, botStatusPath, &status); failure != "" {
		return groupAnswer(botText(failure))
	}
	if !status.Success {
		return groupAnswer(botText(i18n.MsgQQBotSiteQueryUnavailable))
	}
	slices.Sort(groups)
	stats, err := b.queryHealth(ctx, groups, "")
	if err != nil {
		return groupAnswer(botText(i18n.MsgQQBotSiteQueryUnavailable))
	}
	header := botText(i18n.MsgQQBotHealthHeading)
	if group != "" {
		header += " · " + group
	}
	lines := []string{header}
	for _, name := range groups {
		row, ok := stats[name]
		if !ok {
			lines = append(lines, name+" · "+botText(i18n.MsgQQBotNoChannelSamples))
			continue
		}
		cache := formatCacheRate(row.CacheHitRate)
		lines = append(lines, botText(i18n.MsgQQBotHealthLine, map[string]any{
			"Name": name, "Rate": strconv.FormatFloat(row.Availability, 'f', 1, 64), "Latency": row.LatencyMs, "Cache": cache,
		}))
	}
	msg := groupAnswer(strings.Join(lines, "\n"))
	msg.subject.group = group
	return msg
}
