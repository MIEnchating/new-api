package controller

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

type epayRefundResponse struct {
	Code  *int        `json:"code"`
	Msg   string      `json:"msg"`
	Money json.Number `json:"money"`
}

func AdminRefundTopUp(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "Invalid order")
		return
	}
	queryOnly := c.Query("sync") == "true"
	var topUp *model.TopUp
	if queryOnly {
		topUp, err = model.GetTopUpRefund(id)
	} else {
		topUp, err = model.StartTopUpRefund(id)
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if topUp.Status == model.TopUpStatusRefunded {
		common.ApiSuccess(c, gin.H{"status": topUp.Status})
		return
	}

	if topUp.Status != model.TopUpStatusRefundConfirmed {
		retryAfterFailure := false
		switch topUp.PaymentProvider {
		case model.PaymentProviderStripe:
			err = refundStripeTopUp(c, id, topUp)
		case model.PaymentProviderEpay:
			if queryOnly {
				err = queryEpayTopUpRefund(c, topUp)
			} else {
				retryAfterFailure, err = refundEpayTopUp(c, topUp)
			}
		default:
			err = model.ErrTopUpRefundUnsupported
		}
		if err != nil {
			if retryAfterFailure {
				if cancelErr := model.CancelTopUpRefund(id); cancelErr != nil {
					logger.LogError(c.Request.Context(), common.LogText("failed to release rejected Epay refund order_id=%d error=%q", id, cancelErr.Error()))
				}
			}
			common.ApiError(c, err)
			return
		}
		if err := model.ConfirmTopUpRefund(id); err != nil {
			logger.LogError(c.Request.Context(), common.LogText("payment provider refund succeeded but confirmation persistence failed order_id=%d provider=%s error=%q", id, topUp.PaymentProvider, err.Error()))
			if topUp.PaymentProvider == model.PaymentProviderEpay {
				common.ApiErrorMsg(c, "Epay refund result is unconfirmed; verify it in the payment provider dashboard")
			} else {
				common.ApiErrorMsg(c, "Refund succeeded but local quota adjustment failed; retry this action")
			}
			return
		}
	}
	if err := model.CompleteTopUpRefund(id, c.GetInt("id")); err != nil {
		logger.LogError(c.Request.Context(), common.LogText("payment provider refund succeeded but local settlement failed order_id=%d provider=%s error=%q", id, topUp.PaymentProvider, err.Error()))
		common.ApiErrorMsg(c, "Refund succeeded but local quota adjustment failed; retry this action")
		return
	}
	common.ApiSuccess(c, gin.H{"status": model.TopUpStatusRefunded})
}

func refundEpayTopUp(c *gin.Context, topUp *model.TopUp) (bool, error) {
	response, retry, err := requestEpayTopUp(c, topUp, "refund")
	if err != nil {
		return retry, err
	}
	defer response.Body.Close()
	var result epayRefundResponse
	if err := common.DecodeJson(io.LimitReader(response.Body, 1<<20), &result); err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Epay refund response invalid order_id=%d error=%q", topUp.Id, err.Error()))
		return false, common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
	}
	if result.Code == nil {
		return false, common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
	}
	if *result.Code != 0 && *result.Code != 1 {
		return true, common.NewMessage("Epay refund was rejected")
	}
	if result.Money != "" {
		money, err := decimal.NewFromString(result.Money.String())
		if err != nil || !money.Equal(decimal.NewFromFloat(topUp.Money)) {
			return false, common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
		}
	}
	message := strings.ToLower(strings.Trim(strings.TrimSpace(result.Msg), "。.!！"))
	// Legacy Epay appends the completed refund amount to its success message.
	if amount, ok := strings.CutPrefix(message, "退款成功！退款金额￥"); ok {
		refunded, err := decimal.NewFromString(amount)
		if err == nil && refunded.Equal(decimal.NewFromFloat(topUp.Money)) {
			return false, nil
		}
		return false, common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
	}
	switch message {
	case "退款成功", "success", "ok", "refund success", "refund successful", "refund succeeded":
		return false, nil
	case "退款失败", "退款不成功", "refund failed":
		return true, common.NewMessage("Epay refund was rejected")
	default:
		if err := queryEpayTopUpRefund(c, topUp); err == nil {
			return false, nil
		}
		return false, common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
	}
}

// Query the original order; never submit another non-idempotent refund.
func queryEpayTopUpRefund(c *gin.Context, topUp *model.TopUp) error {
	response, _, err := requestEpayTopUp(c, topUp, "order")
	if err != nil {
		return err
	}
	defer response.Body.Close()
	var result struct {
		Code        int         `json:"code"`
		Status      json.Number `json:"status"`
		MerchantID  json.Number `json:"pid"`
		TradeNo     string      `json:"out_trade_no"`
		Money       json.Number `json:"money"`
		RefundMoney json.Number `json:"refundmoney"`
	}
	if err := common.DecodeJson(io.LimitReader(response.Body, 1<<20), &result); err != nil {
		return common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
	}
	money, err := decimal.NewFromString(result.Money.String())
	if err != nil || result.Code != 1 || result.Status.String() != "2" ||
		result.TradeNo != topUp.TradeNo || result.MerchantID.String() != operation_setting.EpayId ||
		!money.Equal(decimal.NewFromFloat(topUp.Money)) {
		return common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
	}
	// Rainbow omits refundmoney for full refunds and returns it for partial
	// refunds. Require any reported refunded amount to cover the full order.
	if result.RefundMoney != "" {
		refunded, err := decimal.NewFromString(result.RefundMoney.String())
		if err != nil || !refunded.Equal(money) {
			return common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
		}
	}
	return nil
}

func requestEpayTopUp(c *gin.Context, topUp *model.TopUp, action string) (*http.Response, bool, error) {
	baseURL, err := url.Parse(strings.TrimSpace(operation_setting.PayAddress))
	if err != nil || baseURL.Host == "" || (baseURL.Scheme != "http" && baseURL.Scheme != "https") ||
		strings.TrimSpace(operation_setting.EpayId) == "" || strings.TrimSpace(operation_setting.EpayKey) == "" {
		return nil, true, common.NewMessage("Epay is not configured")
	}
	if baseURL.Scheme != "https" && !isLoopbackEpayHost(baseURL.Hostname()) {
		return nil, true, common.NewMessage("Epay refund endpoint must use HTTPS")
	}
	baseURL.Path = path.Join(baseURL.Path, "api.php")
	query := baseURL.Query()
	query.Set("act", action)
	form := url.Values{
		"pid":          {operation_setting.EpayId},
		"key":          {operation_setting.EpayKey},
		"out_trade_no": {topUp.TradeNo},
	}
	method := http.MethodPost
	var body io.Reader
	if action == "order" {
		// Legacy Epay reads order-query credentials exclusively from GET.
		method = http.MethodGet
		for key, values := range form {
			query.Set(key, values[0])
		}
	} else {
		form.Set("money", decimal.NewFromFloat(topUp.Money).StringFixed(2))
		body = strings.NewReader(form.Encode())
	}
	baseURL.RawQuery = query.Encode()
	request, err := http.NewRequestWithContext(c.Request.Context(), method, baseURL.String(), body)
	if err != nil {
		return nil, true, common.NewMessage("Failed to submit Epay refund")
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	client := &http.Client{
		Timeout: 15 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	response, err := client.Do(request)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Epay refund request failed order_id=%d", topUp.Id))
		return nil, false, common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
	}
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		response.Body.Close()
		logger.LogWarn(c.Request.Context(), common.LogText("Epay refund rejected order_id=%d http_status=%d", topUp.Id, response.StatusCode))
		return nil, false, common.NewMessage("Epay refund result is unconfirmed; verify it in the payment provider dashboard")
	}

	return response, false, nil
}

func isLoopbackEpayHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
