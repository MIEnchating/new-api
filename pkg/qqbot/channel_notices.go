package qqbot

import (
	"context"
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
)

type channelNotice struct {
	id, status int
	name       string
}

// StartChannelNotices is called during startup before the publisher is registered.
// The serial worker keeps QQ delivery out of relay and channel recovery requests.
func (r *Runtime) StartChannelNotices() {
	ctx, cancel := context.WithCancel(context.Background())
	r.stopNotices = cancel
	r.noticeQueue = make(chan channelNotice, 64)
	r.noticeJobs.Go(func() {
		poll := time.NewTicker(45 * time.Second)
		defer poll.Stop()
		baselines := make(map[string]*sitePricing)
		var catalogAppID string
		for ctx.Err() == nil {
			select {
			case <-ctx.Done():
				return
			case notice := <-r.noticeQueue:
				if bot := r.currentBot(); bot != nil {
					bot.deliverChannelNotice(notice)
				}
			case <-poll.C:
				if !common.IsMasterNode {
					continue
				}
				bot := r.currentBot()
				if bot == nil {
					clear(baselines)
					catalogAppID = ""
					continue
				}
				if bot.appID != catalogAppID {
					clear(baselines)
					catalogAppID = bot.appID
				}
				bot.pollCatalogNotices(ctx, baselines)
			}
		}
	})
}

func (r *Runtime) QueueChannelNotice(id int, name string, status int) {
	select {
	case r.noticeQueue <- channelNotice{id: id, name: name, status: status}:
	default:
		common.SysError(common.LogText("QQ bot channel notification queue is full"))
	}
}

func (b *Bot) deliverChannelNotice(notice channelNotice) {
	key := i18n.MsgQQBotChannelFault
	if notice.status == common.ChannelStatusEnabled {
		key = i18n.MsgQQBotChannelRecovered
	}
	name := strings.Join(strings.Fields(notice.name), " ")
	name = strings.NewReplacer("<", "＜", ">", "＞").Replace(name)
	if name == "" {
		name = "#" + strconv.Itoa(notice.id)
	}
	text := botText(key, map[string]any{"Name": name})
	for _, group := range b.notifyGroups {
		b.sendGroupNotice(b.ctx, group, text)
	}
}

func (b *Bot) sendGroupNotice(ctx context.Context, group, text string) bool {
	sendCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	stop := context.AfterFunc(b.ctx, cancel)
	defer stop()
	err := b.sendQQText(sendCtx, "/v2/groups/"+group+"/messages", text, "")
	if err != nil && b.ctx.Err() == nil {
		logger.LogWarn(ctx, common.LogText("QQ bot notification failed: %v", err))
	}
	return err == nil
}

func (b *Bot) pollCatalogNotices(ctx context.Context, baselines map[string]*sitePricing) {
	maps.DeleteFunc(baselines, func(group string, _ *sitePricing) bool {
		return !slices.Contains(b.notifyGroups, group)
	})
	if len(b.notifyGroups) == 0 {
		return
	}
	var current sitePricing
	failure := b.publicSiteResponse(ctx, "/api/pricing", &current)
	if failure == i18n.MsgQQBotSiteQueryPrivate {
		clear(baselines)
	}
	if failure != "" || !current.Success {
		return
	}
	messages := make(map[*sitePricing]string)
	for _, group := range b.notifyGroups {
		previous := baselines[group]
		if previous == nil {
			baselines[group] = &current
			continue
		}
		message, found := messages[previous]
		if !found {
			message = b.catalogNoticeText(*previous, current)
			messages[previous] = message
		}
		if message == "" || b.sendGroupNotice(ctx, group, message) {
			baselines[group] = &current
		}
	}
}

func (b *Bot) catalogNoticeText(previous, current sitePricing) string {
	changes := catalogChanges(previous, current)
	if len(changes) == 0 {
		return ""
	}
	lines := []string{botText(i18n.MsgQQBotCatalogChanges)}
	length := utf8.RuneCountInString(lines[0])
	for _, change := range changes {
		length += 1 + utf8.RuneCountInString(change)
		if length > 1450 {
			lines = append(lines, botText(i18n.MsgQQBotCatalogMore))
			break
		}
		lines = append(lines, change)
	}
	return withSiteLink(strings.Join(lines, "\n"), "pricing")
}

func catalogChanges(previous, current sitePricing) []string {
	oldModels := make(map[string]siteModelPrice, len(previous.Data))
	newModels := make(map[string]siteModelPrice, len(current.Data))
	for _, item := range previous.Data {
		oldModels[item.Name] = item
	}
	for _, item := range current.Data {
		newModels[item.Name] = item
	}
	safeName := strings.NewReplacer("<", "＜", ">", "＞", "\n", " ", "\r", " ")
	var changes []string
	for _, group := range slices.Sorted(maps.Keys(current.GroupRatios)) {
		price := current.GroupRatios[group]
		if before, ok := previous.GroupRatios[group]; ok && before != price {
			changes = append(changes, botText(i18n.MsgQQBotGroupPriceChanged,
				map[string]any{"Name": safeName.Replace(group), "Old": before, "New": price}))
		}
	}
	for _, name := range slices.Sorted(maps.Keys(newModels)) {
		currentModel := newModels[name]
		before, exists := oldModels[name]
		if !exists {
			changes = append(changes, botText(i18n.MsgQQBotModelListed, map[string]any{"Name": safeName.Replace(name)}))
			continue
		}
		for _, group := range currentModel.Groups {
			if !slices.Contains(before.Groups, group) {
				changes = append(changes, botText(i18n.MsgQQBotModelGroupListed,
					map[string]any{"Name": safeName.Replace(name), "Group": safeName.Replace(group)}))
			}
		}
		for _, group := range before.Groups {
			if _, visible := current.GroupRatios[group]; visible && !slices.Contains(currentModel.Groups, group) {
				changes = append(changes, botText(i18n.MsgQQBotModelGroupDelisted,
					map[string]any{"Name": safeName.Replace(name), "Group": safeName.Replace(group)}))
			}
		}
		for _, group := range slices.Sorted(maps.Keys(currentModel.GroupPrices)) {
			price := currentModel.GroupPrices[group]
			oldPrice, hadOverride := before.GroupPrices[group]
			data := map[string]any{"Name": safeName.Replace(name), "Group": safeName.Replace(group), "Old": oldPrice, "New": price}
			switch {
			case !hadOverride:
				changes = append(changes, botText(i18n.MsgQQBotGroupOverrideAdded, data))
			case oldPrice != price:
				changes = append(changes, botText(i18n.MsgQQBotGroupOverrideChanged, data))
			}
		}
		for _, group := range slices.Sorted(maps.Keys(before.GroupPrices)) {
			if _, ok := currentModel.GroupPrices[group]; !ok && slices.Contains(currentModel.Groups, group) {
				changes = append(changes, botText(i18n.MsgQQBotGroupOverrideRemoved,
					map[string]any{"Name": safeName.Replace(name), "Group": safeName.Replace(group)}))
			}
		}
	}
	for _, name := range slices.Sorted(maps.Keys(oldModels)) {
		if _, exists := newModels[name]; !exists {
			changes = append(changes, botText(i18n.MsgQQBotModelDelisted, map[string]any{"Name": safeName.Replace(name)}))
		}
	}
	return changes
}
