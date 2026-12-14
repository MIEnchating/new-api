package middleware

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

var captchaClient = &http.Client{
	Timeout:       8 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// TurnstileCheck keeps the existing route contract. Only the server selects
// the provider, verification endpoint and scene.
func TurnstileCheck() gin.HandlerFunc {
	return func(c *gin.Context) {
		common.OptionMapRWMutex.RLock()
		enabled, secret := common.TurnstileCheckEnabled, common.TurnstileSecretKey
		provider, config := common.CaptchaSettingsLocked()
		sealed := common.OptionMap[common.AliyunCaptchaCredentialsOption]
		common.OptionMapRWMutex.RUnlock()
		if !enabled {
			c.Next()
			return
		}

		token := c.GetHeader("X-Captcha-Token")
		message := "Verification failed. Please try again."
		var verified bool
		switch provider {
		case "turnstile":
			if token == "" {
				token = c.Query("turnstile") // Legacy Cloudflare clients.
			}
			message = "Turnstile verification failed, please refresh and try again!"
			token = strings.TrimSpace(token)
			if token == "" {
				message = "Turnstile token is empty"
			} else if strings.TrimSpace(secret) != "" && len(token) <= 2048 {
				var result struct{ Success bool }
				form := url.Values{"secret": {secret}, "response": {token}, "remoteip": {c.ClientIP()}}
				req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, "https://challenges.cloudflare.com/turnstile/v0/siteverify", strings.NewReader(form.Encode()))
				verified = err == nil && verifyCaptchaRequest(req, &result) && result.Success
			}
		case "aliyun":
			verified = verifyAliyunCaptcha(c.Request.Context(), config, sealed, token)
		}
		if !verified {
			common.SysLog(common.LogText("CAPTCHA verification failed for %s", c.FullPath()))
			common.ApiErrorT(c, message)
			c.Abort()
			return
		}
		c.Next()
	}
}

func verifyCaptchaRequest(req *http.Request, result any) bool {
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := captchaClient.Do(req)
	if err != nil {
		common.SysLog(common.LogText("CAPTCHA verification request failed"))
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		common.SysLog(common.LogText("CAPTCHA verification returned HTTP %d", resp.StatusCode))
		return false
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 16385))
	return err == nil && len(body) <= 16384 && common.Unmarshal(body, result) == nil
}

func verifyAliyunCaptcha(ctx context.Context, config common.AliyunCaptcha, sealed, token string) bool {
	if token == "" || len(token) > 8192 || !config.Valid() {
		return false
	}
	credentials, ok := common.OpenAliyunCaptchaCredentials(sealed)
	if !ok {
		return false
	}
	host := "captcha.cn-shanghai.aliyuncs.com"
	if config.Region == "sgp" {
		host = "captcha.ap-southeast-1.aliyuncs.com"
	}
	body := url.Values{"CaptchaVerifyParam": {token}, "SceneId": {config.SceneID}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://"+host+"/", strings.NewReader(body))
	if err != nil {
		return false
	}
	signCaptchaRequest(req, body, credentials.ID, credentials.Secret, time.Now(), common.GetUUID())
	var response struct {
		Success bool
		Code    string
		Result  struct {
			VerifyResult bool
			VerifyCode   string
		}
	}
	// Only T001 denotes real verification. T002 and T005 are bypasses
	// for overload and console testing, even when VerifyResult is true.
	return verifyCaptchaRequest(req, &response) && response.Success && response.Code == "Success" &&
		response.Result.VerifyResult && response.Result.VerifyCode == "T001"
}

// ACS3 signing for the fixed POST / request, with no query parameters.
// https://help.aliyun.com/zh/captcha/captcha2-0/use-cases/server-api-access
func signCaptchaRequest(req *http.Request, body, id, key string, now time.Time, nonce string) {
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte(body)))
	req.Header.Set("X-Acs-Action", "VerifyIntelligentCaptcha")
	req.Header.Set("X-Acs-Content-Sha256", hash)
	req.Header.Set("X-Acs-Date", now.UTC().Format(time.RFC3339))
	req.Header.Set("X-Acs-Signature-Nonce", nonce)
	req.Header.Set("X-Acs-Version", "2023-03-05")
	const signed = "host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version"
	var canonical strings.Builder
	canonical.WriteString("POST\n/\n\nhost:" + req.URL.Host + "\n")
	for name := range strings.SplitSeq(strings.TrimPrefix(signed, "host;"), ";") {
		canonical.WriteString(name + ":" + req.Header.Get(name) + "\n")
	}
	canonical.WriteString("\n" + signed + "\n" + hash)
	const algorithm = "ACS3-HMAC-SHA256"
	mac := hmac.New(sha256.New, []byte(key))
	fmt.Fprintf(mac, "%s\n%x", algorithm, sha256.Sum256([]byte(canonical.String())))
	req.Header.Set("Authorization", algorithm+" Credential="+id+",SignedHeaders="+signed+",Signature="+hex.EncodeToString(mac.Sum(nil)))
}
