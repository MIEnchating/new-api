package qqbot

import (
	"context"
	"encoding/base64"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

func accountCommand(text string) (string, string) {
	text = strings.TrimSpace(text)
	for word := range strings.FieldsSeq(text) {
		argument := strings.TrimSpace(text[len(word):])
		switch strings.ToLower(strings.TrimPrefix(word, "/")) {
		case "绑定", "綁定", "bind":
			return "bind", argument
		case "确认绑定", "確認綁定", "confirm-bind":
			return "confirm-bind", argument
		case "入群", "join":
			return "admission", argument
		case "余额", "餘額", "我的余额", "我的餘額", "balance":
			return "balance", argument
		case "用量", "今日用量", "usage":
			return "usage", argument
		case "签到", "簽到", "checkin":
			return "checkin", argument
		case "抽奖", "抽獎", "lottery":
			return "lottery", argument
		}
		break
	}
	return "", ""
}

func bindingToken(value string) bool {
	decoded, err := base64.RawURLEncoding.Strict().DecodeString(value)
	return err == nil && len(decoded) == model.AuthFlowTokenBytes && base64.RawURLEncoding.EncodeToString(decoded) == value
}

func (b *Bot) privateBindingReply(ctx context.Context, openID, command, argument string) string {
	if command == "confirm-bind" {
		if !bindingToken(argument) {
			return botText(i18n.MsgQQBotBindingInvalid)
		}
		allowed, err := b.claim(ctx, "private:confirm-bind:"+openID, 3*time.Second)
		if err != nil || !allowed {
			return botText(i18n.MsgQQBotAccountUnavailable)
		}
		code, err := model.ConfirmQQBotGroupBindingReceipt(argument, b.appID, openID, b.groups)
		if err != nil {
			return botText(i18n.MsgQQBotBindingInvalid)
		}
		return withSiteLink(botText(i18n.MsgQQBotBindingCode, map[string]any{"Code": code}), "profile")
	}
	i := strings.IndexFunc(argument, unicode.IsSpace)
	if i < 0 {
		return botText(i18n.MsgQQBotBindScope)
	}
	scope, account := argument[:i], strings.TrimSpace(argument[i:])
	switch scope {
	case "私聊", "private":
		scope = "private"
	case "群聊", "group":
		scope = "group"
	default:
		return botText(i18n.MsgQQBotBindScope)
	}
	selector := "name:" + account
	if name, explicit := strings.CutPrefix(account, "name:"); explicit {
		selector = "name:" + strings.TrimSpace(name)
	} else if id, err := strconv.Atoi(strings.TrimPrefix(account, "id:")); err == nil && id > 0 {
		selector = "id:" + strconv.Itoa(id)
	} else if strings.HasPrefix(account, "id:") {
		return botText(i18n.MsgQQBotBindScope)
	}
	if name, ok := strings.CutPrefix(selector, "name:"); ok &&
		(name == "" || len(name) > 80 || strings.ContainsFunc(name, unicode.IsControl)) {
		return botText(i18n.MsgQQBotBindScope)
	}
	allowed, err := b.claim(ctx, "private:bind:"+openID, 30*time.Second)
	if err != nil {
		return botText(i18n.MsgQQBotAccountUnavailable)
	}
	if !allowed {
		return botText(i18n.MsgQQBotChatCooldown)
	}
	code, err := model.BeginQQBotBinding(b.appID, openID, selector, scope == "group")
	if err != nil {
		return botText(i18n.MsgQQBotAccountUnavailable)
	}
	if scope == "group" {
		return botText(i18n.MsgQQBotBindGroupStep, map[string]any{"Code": code})
	}
	return withSiteLink(botText(i18n.MsgQQBotBindingCode, map[string]any{"Code": code}), "profile")
}

func (b *Bot) accountReply(ctx context.Context, event groupMessage, command, argument string) string {
	if command == "bind" {
		if !bindingToken(argument) {
			return botText(i18n.MsgQQBotGroupBindingRequired)
		}
		allowed, err := b.claim(ctx, "group-bind:"+event.GroupID+":"+event.Author.OpenID, 3*time.Second)
		if err != nil || !allowed {
			return botText(i18n.MsgQQBotAccountUnavailable)
		}
		code, err := model.QQBotGroupBindingReceipt(argument, b.appID, event.GroupID, event.Author.OpenID)
		if err != nil {
			return botText(i18n.MsgQQBotBindingInvalid)
		}
		return botText(i18n.MsgQQBotBindGroupReceipt, map[string]any{"Code": code})
	}
	if command == "usage" {
		return botText(i18n.MsgQQBotQueriesWebsite)
	}
	drawCount := 1
	if command == "lottery" && argument != "" {
		var err error
		drawCount, err = strconv.Atoi(argument)
		if err != nil || drawCount < 1 || drawCount > model.MaxLotteryDrawCount {
			return botText(i18n.MsgQQBotLotteryUsage, map[string]any{"Max": model.MaxLotteryDrawCount})
		}
	} else if command != "admission" && argument != "" {
		if !b.commandEnabled(event.Private, "menu") {
			return botText(i18n.MsgQQBotAccountUnavailable)
		}
		return botText(i18n.MsgQQBotUnknownCommand)
	}
	openID := event.Author.OpenID
	scope := "group:" + event.GroupID + ":"
	replayID := scope + openID
	if event.Private {
		openID = event.Author.UserOpenID
		scope = "private:"
		replayID = openID
	}
	unavailable := botText(i18n.MsgQQBotAccountUnavailable)
	allowed, err := b.claim(ctx, scope+command+":"+openID, 3*time.Second)
	if err != nil {
		return unavailable
	}
	if !allowed {
		return botText(i18n.MsgQQBotChatCooldown)
	}
	if command == "admission" {
		if len(b.admissionGroups) == 0 {
			return botText(i18n.MsgQQBotAdmissionUnavailable)
		}
		return botText(i18n.MsgQQBotAdmissionHelp)
	}
	var user *model.User
	if event.Private {
		user, err = model.GetQQBotUser(b.appID, openID)
	} else {
		user, err = model.GetQQBotGroupUser(b.appID, event.GroupID, openID)
	}
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && user.Status != common.UserStatusEnabled) {
		if !b.commandEnabled(event.Private, "bind") {
			return unavailable
		}
		return botText(i18n.MsgQQBotGroupBindingRequired)
	}
	if err != nil {
		return unavailable
	}
	if user.TeamID != 0 && command != "balance" {
		return unavailable
	}
	switch command {
	case "balance":
		return botText(i18n.MsgQQBotBalance, map[string]any{"Balance": logger.FormatQuota(user.Quota)})
	case "checkin":
		if !operation_setting.GetCheckinSetting().Enabled {
			return botText(i18n.MsgQQBotCheckinDisabled)
		}
		if common.TurnstileCheckEnabled {
			return withSiteLink(botText(i18n.MsgQQBotCheckinWebsite), "profile")
		}
		if model.ClaimQQBotAccountAction(b.appID, replayID, event.ID) != nil {
			return unavailable
		}
		checkin, err := service.PerformUserCheckin(user.Id)
		if message, ok := errors.AsType[*common.Message](err); ok && message.Key == "Already checked in today" {
			return botText(i18n.MsgQQBotAlreadyCheckedIn)
		}
		if err != nil {
			return unavailable
		}
		return botText(i18n.MsgQQBotCheckedIn, map[string]any{"Award": logger.FormatQuota(checkin.QuotaAwarded)})
	case "lottery":
		if !middleware.LotteryFeatureEnabledForUser(user.Id) {
			return botText(i18n.MsgQQBotLotteryDisabled)
		}
		allowed, _, err := middleware.TakeLotteryDrawBudget(ctx, user.Id)
		if err != nil {
			return unavailable
		}
		if !allowed {
			return botText(i18n.MsgQQBotChatCooldown)
		}
		if model.ClaimQQBotAccountAction(b.appID, replayID, event.ID) != nil {
			return unavailable
		}
		draw, err := model.DrawLotteryBatch(user.Id, drawCount)
		if errors.Is(err, model.ErrNoLotteryChances) {
			return botText(i18n.MsgQQBotLotteryNoChances)
		}
		if err != nil {
			return unavailable
		}
		if drawCount > 1 {
			total := 0
			wins := 0
			for _, result := range draw.Draws {
				total += result.Quota
				if result.Quota > 0 {
					wins++
				}
			}
			return botText(i18n.MsgQQBotLotteryBatch, map[string]any{
				"Draws": len(draw.Draws), "Wins": wins, "Award": logger.FormatQuota(total), "Count": draw.Status.AvailableChances,
			})
		}
		if draw.Draw.Quota == 0 {
			return botText(i18n.MsgQQBotLotteryNoPrize, map[string]any{"Count": draw.Status.AvailableChances})
		}
		return botText(i18n.MsgQQBotLotteryPrize, map[string]any{
			"Award": logger.FormatQuota(draw.Draw.Quota), "Count": draw.Status.AvailableChances,
		})
	}
	return unavailable
}
