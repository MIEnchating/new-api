package qqbot

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
)

func postJSON(ctx context.Context, client *http.Client, endpoint string, headers map[string]string, payload, result any) (int, error) {
	data, err := common.Marshal(payload)
	if err != nil {
		return 0, errors.New("could not encode request")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(data))
	if err != nil {
		return 0, errors.New("could not create request")
	}
	req.Header.Set("Content-Type", "application/json")
	for name, value := range headers {
		if value != "" {
			req.Header.Set(name, value)
		}
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, errors.New("could not reach the server")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return resp.StatusCode, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return resp.StatusCode, decodeJSONResponse(resp.Body, result, maxJSONResponse)
}

func decodeJSONResponse(body io.Reader, result any, maxBytes int) error {
	raw, err := io.ReadAll(io.LimitReader(body, int64(maxBytes)+1))
	if err != nil || len(raw) > maxBytes || common.Unmarshal(raw, result) != nil {
		return errors.New("invalid or oversized JSON response")
	}
	return nil
}

func (b *Bot) token(ctx context.Context) (string, error) {
	select {
	case b.tokenGate <- struct{}{}:
		defer func() { <-b.tokenGate }()
	case <-ctx.Done():
		return "", ctx.Err()
	}
	if b.now().Before(b.tokenExpires) {
		return b.accessToken, nil
	}
	var result struct {
		Token     string            `json:"access_token"`
		ExpiresIn common.RawMessage `json:"expires_in"`
		Code      int               `json:"code"`
	}
	_, err := postJSON(ctx, b.qqClient, b.qqAPI+"/app/getAppAccessToken", nil, map[string]string{
		"appId": b.appID, "clientSecret": b.appSecret,
	}, &result)
	if err != nil {
		return "", fmt.Errorf("QQ access token request: %w", err)
	}
	if result.Code != 0 {
		return "", fmt.Errorf("QQ access token request returned code %d", result.Code)
	}
	expires, err := strconv.ParseInt(strings.Trim(string(result.ExpiresIn), "\""), 10, 64)
	if err != nil || expires <= 0 || result.Token == "" {
		return "", errors.New("QQ returned an invalid access token response")
	}
	expires = min(expires, 7200)
	b.accessToken = result.Token
	b.tokenExpires = b.now().Add(time.Duration(expires-min(55, expires/2)) * time.Second)
	return b.accessToken, nil
}

func (b *Bot) sendReply(ctx context.Context, event groupMessage, text string) error {
	path := "/v2/groups/" + event.GroupID + "/messages"
	if event.Private {
		path = "/v2/users/" + event.Author.UserOpenID + "/messages"
	}
	return b.sendQQText(ctx, path, text, event.ID)
}

func (b *Bot) sendQQText(ctx context.Context, path, text, incomingID string) error {
	// QQ group text messages have a 2,000-character limit.
	if runes := []rune(text); len(runes) > 1800 {
		text = string(runes[:1799]) + "…"
	}
	_, err := b.sendQQMessage(ctx, path, map[string]any{"msg_type": 0, "content": text}, incomingID)
	return err
}

type commandButton struct {
	label         string
	needsArgument bool
}

type menuCommand struct {
	name     string
	usageKey string
}

var accountMenu = []menuCommand{
	{"balance", i18n.MsgQQBotHelpBalance},
	{"checkin", i18n.MsgQQBotHelpCheckin},
	{"lottery", i18n.MsgQQBotHelpLottery},
}

func (b *Bot) replyPrivateHelp(ctx context.Context, event groupMessage) {
	var items, lines []string
	if b.commandEnabled(true, "bind") {
		items = append(items, botText(i18n.MsgQQBotHelpBind))
	}
	for _, item := range accountMenu {
		if b.commandEnabled(true, item.name) {
			items = append(items, botText(item.usageKey))
		}
	}
	if len(items) > 0 {
		lines = append(lines, strings.Join(items, " · "))
	}
	if len(b.admissionGroups) != 0 && b.commandEnabled(true, "admission") {
		lines = append(lines, botText(i18n.MsgQQBotAdmissionHelp))
	}
	if len(lines) > 0 {
		b.reply(ctx, event, strings.Join(lines, "\n"))
	}
}

func (b *Bot) replyGroupHelp(ctx context.Context, event groupMessage) {
	title := botText(i18n.MsgQQBotHelp)
	var hints []string
	if b.commandEnabled(false, "bind") {
		hints = append(hints, botText(i18n.MsgQQBotMenuBinding))
	}
	if b.chatModel != "" {
		hints = append(hints, botText(i18n.MsgQQBotHelpChat))
	}
	var sections [][]menuCommand
	if b.gateway != nil {
		sections = append(sections, []menuCommand{
			{"status", i18n.MsgQQBotHelpStatus},
			{"models", i18n.MsgQQBotHelpModels},
			{"price", i18n.MsgQQBotHelpPrice},
		})
	}
	sections = append(sections, accountMenu)
	var rows [][]commandButton
	lines := []string{title}
	for _, section := range sections {
		var buttons []commandButton
		var examples []string
		for _, item := range section {
			if !b.commandEnabled(false, item.name) {
				continue
			}
			usage := botText(item.usageKey)
			label, _, _ := strings.Cut(usage, " ")
			buttons = append(buttons, commandButton{label: label, needsArgument: item.name == "price"})
			examples = append(examples, usage)
		}
		if len(buttons) > 0 {
			rows = append(rows, buttons)
			lines = append(lines, strings.Join(examples, " · "))
		}
	}
	markdown := "**" + title + "**"
	if len(hints) > 0 {
		hint := strings.Join(hints, " ")
		lines = append(lines, hint)
		markdown += "\n\n" + hint
	}
	if len(rows) == 0 {
		if len(hints) > 0 {
			b.reply(ctx, event, strings.Join(lines, "\n"))
		}
		return
	}
	b.replyWithCommands(ctx, event, strings.Join(lines, "\n"), markdown, rows)
}

func (b *Bot) replyWithCommands(ctx context.Context, event groupMessage, text, markdown string, rows [][]commandButton) {
	keyboard := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		buttons := make([]map[string]any, 0, len(row))
		for _, command := range row {
			data := command.label
			if command.needsArgument {
				data += " "
			}
			buttons = append(buttons, map[string]any{
				"id":          fmt.Sprintf("help-%d-%d", len(keyboard), len(buttons)),
				"render_data": map[string]any{"label": command.label, "style": 1},
				"action": map[string]any{
					"type": 2, "permission": map[string]int{"type": 2}, "data": data, "enter": !command.needsArgument,
				},
			})
		}
		keyboard = append(keyboard, map[string]any{"buttons": buttons})
	}

	path := "/v2/groups/" + event.GroupID + "/messages"
	if event.Private {
		path = "/v2/users/" + event.Author.UserOpenID + "/messages"
	}
	status, err := b.sendQQMessage(ctx, path, map[string]any{
		"msg_type": 2,
		"markdown": map[string]string{"content": markdown},
		"keyboard": map[string]any{"content": map[string]any{"rows": keyboard}},
	}, event.ID)
	if status == http.StatusBadRequest || status == http.StatusForbidden {
		b.reply(ctx, event, text)
		return
	}
	if err != nil && ctx.Err() == nil {
		logger.LogWarn(ctx, common.LogText("QQ bot reply failed: %v", err))
	}
}

func (b *Bot) sendStatusImage(ctx context.Context, event groupMessage, png []byte, caption string) error {
	path := "/v2/groups/" + event.GroupID
	var file struct {
		Info    string `json:"file_info"`
		Code    int    `json:"code"`
		ErrCode int    `json:"err_code"`
	}
	_, err := b.postQQ(ctx, path+"/files", map[string]any{
		"file_type": 1, "file_name": "status.png", "srv_send_msg": false,
		"file_data": base64.StdEncoding.EncodeToString(png),
	}, &file)
	if err != nil {
		return err
	}
	if file.Info == "" || file.Code != 0 || file.ErrCode != 0 {
		return errors.New("QQ did not accept the status image")
	}
	_, err = b.sendQQMessage(ctx, path+"/messages", map[string]any{
		"msg_type": 7, "media": map[string]string{"file_info": file.Info}, "content": caption,
	}, event.ID)
	return err
}

func (b *Bot) postQQ(ctx context.Context, path string, payload map[string]any, result any) (int, error) {
	token, err := b.token(ctx)
	if err != nil {
		return 0, err
	}
	status, err := postJSON(ctx, b.qqClient, b.qqAPI+path, map[string]string{"Authorization": "QQBot " + token}, payload, result)
	if status == http.StatusUnauthorized {
		select {
		case b.tokenGate <- struct{}{}:
			if token == b.accessToken {
				b.tokenExpires = time.Time{}
			}
			<-b.tokenGate
		case <-ctx.Done():
		}
	}
	return status, err
}

func (b *Bot) sendQQMessage(ctx context.Context, path string, payload map[string]any, incomingID string) (int, error) {
	var result struct {
		ID      string `json:"id"`
		ErrCode int    `json:"err_code"`
		Code    int    `json:"code"`
	}
	if incomingID != "" {
		payload["msg_id"] = incomingID
		payload["msg_seq"] = 1
	}
	status, err := b.postQQ(ctx, path, payload, &result)
	if err != nil {
		return status, err
	}
	if result.ErrCode != 0 || result.Code != 0 {
		return status, fmt.Errorf("QQ reply returned error codes %d/%d", result.ErrCode, result.Code)
	}
	if result.ID == "" {
		return status, errors.New("QQ reply did not return a message ID")
	}
	return status, nil
}
