package router

import (
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTeamSubaccounts(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	oldLogin, oldEncryption, oldLimit := common.PasswordLoginEnabled, common.PasswordLoginEncryptionEnabled, common.CriticalRateLimitEnable
	common.PasswordLoginEnabled, common.PasswordLoginEncryptionEnabled, common.CriticalRateLimitEnable = true, false, false
	t.Cleanup(func() {
		common.PasswordLoginEnabled, common.PasswordLoginEncryptionEnabled, common.CriticalRateLimitEnable = oldLogin, oldEncryption, oldLimit
	})
	require.NoError(t, model.DB.AutoMigrate(&model.UserSession{}, &model.Team{}, &model.TeamMember{}, &model.UserAccessToken{}, &model.AuditLog{}, &model.AuthFlow{}, &model.TwoFA{}, &model.PasskeyCredential{}, &model.Option{}, &model.Task{}))
	engine := gin.New()
	SetApiRouter(engine)
	var info *relaycommon.RelayInfo
	engine.GET("/test-relay", middleware.TokenAuth(), func(c *gin.Context) {
		info = relaycommon.GenRelayInfoOpenAI(c, nil)
		c.Status(204)
	})
	ownerPassword, err := common.HashAccountPassword("owner-password")
	require.NoError(t, err)
	users := []model.User{{Username: "alice", Password: ownerPassword, AffCode: "a", Quota: 100}, {Username: "bob", AffCode: "b"}}
	require.NoError(t, model.DB.Create(&users).Error)
	owner, err := service.CreateLoginSession(users[0].Id, "password", "127.0.0.1", "team-test")
	require.NoError(t, err)
	identity, err := service.ParseAccessToken(owner.AccessToken)
	require.NoError(t, err)
	other, err := service.CreateLoginSession(users[1].Id, "password", "127.0.0.1", "team-test")
	require.NoError(t, err)
	request := func(token, method, path, body, proof string, status int, success bool) string {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Security-Proof", proof)
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, r)
		require.Equal(t, status, w.Code)
		if strings.HasPrefix(path, "/api/teams") {
			require.Contains(t, w.Header().Get("Cache-Control"), "no-store")
		}
		if path != "/test-relay" {
			var response struct {
				Success bool   `json:"success"`
				Message string `json:"message"`
			}
			require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
			require.Equal(t, success, response.Success, "%s %s", path, response.Message)
		}
		return w.Body.String()
	}
	request("", "GET", "/api/teams", "", "", 401, false)
	request(owner.AccessToken, "POST", "/api/teams", `{"name":" "}`, "", 200, false)
	var created struct{ Data model.Team }
	require.NoError(t, common.UnmarshalJsonStr(request(owner.AccessToken, "POST", "/api/teams", `{"name":" Alpha "}`, "", 200, true), &created))
	assert.Equal(t, "Alpha", created.Data.Name)
	id := created.Data.ID
	path := "/api/teams/" + strconv.Itoa(id)
	manage := path + "/subaccounts"
	proof := func(action model.TeamAction) string {
		t.Helper()
		action.TeamID = id
		payload, err := common.Marshal(action)
		require.NoError(t, err)
		verified, err := service.VerifySecurityInput(identity, service.VerificationInput{Scope: service.VerificationScopeTeamManage, Context: payload, Method: service.VerificationMethodPassword, Password: "owner-password"})
		require.NoError(t, err)
		return verified.ProofToken
	}
	// Pre-upgrade invitees retain their own wallets and no team permissions.
	require.NoError(t, model.DB.Create(&model.TeamMember{TeamID: id, UserID: users[1].Id, Role: "admin"}).Error)
	request(other.AccessToken, "GET", path, "", "", 403, false)
	legacy, err := model.GetUserCache(users[1].Id)
	require.NoError(t, err)
	assert.Zero(t, legacy.WalletOwnerID)
	request(owner.AccessToken, "PUT", path, `{"name":"Beta"}`, "", 200, true)
	makeChild := `{"action":"create","username":"worker","role":100,"quota":9999,"team_id":123}`
	request(owner.AccessToken, "POST", manage, makeChild, "", 403, false)
	p := proof(model.TeamAction{Action: "create", Username: "worker"})
	request(owner.AccessToken, "POST", manage, `{"action":"create","username":"different"}`, p, 403, false)
	var issued struct{ Data model.IssuedSubaccount }
	require.NoError(t, common.UnmarshalJsonStr(request(owner.AccessToken, "POST", manage, makeChild, p, 200, true), &issued))
	request(owner.AccessToken, "POST", manage, makeChild, p, 403, false)
	childID := issued.Data.UserID
	initial := issued.Data.Password
	require.Len(t, initial, 24)
	child, err := model.GetUserById(childID, true)
	require.NoError(t, err)
	assert.Zero(t, child.Quota)
	assert.Equal(t, common.RoleCommonUser, child.Role)
	assert.Equal(t, id, child.TeamID)
	assert.NotEqual(t, initial, child.Password)
	assert.True(t, common.ValidatePasswordAndHash(initial, child.Password))
	details := request(owner.AccessToken, "GET", path, "", "", 200, true)
	assert.Contains(t, details, "worker")
	assert.NotContains(t, details, "bob")
	var audits []model.AuditLog
	require.NoError(t, model.LOG_DB.Where("action = ?", "team.create").Find(&audits).Error)
	require.NotEmpty(t, audits)
	auditData, err := common.Marshal(audits)
	require.NoError(t, err)
	assert.NotContains(t, string(auditData), initial)
	assert.NotContains(t, string(auditData), p)
	assert.NotContains(t, details, initial)
	assert.NotContains(t, details, child.Password)
	_, err = service.CreateLoginSession(childID, "password", "", "")
	require.Error(t, err)
	login := func(password, next string, success bool) string {
		t.Helper()
		body, err := common.Marshal(map[string]string{"username": "worker", "password": password, "new_password": next})
		require.NoError(t, err)
		return request("", "POST", "/api/user/login", string(body), "", 200, success)
	}
	require.NoError(t, model.DB.Model(&model.TeamMember{}).Where("user_id = ?", childID).Update("initial_password_expires_at", 1).Error)
	login(initial, "replacement", false)
	uid := strconv.Itoa(childID)
	reissue := model.TeamAction{Action: "reissue", UserID: childID}
	reset := `{"action":"reissue","user_id":` + uid + `}`
	require.NoError(t, common.UnmarshalJsonStr(request(owner.AccessToken, "POST", manage, reset, proof(reissue), 200, true), &issued))
	login(initial, "replacement", false)
	initial = issued.Data.Password
	challenge := login(initial, "", true)
	assert.Contains(t, challenge, "require_password_change")
	assert.NotContains(t, challenge, "access_token")
	login(initial, initial, false)
	var signedIn struct{ Data service.AuthBundle }
	require.NoError(t, common.UnmarshalJsonStr(login(initial, "replacement", true), &signedIn))
	access := signedIn.Data.AccessToken
	require.NotEmpty(t, access)
	login(initial, "replacement", false)
	request(owner.AccessToken, "POST", manage, reset, proof(reissue), 403, false)
	request(access, "POST", "/api/teams", `{"name":"nested"}`, "", 403, false)
	request(access, "POST", "/api/user/topup", `{}`, "", 403, false)
	request(access, "POST", "/api/subscription/balance/pay", `{}`, "", 403, false)
	self := request(access, "GET", "/api/user/self", "", "", 200, true)
	assert.Contains(t, self, `"quota":100`)
	assert.Contains(t, self, `"is_subaccount":true`)

	request(access, "POST", "/api/token/", `{"user_id":1,"name":"worker key","group":"default","remain_quota":200,"expired_time":-1}`, "", 200, true)
	var token model.Token
	require.NoError(t, model.DB.Where("user_id = ?", childID).First(&token).Error)
	keyPath := "/api/token/" + strconv.Itoa(token.Id) + "/key"
	request(owner.AccessToken, "POST", keyPath, "", "", 200, false)
	assert.Contains(t, request(access, "POST", keyPath, "", "", 200, true), token.Key)
	// Exercise both signed Redis hits and database reads during pause/resume.
	server := miniredis.RunT(t)
	oldRedis, oldClient := common.RedisEnabled, common.RDB
	common.RDB = redis.NewClient(&redis.Options{Addr: server.Addr()})
	common.RedisEnabled = true
	t.Cleanup(func() { _ = common.RDB.Close(); common.RedisEnabled, common.RDB = oldRedis, oldClient })
	request("sk-"+token.Key, "GET", "/test-relay", "", "", 204, true)
	require.Equal(t, childID, info.UserId)
	require.Equal(t, users[0].Id, info.WalletUserID())
	info.UserSetting.BillingPreference = "subscription_only"
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/chat/completions", nil)
	session, apiErr := service.NewBillingSession(c, info, 80)
	require.Nil(t, apiErr)
	quota, err := model.GetUserQuota(users[0].Id, true)
	require.NoError(t, err)
	assert.Equal(t, 20, quota)
	_, apiErr = service.NewBillingSession(c, info, 21)
	require.NotNil(t, apiErr)
	require.NoError(t, session.Settle(60))
	info.ChannelMeta = &relaycommon.ChannelMeta{ChannelId: 1}
	task := model.InitTask("test", info)
	task.Quota = 60
	require.NoError(t, model.DB.Create(task).Error)
	var stored model.Task
	require.NoError(t, model.DB.First(&stored, task.ID).Error)
	require.NoError(t, model.DB.First(&token, token.Id).Error)
	assert.Equal(t, 140, token.RemainQuota)
	assert.Equal(t, 60, token.UsedQuota)
	disable := `{"action":"disable","user_id":` + uid + `}`
	request(other.AccessToken, "POST", manage, disable, "", 403, false)
	request(owner.AccessToken, "POST", manage, disable, "", 200, true)
	request(access, "GET", "/api/user/self", "", "", 401, false)
	request("sk-"+token.Key, "GET", "/test-relay", "", "", 403, false)
	enable := `{"action":"enable","user_id":` + uid + `}`
	request(owner.AccessToken, "POST", manage, enable, "", 403, false)
	request(owner.AccessToken, "POST", manage, enable, proof(model.TeamAction{Action: "enable", UserID: childID}), 200, true)
	request(access, "GET", "/api/user/self", "", "", 401, false)
	login("replacement", "", true)
	request("sk-"+token.Key, "GET", "/test-relay", "", "", 204, true)
	// Suspending the owner's site account must also prevent child requests,
	// including when both signed cache entries are warm.
	require.NoError(t, model.DB.Model(&users[0]).Update("status", common.UserStatusDisabled).Error)
	request("sk-"+token.Key, "GET", "/test-relay", "", "", 403, false)
	require.NoError(t, model.DB.Model(&users[0]).Update("status", common.UserStatusEnabled).Error)
	request(owner.AccessToken, "DELETE", path, "", proof(model.TeamAction{Action: "disband"}), 200, true)
	request("sk-"+token.Key, "GET", "/test-relay", "", "", 403, false)
	stored.Status = model.TaskStatusSuccess
	won, err := stored.CompleteWalletTask(model.TaskStatusNotStart, 70)
	require.NoError(t, err)
	require.True(t, won)
	quota, err = model.GetUserQuota(users[0].Id, true)
	require.NoError(t, err)
	assert.Equal(t, 30, quota)
	quota, err = model.GetUserQuota(childID, true)
	require.NoError(t, err)
	assert.Zero(t, quota)
}
