package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const (
	BillingSourceWallet       = "wallet"
	BillingSourceSubscription = "subscription"
)

// PreConsumeBilling 根据用户计费偏好创建 BillingSession 并执行预扣费。
// 会话存储在 relayInfo.Billing 上，供后续 Settle / Refund 使用。
// 会话已存在时（任务重试换到另一个渠道）把预扣补到 preConsumedQuota，
// 和首次预扣一样必须由余额覆盖。
func PreConsumeBilling(c *gin.Context, preConsumedQuota int, relayInfo *relaycommon.RelayInfo) *types.NewAPIError {
	if relayInfo != nil && relayInfo.QuotaClamp != nil {
		return types.NewErrorWithStatusCode(
			relayInfo.QuotaClamp,
			types.ErrorCodeModelPriceError,
			http.StatusBadRequest,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if preConsumedQuota < 0 {
		return types.NewErrorWithStatusCode(
			fmt.Errorf("pre-consume quota cannot be negative: %d", preConsumedQuota),
			types.ErrorCodeModelPriceError,
			http.StatusBadRequest,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if relayInfo != nil && relayInfo.Billing != nil {
		if err := relayInfo.Billing.ReserveBeforeSubmit(preConsumedQuota); err != nil {
			var apiErr *types.NewAPIError
			if errors.As(err, &apiErr) {
				return apiErr
			}
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
		return nil
	}
	session, apiErr := NewBillingSession(c, relayInfo, preConsumedQuota)
	if apiErr != nil {
		return apiErr
	}
	relayInfo.Billing = session
	return nil
}

// ---------------------------------------------------------------------------
// SettleBilling — 后结算辅助函数
// ---------------------------------------------------------------------------

func settlementToken(info *relaycommon.RelayInfo) *model.SettlementToken {
	// Legacy wallet-only calls can have neither a session nor a token.
	if info.IsPlayground || (info.Billing == nil && info.TokenId == 0 && info.TokenKey == "") {
		return nil
	}
	return &model.SettlementToken{ID: info.TokenId, Key: info.TokenKey}
}

// settleUsageQuota keeps consumption logs and usage counters on the same
// amount. After a rollback only the reservation was charged. A lost commit
// acknowledgement needs reconciliation, so retain both amounts for admins.
func settleUsageQuota(ctx *gin.Context, info *relaycommon.RelayInfo, quota int, billable bool) (int, map[string]any) {
	var admin map[string]any
	if err := SettleBilling(ctx, info, quota); err != nil {
		logger.LogError(ctx, common.LogText("error settling billing: %s", err.Error()))
		reserved := info.FinalPreConsumedQuota
		if info.Billing != nil {
			reserved = info.Billing.GetPreConsumedQuota()
		}
		unknown := errors.Is(err, model.ErrSettlementCommitUnknown)
		admin = map[string]any{
			"settlement_failure": map[string]any{
				"expected_quota": quota, "pre_consumed_quota": reserved, "commit_unknown": unknown,
			},
		}
		if !unknown {
			quota = reserved
		}
	}
	if billable || quota > 0 {
		model.UpdateUserUsedQuotaAndRequestCount(info.UserId, quota)
		model.UpdateChannelUsedQuota(info.ChannelId, quota)
	}
	return quota, admin
}

// SettleBilling 执行计费结算。如果 RelayInfo 上有 BillingSession 则通过 session 结算，
// 否则回退到旧的 PostConsumeQuota 路径（兼容按次计费等场景）。
func SettleBilling(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, actualQuota int) error {
	var chargeKey string
	if relayInfo.RequestId != "" {
		chargeKey = "request:" + relayInfo.RequestId
	}
	return settleBilling(ctx, relayInfo, actualQuota, chargeKey)
}

// SettleTaskSubmissionBilling defers the referral reward for pending tasks
// until polling finalizes the charge. Immediate successes settle here.
func SettleTaskSubmissionBilling(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, task *model.Task, actualQuota int) error {
	return settleBilling(ctx, relayInfo, actualQuota, taskSubmissionChargeKey(task))
}

func taskSubmissionChargeKey(task *model.Task) string {
	var chargeKey string
	if task.Status == model.TaskStatusSuccess && task.TaskID != "" {
		chargeKey = "task:" + task.TaskID
	}
	return chargeKey
}

// PersistTaskSubmission commits a wallet-backed task and its final funding
// adjustment together. Other billing implementations retain their separate
// insert and settlement, including the existing insert failure handling.
func PersistTaskSubmission(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, task *model.Task, actualQuota int, omitColumns ...string) (walletSettled bool, insertErr, tokenErr error) {
	session, ok := relayInfo.Billing.(*BillingSession)
	if !ok {
		return false, task.InsertWithContext(ctx.Request.Context(), omitColumns...), nil
	}
	if _, ok = session.funding.(*WalletFunding); !ok {
		return false, task.InsertWithContext(ctx.Request.Context(), omitColumns...), nil
	}
	walletSettled, err := session.settleCharge(actualQuota, taskSubmissionChargeKey(task), func(tx *gorm.DB) error {
		task.ID = 0 // A rolled-back token write can retry this insert.
		return task.InsertTx(tx.WithContext(ctx.Request.Context()), omitColumns...)
	})
	if !walletSettled {
		task.ID = 0
		return false, err, nil
	}
	if err == nil && actualQuota != 0 {
		checkAndSendQuotaNotify(relayInfo)
	}
	return true, nil, err
}

func settleBilling(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, actualQuota int, chargeKey string) error {
	if relayInfo.RealtimeCommitUnknown {
		return model.ErrSettlementCommitUnknown
	}
	if actualQuota < 0 {
		return errors.New("actual quota cannot be negative")
	}
	if relayInfo.Billing != nil {
		preConsumed := relayInfo.Billing.GetPreConsumedQuota()
		delta := actualQuota - preConsumed

		if delta > 0 {
			logger.LogInfo(ctx, common.LogText("charging the difference after pre-consume: %s (actual %s, pre-consumed %s)",
				logger.FormatQuota(delta),
				logger.FormatQuota(actualQuota),
				logger.FormatQuota(preConsumed),
			))
		} else if delta < 0 {
			logger.LogInfo(ctx, common.LogText("refunding the difference after pre-consume: %s (actual %s, pre-consumed %s)",
				logger.FormatQuota(-delta),
				logger.FormatQuota(actualQuota),
				logger.FormatQuota(preConsumed),
			))
		} else {
			logger.LogInfo(ctx, common.LogText("pre-consumed quota matches the actual quota, no adjustment: %s (per-request billing)",
				logger.FormatQuota(actualQuota),
			))
		}

		var err error
		if session, ok := relayInfo.Billing.(*BillingSession); ok {
			_, err = session.settleCharge(actualQuota, chargeKey, nil)
		} else {
			err = relayInfo.Billing.Settle(actualQuota)
		}
		if err != nil {
			return err
		}

		// 发送额度通知（订阅计费使用订阅剩余额度）
		if actualQuota != 0 {
			if relayInfo.BillingSource == BillingSourceSubscription {
				checkAndSendSubscriptionQuotaNotify(relayInfo)
			} else {
				checkAndSendQuotaNotify(relayInfo)
			}
		}
		return nil
	}

	// 回退：无 BillingSession 时使用旧路径
	quotaDelta := actualQuota - relayInfo.FinalPreConsumedQuota
	if quotaDelta != 0 {
		return postConsumeQuota(relayInfo, quotaDelta, relayInfo.FinalPreConsumedQuota, true, chargeKey)
	}
	if relayInfo.BillingSource != BillingSourceSubscription && chargeKey != "" && actualQuota > 0 {
		_, err := model.CommitWalletUsage(relayInfo.WalletUserID(), 0, actualQuota, chargeKey, nil)
		return err
	}
	return nil
}

// RunAffiliateUsageRewardRetry processes persisted credits on the master node.
func RunAffiliateUsageRewardRetry() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		if err := model.RetryPendingAffiliateUsageRewards(context.Background(), common.GetTimestamp()); err != nil {
			common.SysError(common.LogText("retrying wallet usage referral rewards: %s", err.Error()))
		}
		<-ticker.C
	}
}
