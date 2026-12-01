package qqbot

import (
	"context"
	"errors"
	"strings"
	"time"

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
		case "余额", "餘額", "我的余额", "我的餘額", "balance":
			return "balance", argument
		case "用量", "usage":
			return "usage", argument
		case "今日用量":
			return "today", argument
		case "签到", "簽到", "checkin":
			return "checkin", argument
		case "抽奖", "抽獎", "lottery":
			return "lottery", argument
		}
		break
	}
	return "", ""
}

func (b *Bot) privateBindingReply(ctx context.Context, openID string) string {
	allowed, err := b.claim(ctx, "private:bind:"+openID, 30*time.Second)
	if err != nil {
		return botText(i18n.MsgQQBotAccountUnavailable)
	}
	if !allowed {
		return botText(i18n.MsgQQBotChatCooldown)
	}
	code, err := model.CreateQQBotBindingCode(b.appID, openID)
	if err != nil {
		return botText(i18n.MsgQQBotAccountUnavailable)
	}
	return botText(i18n.MsgQQBotBindingCode, map[string]any{"Code": code})
}

func (b *Bot) groupAccountReply(ctx context.Context, event groupMessage, command, argument string) string {
	switch command {
	case "bind":
		return botText(i18n.MsgQQBotGroupBindingRequired)
	case "balance", "usage", "today":
		return botText(i18n.MsgQQBotQueriesWebsite)
	}
	if argument != "" {
		return botText(i18n.MsgQQBotUnknownCommand)
	}
	openID := event.Author.OpenID
	scope := "group:" + event.GroupID + ":"
	replayID := scope + openID
	unavailable := botText(i18n.MsgQQBotAccountUnavailable)
	allowed, err := b.claim(ctx, scope+command+":"+openID, 3*time.Second)
	if err != nil {
		return unavailable
	}
	if !allowed {
		return botText(i18n.MsgQQBotChatCooldown)
	}
	user, err := model.GetQQBotGroupUser(b.appID, event.GroupID, openID)
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && user.Status != common.UserStatusEnabled) {
		return botText(i18n.MsgQQBotGroupBindingRequired)
	}
	if err != nil {
		return unavailable
	}
	switch command {
	case "checkin":
		if !operation_setting.GetCheckinSetting().Enabled {
			return botText(i18n.MsgQQBotCheckinDisabled)
		}
		if common.TurnstileCheckEnabled {
			return b.withSiteLink(botText(i18n.MsgQQBotCheckinWebsite), "profile")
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
		draw, err := model.DrawLottery(user.Id)
		if errors.Is(err, model.ErrNoLotteryChances) {
			return botText(i18n.MsgQQBotLotteryNoChances)
		}
		if err != nil {
			return unavailable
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
