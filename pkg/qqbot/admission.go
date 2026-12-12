package qqbot

import (
	"context"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
)

const admissionQuestion = "网站用户名"

var joinRequestID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,512}$`)

type groupJoinRequest struct {
	ID           string            `json:"join_request_id"`
	GroupID      string            `json:"group_openid"`
	MemberID     string            `json:"member_openid"`
	Bot          bool              `json:"bot"`
	RiskTips     string            `json:"risk_tips"`
	AutoApproved common.RawMessage `json:"auto_approved"`
	Verification struct {
		Method  string `json:"method"`
		Message string `json:"verify_message"`
		Answers []struct {
			Question string `json:"question"`
			Answer   string `json:"answer"`
		} `json:"review_qa_list"`
	} `json:"verify_info"`
}

// An empty username on a recognized question is a failed answer. Unrelated
// questions, risk warnings and already processed applications are left alone.
func (r groupJoinRequest) admissionUsername() (string, bool) {
	if r.Bot || r.RiskTips != "" || (len(r.AutoApproved) != 0 && string(r.AutoApproved) != "null") {
		return "", false
	}
	var answer string
	switch r.Verification.Method {
	case "verify_message":
		answer = r.Verification.Message
	case "admin_review_qa":
		questions := r.Verification.Answers
		if len(questions) != 1 || strings.TrimSpace(questions[0].Question) != admissionQuestion {
			return "", false
		}
		answer = questions[0].Answer
	default:
		return "", false
	}
	username := strings.TrimPrefix(strings.TrimSpace(answer), "@")
	if utf8.RuneCountInString(username) > 20 || strings.ContainsFunc(username, unicode.IsControl) {
		return "", true
	}
	return username, true
}

func (b *Bot) reviewJoin(ctx context.Context, request groupJoinRequest) {
	username, reviewable := request.admissionUsername()
	if !reviewable {
		return
	}
	requestRef := common.GenerateHMACWithKey([]byte(common.SessionSecret), b.appID+":"+request.GroupID+":"+request.ID)[:16]
	// Bound repeated guesses from one applicant without disclosing account state.
	allowed, err := b.claim(ctx, "join-attempt:"+request.GroupID+":"+request.MemberID, 5*time.Second)
	if err != nil || !allowed {
		return
	}
	eligible := false
	if username != "" {
		eligible, err = model.QQBotAdmissionEligible(ctx, username)
		if err != nil {
			logger.LogWarn(ctx, common.LogText("QQ group admission lookup failed (request %s)", requestRef))
			return
		}
	}
	payload := map[string]any{"op": "approve", "join_request_id": request.ID}
	if !eligible {
		payload["op"] = "decline"
		payload["reject_reason"] = botText(i18n.MsgQQBotAdmissionDeclined)
	}
	// QQ only delivers this event to group admins and enforces that role again
	// when the approval request is submitted.
	var result struct {
		Code    int `json:"code"`
		ErrCode int `json:"err_code"`
	}
	status, err := b.postQQ(ctx, "/v2/groups/"+request.GroupID+"/approval_join_request/"+request.MemberID, payload, &result)
	if (err != nil && status != http.StatusNoContent) || result.Code != 0 || result.ErrCode != 0 {
		logger.LogWarn(ctx, common.LogText("QQ group approval failed (request %s, HTTP %d, codes %d/%d)", requestRef, status, result.Code, result.ErrCode))
		return
	}
	if eligible {
		logger.LogInfo(ctx, common.LogText("QQ group admission approved (request %s)", requestRef))
	} else {
		logger.LogInfo(ctx, common.LogText("QQ group admission declined (request %s)", requestRef))
	}
}
