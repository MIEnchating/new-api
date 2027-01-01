package qqbot

import (
	"context"
	_ "embed"
	"encoding/base64"
	"errors"
	"regexp"
	"strconv"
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

// Static screenshots contain only demonstration values. The group reference
// for unlinking belongs in the reply, never in the shared artwork.
//
//go:embed guides/bind.png
var bindGuidePNG []byte

//go:embed guides/unbind.png
var unbindGuidePNG []byte

func bindingGuide(text string) botMessage {
	return botMessage{
		text: text, filename: "bind.png", image: bindGuidePNG,
		caption: withSiteLink(botText(i18n.MsgQQBotBindingGuideCaption), "profile"),
	}
}

var lotteryBalanceQuestion = regexp.MustCompile(`^/?(?:(?:我(?:的)?|查(?:一下|詢|询)?)?(?:剩[余餘])?抽[奖獎]次[数數]|我?(?:还|還)?(?:有|剩)(?:多少|几|幾)次抽[奖獎](?:[机機][会會])?|我?(?:还|還)?能抽(?:几|幾|多少)次|lottery chances)[？?]?$`)

func accountCommand(text string) (string, string) {
	text = strings.TrimSpace(text)
	if lotteryBalanceQuestion.MatchString(text) {
		return "lottery-status", ""
	}
	if text == "绑定教程" || text == "綁定教學" {
		return "bind", ""
	}
	for word := range strings.FieldsSeq(text) {
		argument := strings.TrimSpace(text[len(word):])
		switch strings.ToLower(strings.TrimPrefix(word, "/")) {
		case "绑定", "綁定", "bind":
			return "bind", argument
		case "解绑", "解綁", "解除绑定", "解除綁定", "unbind":
			return "unbind", argument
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

const GroupBindingPrefix = "群聊:"

func bindingToken(value string) bool {
	decoded, err := base64.RawURLEncoding.Strict().DecodeString(value)
	return err == nil && len(decoded) == model.AuthFlowTokenBytes && base64.RawURLEncoding.EncodeToString(decoded) == value
}

func (b *Bot) accountReply(ctx context.Context, event groupMessage, command, argument string) botMessage {
	if command == "unbind" {
		text := botText(i18n.MsgQQBotUnbindHelp, map[string]any{"Group": model.QQBotGroupLabel(b.appID, event.GroupID)})
		return botMessage{text: text, filename: "unbind.png", image: unbindGuidePNG, caption: withSiteLink(text, "profile")}
	}
	if command == "bind" {
		token, web := strings.CutPrefix(argument, GroupBindingPrefix)
		if !web {
			return bindingGuide(botText(i18n.MsgQQBotGroupBindingRequired))
		}
		if _, ok := b.groups[event.GroupID]; !ok || !event.Mentioned || !bindingToken(token) {
			return botMessage{text: botText(i18n.MsgQQBotWebLinkInvalid)}
		}
		allowed, err := b.claim(ctx, "group-bind:"+event.GroupID+":"+event.Author.OpenID, 3*time.Second)
		if err != nil || !allowed {
			return botMessage{text: botText(i18n.MsgQQBotAccountUnavailable)}
		}
		code, err := model.ReceiveQQBotGroupLink(token, b.appID, event.GroupID, event.Author.OpenID)
		if err != nil {
			return botMessage{text: botText(i18n.MsgQQBotWebLinkInvalid)}
		}
		return botMessage{text: botText(i18n.MsgQQBotWebLinkReceipt, map[string]any{"Code": code, "Group": model.QQBotGroupLabel(b.appID, event.GroupID)})}
	}
	if command == "usage" {
		return accountReceipt(botText(i18n.MsgQQBotQueriesWebsite))
	}
	drawCount := 1
	if command == "lottery" && argument != "" {
		var err error
		drawCount, err = strconv.Atoi(argument)
		if err != nil || drawCount < 1 || drawCount > model.MaxLotteryDrawCount {
			return accountReceipt(botText(i18n.MsgQQBotLotteryUsage, map[string]any{"Max": model.MaxLotteryDrawCount}))
		}
	} else if argument != "" {
		if !b.commandEnabled("menu") {
			return accountReceipt(botText(i18n.MsgQQBotAccountUnavailable))
		}
		return accountReceipt(botText(i18n.MsgQQBotUnknownCommand))
	}
	openID := event.Author.OpenID
	scope := "group:" + event.GroupID + ":"
	replayID := scope + openID
	unavailable := accountReceipt(botText(i18n.MsgQQBotAccountUnavailable))
	allowed, err := b.claim(ctx, scope+command+":"+openID, 3*time.Second)
	if err != nil {
		return unavailable
	}
	if !allowed {
		return accountReceipt(botText(i18n.MsgQQBotChatCooldown))
	}
	user, err := model.GetQQBotGroupUser(b.appID, event.GroupID, openID)
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && user.Status != common.UserStatusEnabled) {
		if !b.commandEnabled("bind") {
			return unavailable
		}
		return bindingGuide(botText(i18n.MsgQQBotGroupBindingRequired))
	}
	if err != nil {
		return unavailable
	}
	if user.TeamID != 0 && command != "balance" {
		return unavailable
	}
	switch command {
	case "balance":
		return accountReceipt(botText(i18n.MsgQQBotBalance, map[string]any{"Balance": logger.FormatQuota(user.Quota)}))
	case "checkin":
		if !operation_setting.GetCheckinSetting().Enabled {
			return accountReceipt(botText(i18n.MsgQQBotCheckinDisabled))
		}
		common.OptionMapRWMutex.RLock()
		needsCaptcha := common.TurnstileCheckEnabled
		common.OptionMapRWMutex.RUnlock()
		if needsCaptcha && !b.skipCheckinCaptcha {
			done, err := model.HasCheckedInToday(user.Id)
			if err != nil {
				return unavailable
			}
			if done {
				return accountReceipt(botText(i18n.MsgQQBotAlreadyCheckedIn))
			}
			return accountReceipt(withSiteLink(botText(i18n.MsgQQBotCheckinWebsite), "profile"))
		}
		if model.ClaimQQBotAccountAction(b.appID, replayID, event.ID) != nil {
			return unavailable
		}
		checkin, err := service.PerformUserCheckin(user.Id)
		if message, ok := errors.AsType[*common.Message](err); ok && message.Key == "Already checked in today" {
			return accountReceipt(botText(i18n.MsgQQBotAlreadyCheckedIn))
		}
		if err != nil {
			return unavailable
		}
		return accountReceipt(botText(i18n.MsgQQBotCheckedIn, map[string]any{"Award": logger.FormatQuota(checkin.QuotaAwarded)}))
	case "lottery", "lottery-status":
		if !middleware.LotteryFeatureEnabledForUser(user.Id) {
			return accountReceipt(botText(i18n.MsgQQBotLotteryDisabled))
		}
		if command == "lottery-status" {
			status, err := model.GetLotteryStatus(user.Id)
			if err != nil {
				return unavailable
			}
			return accountReceipt(botText(i18n.MsgQQBotLotteryRemaining, map[string]any{"Count": status.AvailableChances}))
		}
		allowed, _, err := middleware.TakeLotteryDrawBudget(ctx, user.Id)
		if err != nil {
			return unavailable
		}
		if !allowed {
			return accountReceipt(botText(i18n.MsgQQBotChatCooldown))
		}
		if model.ClaimQQBotAccountAction(b.appID, replayID, event.ID) != nil {
			return unavailable
		}
		draw, err := model.DrawLotteryBatch(user.Id, drawCount)
		if errors.Is(err, model.ErrNoLotteryChances) {
			if drawCount > 1 {
				status, err := model.GetLotteryStatus(user.Id)
				if err != nil || status.AvailableChances >= drawCount {
					return accountReceipt(botText(i18n.MsgQQBotLotteryNotDrawn))
				}
				if status.AvailableChances > 0 {
					return accountReceipt(botText(i18n.MsgQQBotLotteryInsufficient, map[string]any{
						"Count": status.AvailableChances, "Draws": drawCount,
					}))
				}
			}
			return accountReceipt(withSiteLink(botText(i18n.MsgQQBotLotteryNoChances), "lottery"))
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
			return accountReceipt(botText(i18n.MsgQQBotLotteryBatch, map[string]any{
				"Draws": len(draw.Draws), "Wins": wins, "Award": logger.FormatQuota(total), "Count": draw.Status.AvailableChances,
			}))
		}
		if draw.Draw.Quota == 0 {
			return accountReceipt(botText(i18n.MsgQQBotLotteryNoPrize, map[string]any{"Count": draw.Status.AvailableChances}))
		}
		return accountReceipt(botText(i18n.MsgQQBotLotteryPrize, map[string]any{
			"Award": logger.FormatQuota(draw.Draw.Quota), "Count": draw.Status.AvailableChances,
		}))
	}
	return unavailable
}
