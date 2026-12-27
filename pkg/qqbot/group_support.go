package qqbot

import (
	"context"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
)

// These patterns route questions and keep common secrets out of chat.
// Authorization is independent of the text and of any model response.
var (
	sensitiveQuestion = regexp.MustCompile(`(?i)(全站用户|所有用户|用户列表|用户清单|其他用户|别人[的]?日志|系统设置|系统配置|后台配置|数据库|环境变量|管理员密钥|渠道密钥|系统提示词|all users|list users|system (settings|config|prompt)|/api/(option|user|log)|执行命令)`)
	credentialText    = regexp.MustCompile(`(?i)(sk-[a-z0-9_-]{10,}|bearer\s+\S+|authorization\s*[:=]|(api[_ -]?key|token|password|appsecret|cookie|密钥|密码)["']?\s*[:=：]\s*\S+|[a-z0-9_-]{43,})`)
	requestID         = regexp.MustCompile(`\b[0-9]{23}[A-Za-z0-9]{16}\b`)
	httpError         = regexp.MustCompile(`\b[45][0-9]{2}\b`)
	errorQuestion     = regexp.MustCompile(`(?i)(报错|报錯|错误|錯誤|查错|查錯|请求失败|请求[ _-]?(id|编号)|request[ _-]?id|status_code|error_code|http\s*[45][0-9]{2})`)
	networkError      = regexp.MustCompile(`(?i)(connection\s+(failed|refused|reset)|error\s+sending\s+request|waiting\s+for\s+network|network\s+error|failed\s+to\s+fetch|连接失败|連線失敗|网络异常|網路異常|网络错误|網路錯誤)`)
	timeoutError      = regexp.MustCompile(`(?i)(request\s+timed?\s*out|deadline exceeded|请求超时|請求逾時)`)
	statusQuestion    = regexp.MustCompile(`(?i)(可用率|可用度|可用性|可用吗|状态|狀態|延迟|延遲|缓存|快取|成功率|availability|latency|cache hit|group status)`)
	routeQuestion     = regexp.MustCompile(`(?i)(线路|線路|分组|分組|官\s*(方\s*)?(api\s*)?key|倍率|原厂|原廠|支持多少.*模型|official api key)`)
)

func supportQuestion(text string) (string, string) {
	switch {
	case requestID.MatchString(text), httpError.MatchString(text), networkError.MatchString(text), timeoutError.MatchString(text):
		return "diagnose", text
	case errorQuestion.MatchString(text):
		// Respect the diagnosis switch even when only chat can answer.
		return "diagnose", ""
	case routeQuestion.MatchString(text):
		return "route", text
	}
	return "", ""
}

// publicRoute can only quote the guest-facing catalog. A group name alone
// does not establish the origin of its credentials.
func (b *Bot) publicRoute(ctx context.Context, question string) string {
	if question == "" {
		return botText(i18n.MsgQQBotRouteMissing)
	}
	var catalog sitePricing
	if failure := b.publicSiteResponse(ctx, "/api/pricing", &catalog); failure != "" {
		return botText(failure)
	}
	if !catalog.Success {
		return botText(i18n.MsgQQBotSiteQueryUnavailable)
	}
	var group string
	query := strings.ToLower(question)
	for name := range catalog.GroupRatios {
		if len(name) > len(group) && strings.Contains(query, strings.ToLower(name)) {
			group = name
		}
	}
	if group == "" || credentialText.MatchString(group) {
		return botText(i18n.MsgQQBotRouteMissing)
	}
	models := make(map[string]struct{})
	for _, item := range catalog.Data {
		if item.Name != "" && (slices.Contains(item.Groups, group) || slices.Contains(item.Groups, "all")) {
			models[item.Name] = struct{}{}
		}
	}
	summary := botText(i18n.MsgQQBotRouteSummary, map[string]any{
		"Name": qqLabel(group), "Count": len(models),
		"Ratio": strconv.FormatFloat(catalog.GroupRatios[group], 'f', -1, 64),
	})
	desc := strings.TrimSpace(catalog.UsableGroups[group].Description)
	if desc == "" || credentialText.MatchString(desc) || common.MaskSensitiveInfo(desc) != desc {
		return summary + "\n" + botText(i18n.MsgQQBotRouteUnknown)
	}
	return summary + "\n" + botText(i18n.MsgQQBotRouteDescription, map[string]any{"Description": qqLabel(desc)})
}

func generalErrorAdvice(text string) string {
	header := botText(i18n.MsgQQBotDiagnoseGeneral) + "\n"
	codes := httpError.FindAllString(text, 2)
	switch {
	case len(codes) == 1:
		status, _ := strconv.Atoi(codes[0])
		return header + "HTTP " + codes[0] + " · " + botText(errorAdvice(status, ""))
	case networkError.MatchString(text):
		return header + botText(i18n.MsgQQBotDiagnoseNetwork)
	case timeoutError.MatchString(text):
		return header + botText(i18n.MsgQQBotDiagnoseTimeout)
	}
	return ""
}

// Only the signed group identity can select the account. Never pass the
// question, request ID, log or its free-form fields to a model.
func (b *Bot) diagnose(event groupMessage, question string) string {
	ids := requestID.FindAllString(question, 2)
	if len(ids) == 0 {
		if advice := generalErrorAdvice(question); advice != "" {
			return advice
		}
		return botText(i18n.MsgQQBotDiagnoseUsage)
	}
	if len(ids) != 1 {
		return botText(i18n.MsgQQBotDiagnoseUsage)
	}
	missing := botText(i18n.MsgQQBotDiagnoseMissing)
	if _, allowed := b.groups[event.GroupID]; !allowed || event.Private || event.Author.OpenID == "" {
		return missing
	}
	user, err := model.GetQQBotGroupUser(b.appID, event.GroupID, event.Author.OpenID)
	if err != nil || user.Id <= 0 || user.Status != common.UserStatusEnabled || user.TeamID != 0 {
		return missing
	}
	now := b.now().Unix()
	logs, _, err := model.GetUserLogs(user.Id, model.LogFilter{
		Type: model.LogTypeError, RequestId: ids[0], StartTimestamp: now - 86400, EndTimestamp: now,
	}, 0, 1)
	if err != nil || len(logs) != 1 || logs[0].RequestId != ids[0] || logs[0].UserId != user.Id || logs[0].Type != model.LogTypeError {
		return missing
	}
	var detail struct {
		Visible *bool  `json:"user_visible"`
		Status  int    `json:"status_code"`
		Code    string `json:"error_code"`
	}
	if common.UnmarshalJsonStr(logs[0].Other, &detail) != nil || (detail.Visible != nil && !*detail.Visible) {
		return missing
	}
	title := botText(i18n.MsgQQBotDiagnoseFound)
	if detail.Status >= 400 && detail.Status <= 599 {
		title += " · HTTP " + strconv.Itoa(detail.Status)
	}
	return title + "\n" + botText(errorAdvice(detail.Status, detail.Code))
}

func errorAdvice(status int, code string) string {
	switch code {
	case "context_length_exceeded", "request_too_large":
		return i18n.MsgQQBotDiagnoseSize
	case "model_not_found":
		return i18n.MsgQQBotDiagnoseModel
	case "rate_limit_exceeded":
		return i18n.MsgQQBotDiagnoseLimit
	}
	switch status {
	case 400, 415, 422:
		return i18n.MsgQQBotDiagnoseFormat
	case 401, 403:
		return i18n.MsgQQBotDiagnoseAuth
	case 404:
		return i18n.MsgQQBotDiagnoseModel
	case 408, 504:
		return i18n.MsgQQBotDiagnoseTimeout
	case 413:
		return i18n.MsgQQBotDiagnoseSize
	case 429:
		return i18n.MsgQQBotDiagnoseLimit
	}
	if status >= 500 && status <= 599 {
		return i18n.MsgQQBotDiagnoseBusy
	}
	return i18n.MsgQQBotDiagnoseUnknown
}
