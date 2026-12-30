package controller

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAliyunCaptchaSceneEncryption(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			if dialect != "sqlite" && os.Getenv("TEST_"+strings.ToUpper(dialect)+"_DSN") == "" {
				t.Skip("database DSN is not configured")
			}
			db := newIntelligenceTestDatabase(t, dialect)
			require.NoError(t, db.AutoMigrate(&model.User{}, &model.SystemTask{}, &model.Option{}, &model.AuditLog{}, &model.Log{}))
			t.Chdir(t.TempDir())
			oldDB, oldLog := model.DB, model.LOG_DB
			mainType, logType := common.MainDatabaseType(), common.LogDatabaseType()
			previous, enabled, redis := common.OptionMap, common.TurnstileCheckEnabled, common.RedisEnabled
			t.Cleanup(func() {
				model.DB, model.LOG_DB = oldDB, oldLog
				common.SetDatabaseTypes(mainType, logType)
				common.OptionMap, common.TurnstileCheckEnabled, common.RedisEnabled = previous, enabled, redis
			})
			model.DB, model.LOG_DB = db, db
			common.SetDatabaseTypes(common.DatabaseType(dialect), common.DatabaseType(dialect))
			common.OptionMap = map[string]string{"CaptchaProvider": "aliyun", "AliyunCaptchaPrefix": "test", "AliyunCaptchaSceneId": "web_scene"}
			common.TurnstileCheckEnabled, common.RedisEnabled = true, false
			root := model.User{Username: "captcha-admin", Role: common.RoleRootUser}
			require.NoError(t, db.Create(&root).Error)
			router := gin.New()
			router.Use(func(c *gin.Context) {
				c.Set("id", root.Id)
				c.Set("role", root.Role)
			})
			router.PUT("/option", UpdateOption)
			router.GET("/option", GetOptions)
			router.GET("/scene", middleware.DisableCache(), GetAliyunCaptchaScene)
			const option = "AliyunCaptchaEncryptionSecret"
			key := bytes.Repeat([]byte{0x63}, 32)
			ekey := base64.StdEncoding.EncodeToString(key)
			save := func(name, value string) bool {
				t.Helper()
				body, err := common.Marshal(OptionUpdateRequest{Key: name, Value: value})
				require.NoError(t, err)
				w := httptest.NewRecorder()
				router.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/option", bytes.NewReader(body)))
				require.NotContains(t, w.Body.String(), ekey)
				var response struct {
					Success bool `json:"success"`
				}
				require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
				return response.Success
			}
			update := func(enabled bool, ttl int, value string) bool {
				t.Helper()
				payload, err := common.Marshal(gin.H{"enabled": enabled, "expire_time": ttl, "ekey": value})
				require.NoError(t, err)
				return save(option, string(payload))
			}
			issue := func() string {
				t.Helper()
				w := httptest.NewRecorder()
				router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/scene?scene_id=other", nil))
				assert.Contains(t, w.Header().Get("Cache-Control"), "no-store")
				require.NotContains(t, w.Body.String(), ekey)
				var result struct {
					Success bool `json:"success"`
					Data    struct {
						Encrypted string `json:"encrypted_scene_id"`
					} `json:"data"`
				}
				require.NoError(t, common.Unmarshal(w.Body.Bytes(), &result))
				require.Equal(t, result.Success, result.Data.Encrypted != "")
				return result.Data.Encrypted
			}
			require.Empty(t, issue())
			for _, name := range []string{"AliyunCaptchaEncryptionEnabled", "AliyunCaptchaEncryptionTTL", "AliyunCaptchaEKey", "AliyunCaptchaEKeyConfigured"} {
				assert.False(t, save(name, "true"), "direct update of %s", name)
			}
			assert.False(t, save(option, `{"expire_time":300}`))
			assert.False(t, update(true, 300, ""))
			assert.False(t, update(true, 300, "bad-key"))
			assert.False(t, update(true, 300, base64.StdEncoding.EncodeToString(key[:16])))
			assert.False(t, update(true, 0, ekey))
			assert.False(t, update(true, 86401, ekey))
			require.True(t, update(true, 1, ekey))
			var audits []model.AuditLog
			require.NoError(t, db.Find(&audits).Error)
			require.NotEmpty(t, audits)
			auditJSON, err := common.Marshal(audits)
			require.NoError(t, err)
			assert.NotContains(t, string(auditJSON), ekey)
			var saved []model.Option
			require.NoError(t, db.Find(&saved).Error)
			for _, row := range saved {
				assert.NotContains(t, row.Value, ekey)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/option", nil))
			assert.NotContains(t, w.Body.String(), ekey)
			assert.NotContains(t, w.Body.String(), option)
			assert.Contains(t, w.Body.String(), `"key":"AliyunCaptchaEKeyConfigured","value":"true"`)
			common.OptionMapRWMutex.RLock()
			_, config := common.CaptchaSettingsLocked()
			common.OptionMapRWMutex.RUnlock()
			public, err := common.Marshal(config)
			require.NoError(t, err)
			assert.Contains(t, string(public), `"encrypted":true`)
			assert.NotContains(t, string(public), ekey)
			for _, ttl := range []int{1, 86400} {
				require.True(t, update(true, ttl, ""))
				start := time.Now().Unix()
				token := issue()
				require.NotEmpty(t, token)
				assert.NotEqual(t, token, issue())
				raw, err := base64.StdEncoding.DecodeString(token)
				require.NoError(t, err)
				require.GreaterOrEqual(t, len(raw), 32)
				require.Zero(t, len(raw)%aes.BlockSize)
				block, err := aes.NewCipher(key)
				require.NoError(t, err)
				data := raw[aes.BlockSize:]
				cipher.NewCBCDecrypter(block, raw[:aes.BlockSize]).CryptBlocks(data, data)
				pad := int(data[len(data)-1])
				require.GreaterOrEqual(t, pad, 1)
				require.LessOrEqual(t, pad, aes.BlockSize)
				assert.Equal(t, bytes.Repeat([]byte{byte(pad)}, pad), data[len(data)-pad:])
				parts := strings.Split(string(data[:len(data)-pad]), "&")
				require.Len(t, parts, 3)
				assert.Equal(t, "web_scene", parts[0])
				issued, err := strconv.ParseInt(parts[1], 10, 64)
				require.NoError(t, err)
				assert.GreaterOrEqual(t, issued, start)
				assert.LessOrEqual(t, issued, time.Now().Unix())
				assert.Equal(t, strconv.Itoa(ttl), parts[2])
			}
			assert.False(t, update(true, 600, "bad-key"))
			require.NotEmpty(t, issue(), "invalid replacement leaves the saved key usable")
			sealed := common.OptionMap[option]
			common.OptionMap[option] = sealed[4:]
			assert.Empty(t, issue(), "corrupt key must fail closed")
			common.OptionMap[option] = sealed
			common.TurnstileCheckEnabled = false
			assert.Empty(t, issue())
			common.TurnstileCheckEnabled = true
			common.OptionMap["CaptchaProvider"] = "turnstile"
			assert.Empty(t, issue())
			common.OptionMap["CaptchaProvider"] = "aliyun"
			require.True(t, update(false, 300, ""))
			assert.Empty(t, issue())
			require.True(t, update(true, 300, ""))
			require.NoError(t, os.Remove("data/aliyun-captcha.key"))
			assert.Empty(t, issue())
			assert.False(t, update(true, 300, ""))
		})
	}
}
