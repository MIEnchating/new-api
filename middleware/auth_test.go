package middleware

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/go-redis/redis/v8"
	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupDashboardAuthMiddlewareTest(t *testing.T) {
	t.Helper()
	previousDB := model.DB
	previousLogDB := model.LOG_DB
	previousType := common.MainDatabaseType()
	previousLogType := common.LogDatabaseType()
	previousMaster := common.IsMasterNode
	previousRedis := common.RedisEnabled
	previousSecret := common.SessionSecret
	t.Cleanup(func() {
		model.DB = previousDB
		model.LOG_DB = previousLogDB
		common.SetDatabaseTypes(previousType, previousLogType)
		common.IsMasterNode = previousMaster
		common.RedisEnabled = previousRedis
		common.SessionSecret = previousSecret
	})
	t.Setenv("LOG_SQL_DSN", "")
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.UserSession{}, &model.Token{}, &model.AuditLog{}, &model.UserAccessToken{}, &model.Option{}))
	model.DB = db
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	common.IsMasterNode = false
	common.RedisEnabled = false
	common.SessionSecret = "middleware-auth-test-secret"
	// Sharing the primary DB for logs also initializes dialect-specific column names.
	require.NoError(t, model.InitLogDB())
	require.NoError(t, model.EnsureLegacyAccessTokenRetireAt(time.Now().Unix()))
}

func TestTokenAuthReadOnlyWritesUserQuotaContext(t *testing.T) {
	setupDashboardAuthMiddlewareTest(t)
	redisServer := miniredis.RunT(t)
	previousRedisEnabled := common.RedisEnabled
	previousRDB := common.RDB
	common.RedisEnabled = true
	common.RDB = redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
	t.Cleanup(func() {
		common.RedisEnabled = previousRedisEnabled
		common.RDB = previousRDB
	})
	user := &model.User{
		Username: "readonly-usage-user", Password: "password-placeholder",
		Role: common.RoleCommonUser, Status: common.UserStatusEnabled,
		Group: "default", Quota: 12_500_000, AffCode: "readonly-usage-aff",
	}
	require.NoError(t, model.DB.Create(user).Error)
	token := &model.Token{
		UserId: user.Id, Key: "readonlyusagekey", Name: "readonly-usage-key",
		Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true,
	}
	require.NoError(t, model.DB.Create(token).Error)
	_, err := model.GetTokenByKey(token.Key, true)
	require.NoError(t, err)

	router := gin.New()
	router.GET("/api/usage/token/", TokenAuthReadOnly(), func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"user_id": c.GetInt("id"),
			"quota":   common.GetContextKeyInt(c, constant.ContextKeyUserQuota),
		})
	})
	request := httptest.NewRequest(http.MethodGet, "/api/usage/token/", nil)
	request.Header.Set("Authorization", "Bearer sk-"+token.Key)
	response := httptest.NewRecorder()

	router.ServeHTTP(response, request)

	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	var body struct {
		UserID int `json:"user_id"`
		Quota  int `json:"quota"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &body))
	assert.Equal(t, user.Id, body.UserID)
	assert.Equal(t, user.Quota, body.Quota)
}

func TestTokenAuthRestoresConfiguredGroupRoutesWhenOwnGroupIsHidden(t *testing.T) {
	setupDashboardAuthMiddlewareTest(t)
	redisServer := miniredis.RunT(t)
	previousRedisEnabled := common.RedisEnabled
	previousRDB := common.RDB
	common.RedisEnabled = true
	common.RDB = redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
	t.Cleanup(func() {
		common.RedisEnabled = previousRedisEnabled
		common.RDB = previousRDB
	})
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalGroupRatios := ratio_setting.GroupRatio2JSONString()
	originalAliases := common.GetGroupAliases()
	specialGroups := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup
	originalSpecialGroups := specialGroups.ReadAll()
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalGroupRatios))
		require.NoError(t, common.SetGroupAliases(originalAliases))
		specialGroups.Clear()
		specialGroups.AddAll(originalSpecialGroups)
	})

	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"codex-pro":"Codex Pro"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"codex-pro":0.14,"vue源码分组":1}`))
	specialGroups.Clear()
	specialGroups.Set("vue源码分组", map[string]string{"-:vue源码分组": "hidden"})

	user := &model.User{
		Username: "route-group-user", Password: "password-placeholder",
		Role: common.RoleCommonUser, Status: common.UserStatusEnabled,
		Group: "vue源码分组", Quota: 1000, AffCode: "route-group-user-aff",
	}
	require.NoError(t, model.DB.Create(user).Error)

	routeConfig := `[{"group":"codex-pro","priority":10,"cooldown_seconds":60}]`
	routeToken := &model.Token{
		UserId: user.Id, Key: "routegroupkey", Name: "route-pro",
		Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true,
		GroupRouteConfig: routeConfig, GroupRouteSticky: true,
	}
	fixedToken := &model.Token{
		UserId: user.Id, Key: "fixedgroupkey", Name: "fixed-pro",
		Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true,
		Group: "codex-pro",
	}
	require.NoError(t, model.DB.Create(routeToken).Error)
	require.NoError(t, model.DB.Create(fixedToken).Error)
	for _, token := range []*model.Token{routeToken, fixedToken} {
		_, err := model.GetTokenByKey(token.Key, true)
		require.NoError(t, err)
	}
	const callbackName = "test:group-route-token-cache-hit"
	require.NoError(t, model.DB.Callback().Query().Before("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table == "tokens" {
			tx.AddError(errors.New("token database reads must not be needed for a valid cache hit"))
		}
	}))
	t.Cleanup(func() { model.DB.Callback().Query().Remove(callbackName) })

	assertTokenGroup := func(key string, expectRoutes, websocket bool) {
		t.Helper()
		var usingGroup string
		var routes []model.TokenGroupRoute
		var sticky bool
		router := gin.New()
		method := http.MethodPost
		if websocket {
			method = http.MethodGet
		}
		router.Handle(method, "/v1/responses", TokenAuth(), func(c *gin.Context) {
			usingGroup = common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
			routes, _ = common.GetContextKeyType[[]model.TokenGroupRoute](c, constant.ContextKeyTokenGroupRoutes)
			sticky = common.GetContextKeyBool(c, constant.ContextKeyTokenGroupRouteSticky)
			c.Status(http.StatusNoContent)
		})
		request := httptest.NewRequest(method, "/v1/responses", nil)
		if websocket {
			request.Header.Set("Sec-WebSocket-Protocol", "responses, openai-insecure-api-key.sk-"+key)
		} else {
			request.Header.Set("Authorization", "Bearer sk-"+key)
		}
		response := httptest.NewRecorder()

		router.ServeHTTP(response, request)

		require.Equal(t, http.StatusNoContent, response.Code, response.Body.String())
		assert.Equal(t, "codex-pro", usingGroup)
		if expectRoutes {
			require.Len(t, routes, 1)
			assert.Equal(t, "codex-pro", routes[0].Group)
			assert.True(t, sticky)
		} else {
			assert.Empty(t, routes)
			assert.False(t, sticky)
		}
	}

	assertTokenGroup(fixedToken.Key, false, false)
	assertTokenGroup(routeToken.Key, true, false)
	assertTokenGroup(fixedToken.Key, false, true)
	assertTokenGroup(routeToken.Key, true, true)

	// Existing HTTP and WebSocket credentials can keep their old group while
	// settings have switched names, without replacing or weakening the token.
	require.NoError(t, common.SetGroupAliases(map[string]string{"codex-pro": "codex-renamed"}))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"codex-renamed":"Codex Pro"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"codex-renamed":0.14,"vue源码分组":1}`))
	assertTokenGroup(fixedToken.Key, false, false)
	assertTokenGroup(routeToken.Key, true, false)
	assertTokenGroup(fixedToken.Key, false, true)
	assertTokenGroup(routeToken.Key, true, true)

	specialGroups.Set(user.Group, map[string]string{"-:codex-renamed": "hidden"})
	router := gin.New()
	router.GET("/v1/responses", TokenAuth(), func(c *gin.Context) {
		t.Error("WebSocket credentials must not bypass group authorization")
		c.Status(http.StatusNoContent)
	})
	request := httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
	request.Header.Set("Sec-WebSocket-Protocol", "responses, openai-insecure-api-key.sk-"+routeToken.Key)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	assert.Equal(t, http.StatusForbidden, response.Code, response.Body.String())
}

func issueExpiredDashboardAccessToken(t *testing.T, identity service.AuthIdentity) string {
	t.Helper()
	claims := jwt.MapClaims{
		"iss":       "new-api",
		"aud":       []string{"new-api-dashboard"},
		"sub":       fmt.Sprintf("%d", identity.UserID),
		"token_use": "access",
		"sid":       identity.SessionID,
		"uv":        identity.UserAuthVersion,
		"sv":        identity.SessionVersion,
		"exp":       time.Now().Add(-time.Minute).Unix(),
		"nbf":       time.Now().Add(-2 * time.Minute).Unix(),
		"iat":       time.Now().Add(-2 * time.Minute).Unix(),
	}
	mac := hmac.New(sha256.New, []byte(common.SessionSecret))
	_, err := mac.Write([]byte("new-api/auth/access/v1"))
	require.NoError(t, err)
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(mac.Sum(nil))
	require.NoError(t, err)
	return token
}

func tamperDashboardToken(token string) string {
	tamperAt := len(token) - 2
	replacement := "x"
	if token[tamperAt] == 'x' {
		replacement = "y"
	}
	return token[:tamperAt] + replacement + token[tamperAt+1:]
}

func createMiddlewarePATUser(t *testing.T, username, token string) *model.User {
	t.Helper()
	user := &model.User{
		Username: username, Password: "password-placeholder", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, Group: "default", AccessToken: &token, AuthVersion: 1,
		AffCode: "middleware-aff-" + username,
	}
	require.NoError(t, model.DB.Create(user).Error)
	return user
}

// Read-only API key routes (/api/usage/token, /api/log/token) are called by
// scripts, not the web console, so their errors are translated by the backend
// in the language the request asks for.
func TestTokenAuthReadOnlyTranslatesErrors(t *testing.T) {
	require.NoError(t, i18n.Init())
	for _, tc := range []struct {
		acceptLanguage string
		want           string
	}{
		{"zh-CN", "未提供令牌"},
		{"en-US", "Token not provided"},
	} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/log/token", nil)
		c.Request.Header.Set("Accept-Language", tc.acceptLanguage)
		TokenAuthReadOnly()(c)
		assert.True(t, c.IsAborted(), tc.acceptLanguage)
		assert.Equal(t, http.StatusUnauthorized, recorder.Code, tc.acceptLanguage)
		assert.JSONEq(t, `{"success":false,"message":"`+tc.want+`"}`, recorder.Body.String(), tc.acceptLanguage)
	}
}

func TestUserAuthAllowsOpaqueDottedPAT(t *testing.T) {
	setupDashboardAuthMiddlewareTest(t)
	user := createMiddlewarePATUser(t, "dotted-pat-user", "opaque.key.with-dots")
	router := gin.New()
	router.GET("/protected", UserAuth(), func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"id": c.GetInt("id")})
	})
	request := httptest.NewRequest(http.MethodGet, "/protected", nil)
	request.Header.Set("Authorization", "Bearer opaque.key.with-dots")
	response := httptest.NewRecorder()

	router.ServeHTTP(response, request)

	assert.Equal(t, http.StatusOK, response.Code)
	var body struct {
		ID int `json:"id"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &body))
	assert.Equal(t, user.Id, body.ID)
}

func TestUserAuthNeverFallsBackForRecognizedInvalidInternalJWT(t *testing.T) {
	setupDashboardAuthMiddlewareTest(t)
	identity := service.AuthIdentity{UserID: 42, SessionID: "session-42", UserAuthVersion: 1, SessionVersion: 1}
	token, _, err := service.IssueAccessToken(identity)
	require.NoError(t, err)
	tampered := tamperDashboardToken(token)
	createMiddlewarePATUser(t, "jwt-fallback-user", tampered)
	router := gin.New()
	router.GET("/protected", UserAuth(), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})
	request := httptest.NewRequest(http.MethodGet, "/protected", nil)
	request.Header.Set("Authorization", "Bearer "+tampered)
	response := httptest.NewRecorder()

	router.ServeHTTP(response, request)

	assert.Equal(t, http.StatusUnauthorized, response.Code)
	assert.Contains(t, response.Body.String(), "AUTH_UNAUTHORIZED")
}

func TestDashboardAuthRejectsRedisRoleTampering(t *testing.T) {
	for _, role := range []int{common.RoleCommonUser, common.RoleAdminUser, common.RoleRootUser} {
		t.Run(fmt.Sprintf("role_%d", role), func(t *testing.T) {
			setupDashboardAuthMiddlewareTest(t)
			gin.SetMode(gin.TestMode)
			_, redisClient := useRateLimitMiniRedis(t)
			legacy := "cache-integrity-legacy"
			user := createMiddlewarePATUser(t, "cache-integrity", legacy)
			require.NoError(t, model.DB.Model(user).Update("role", role).Error)
			bundle, err := service.CreateLoginSession(user.Id, "password", "127.0.0.1", "cache-integrity-test")
			require.NoError(t, err)
			pat, _ := createMiddlewareScopedToken(t, user.Id, 0, "profile:read", "user:read")

			router := gin.New()
			router.GET("/api/perf-metrics", RootAuth(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
			router.GET("/api/user/", AdminAuth(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
			showIdentity := func(c *gin.Context) {
				c.JSON(http.StatusOK, gin.H{"id": c.GetInt("id"), "role": c.GetInt("role")})
			}
			router.GET("/api/user/self", UserAuth(), showIdentity)
			router.GET("/api/pricing", TryUserAuth(), showIdentity)
			rootStatus, adminStatus := http.StatusForbidden, http.StatusForbidden
			if role == common.RoleRootUser {
				rootStatus = http.StatusNoContent
			}
			if role >= common.RoleAdminUser {
				adminStatus = http.StatusNoContent
			}
			for _, credential := range []struct{ name, raw string }{
				{name: "login JWT", raw: bundle.AccessToken},
				{name: "scoped PAT", raw: pat},
				{name: "legacy token", raw: legacy},
			} {
				t.Run(credential.name, func(t *testing.T) {
					cacheKey := fmt.Sprintf("user:%d", user.Id)
					require.NoError(t, redisClient.HSet(t.Context(), cacheKey, "Role", role).Err())
					response := middlewareBearerRequest(router, "/api/perf-metrics", credential.raw)
					require.Equal(t, rootStatus, response.Code, response.Body.String())
					response = middlewareBearerRequest(router, "/api/user/", credential.raw)
					require.Equal(t, adminStatus, response.Code, response.Body.String())

					require.NoError(t, redisClient.HSet(t.Context(), cacheKey, "Role", common.RoleRootUser).Err())
					response = middlewareBearerRequest(router, "/api/perf-metrics", credential.raw)
					assert.Equal(t, rootStatus, response.Code, response.Body.String())
					response = middlewareBearerRequest(router, "/api/user/", credential.raw)
					assert.Equal(t, adminStatus, response.Code, response.Body.String())
					for _, path := range []string{"/api/user/self", "/api/pricing"} {
						response = middlewareBearerRequest(router, path, credential.raw)
						require.Equal(t, http.StatusOK, response.Code, response.Body.String())
						var body struct {
							ID   int `json:"id"`
							Role int `json:"role"`
						}
						require.NoError(t, common.Unmarshal(response.Body.Bytes(), &body))
						assert.Equal(t, user.Id, body.ID, path)
						assert.Equal(t, role, body.Role, path)
					}
				})
			}
			stored, err := model.GetUserById(user.Id, false)
			require.NoError(t, err)
			assert.Equal(t, role, stored.Role)
			if role == common.RoleCommonUser {
				const callbackName = "test:dashboard-auth-user-read-failure"
				require.NoError(t, model.DB.Callback().Query().Before("gorm:query").Register(callbackName, func(tx *gorm.DB) {
					if tx.Statement.Table == "users" {
						tx.AddError(errors.New("forced user database read failure"))
					}
				}))
				t.Cleanup(func() { model.DB.Callback().Query().Remove(callbackName) })
				response := middlewareBearerRequest(router, "/api/user/self", bundle.AccessToken)
				assert.Equal(t, http.StatusOK, response.Code, "a valid cache hit must not query the user table")
				require.NoError(t, redisClient.HSet(t.Context(), fmt.Sprintf("user:%d", user.Id), "CacheMAC", "tampered", "Role", common.RoleRootUser).Err())
				response = middlewareBearerRequest(router, "/api/perf-metrics", bundle.AccessToken)
				assert.Equal(t, http.StatusInternalServerError, response.Code, response.Body.String())
				assert.Contains(t, response.Body.String(), "AUTH_INTERNAL_ERROR")
			}
		})
	}
}

func TestTryUserAuthCredentialClassification(t *testing.T) {
	setupDashboardAuthMiddlewareTest(t)
	gin.SetMode(gin.TestMode)

	patUser := createMiddlewarePATUser(t, "optional-pat-user", "optional.pat.with-dots")
	internalUser := createMiddlewarePATUser(t, "optional-session-user", "unrelated-pat")
	scopedPAT, _ := createMiddlewareScopedToken(t, patUser.Id, 0, "profile:read")
	now := time.Now().Unix()
	session := &model.UserSession{
		SID:             "optional-auth-session",
		UserID:          internalUser.Id,
		Version:         1,
		UserAuthVersion: internalUser.AuthVersion,
		Status:          model.UserSessionStatusActive,
		RefreshHash:     "refresh-hash",
		LoginMethod:     "password",
		LastActiveAt:    now,
		ExpiresAt:       now + 3600,
	}
	require.NoError(t, model.CreateUserSession(session))
	identity := service.AuthIdentity{
		UserID:          internalUser.Id,
		SessionID:       session.SID,
		UserAuthVersion: session.UserAuthVersion,
		SessionVersion:  session.Version,
	}
	accessToken, _, err := service.IssueAccessToken(identity)
	require.NoError(t, err)
	require.NoError(t, model.DB.AutoMigrate(&model.AuthFlow{}))
	binding, err := service.BindVerificationOperation(service.VerificationOperation{Scope: "channel.key.read", Context: []byte(`{"channel_id":123}`)})
	require.NoError(t, err)
	securityProof, _, err := service.IssueSecurityProof(identity, "2fa", binding)
	require.NoError(t, err)
	externalToken, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"iss": "external-issuer",
		"aud": "external-audience",
		"exp": time.Now().Add(time.Minute).Unix(),
	}).SignedString([]byte("external-secret"))
	require.NoError(t, err)

	router := gin.New()
	router.GET("/optional", TryUserAuth(), func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"id":               c.GetInt("id"),
			"use_access_token": c.GetBool("use_access_token"),
		})
	})

	tests := []struct {
		name          string
		token         string
		wantStatus    int
		wantUserID    int
		wantPAT       bool
		wantErrorCode string
	}{
		{name: "no authorization header", wantStatus: http.StatusOK},
		{name: "opaque unmatched credential", token: "opaque-relay-key", wantStatus: http.StatusOK},
		{name: "dotted unmatched credential", token: "ordinary.key.with-dots", wantStatus: http.StatusOK},
		{name: "third party jwt", token: externalToken, wantStatus: http.StatusOK},
		{name: "valid pat", token: "optional.pat.with-dots", wantStatus: http.StatusOK, wantUserID: patUser.Id, wantPAT: true},
		{name: "scoped pat outside its grant stays anonymous", token: scopedPAT, wantStatus: http.StatusOK},
		{name: "valid internal access jwt", token: accessToken, wantStatus: http.StatusOK, wantUserID: internalUser.Id},
		{name: "expired internal access jwt", token: issueExpiredDashboardAccessToken(t, identity), wantStatus: http.StatusUnauthorized, wantErrorCode: "AUTH_TOKEN_EXPIRED"},
		{name: "tampered internal access jwt", token: tamperDashboardToken(accessToken), wantStatus: http.StatusUnauthorized, wantErrorCode: "AUTH_UNAUTHORIZED"},
		{name: "security proof used as access", token: securityProof, wantStatus: http.StatusUnauthorized, wantErrorCode: "AUTH_UNAUTHORIZED"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, "/optional", nil)
			if test.token != "" {
				request.Header.Set("Authorization", "Bearer "+test.token)
			}
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			assert.Equal(t, test.wantStatus, response.Code)
			if test.wantErrorCode != "" {
				assert.Contains(t, response.Body.String(), test.wantErrorCode)
				return
			}
			var body struct {
				ID             int  `json:"id"`
				UseAccessToken bool `json:"use_access_token"`
			}
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &body))
			assert.Equal(t, test.wantUserID, body.ID)
			assert.Equal(t, test.wantPAT, body.UseAccessToken)
		})
	}

	requiredRouter := gin.New()
	requiredRouter.GET("/required", UserAuth(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	requiredRequest := httptest.NewRequest(http.MethodGet, "/required", nil)
	requiredRequest.Header.Set("Authorization", "Bearer ordinary-unmatched-key")
	requiredResponse := httptest.NewRecorder()
	requiredRouter.ServeHTTP(requiredResponse, requiredRequest)
	assert.Equal(t, http.StatusUnauthorized, requiredResponse.Code, "required dashboard authentication must not adopt optional-auth fallback semantics")

	var patUserQueries int
	forcedCacheError := errors.New("forced PAT user cache lookup failure")
	const callbackName = "test:optional-auth-pat-user-cache-failure"
	require.NoError(t, model.DB.Callback().Query().Before("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table != "users" {
			return
		}
		patUserQueries++
		if patUserQueries == 2 {
			tx.AddError(forcedCacheError)
		}
	}))
	cacheFailureRequest := httptest.NewRequest(http.MethodGet, "/optional", nil)
	cacheFailureRequest.Header.Set("Authorization", "Bearer optional.pat.with-dots")
	cacheFailureResponse := httptest.NewRecorder()
	router.ServeHTTP(cacheFailureResponse, cacheFailureRequest)
	model.DB.Callback().Query().Remove(callbackName)
	assert.Equal(t, http.StatusInternalServerError, cacheFailureResponse.Code)
	assert.Contains(t, cacheFailureResponse.Body.String(), "AUTH_INTERNAL_ERROR")

	sqlDB, err := model.DB.DB()
	require.NoError(t, err)
	require.NoError(t, sqlDB.Close())
	databaseFailureRequest := httptest.NewRequest(http.MethodGet, "/optional", nil)
	databaseFailureRequest.Header.Set("Authorization", "Bearer database-failure-key")
	databaseFailureResponse := httptest.NewRecorder()
	router.ServeHTTP(databaseFailureResponse, databaseFailureRequest)
	assert.Equal(t, http.StatusInternalServerError, databaseFailureResponse.Code)
	assert.Contains(t, databaseFailureResponse.Body.String(), "AUTH_INTERNAL_ERROR")
}

// Self-deleting an account soft-deletes the user but leaves its API keys in
// place; those keys must be rejected as invalid, not as a database failure,
// including when Redis still held the owner from an earlier request.
func TestTokenAuthRejectsKeysOfDeletedUser(t *testing.T) {
	require.NoError(t, i18n.Init())
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.GET("/v1/chat/completions", TokenAuth(), func(c *gin.Context) { c.Status(http.StatusOK) })
	router.GET("/api/usage/token", TokenAuthReadOnly(), func(c *gin.Context) { c.Status(http.StatusOK) })
	request := func(path, key string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer sk-"+key)
		req.Header.Set("Accept-Language", "zh-CN")
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		return response
	}

	for _, redisEnabled := range []bool{false, true} {
		t.Run(fmt.Sprintf("redis=%t", redisEnabled), func(t *testing.T) {
			setupDashboardAuthMiddlewareTest(t)
			if redisEnabled {
				useRateLimitMiniRedis(t)
			}
			require.NoError(t, model.DB.AutoMigrate(&model.Token{}, &model.Team{}, &model.TeamMember{}))
			t.Setenv("LOG_SQL_DSN", "")
			// Shares the main database and initializes its quoted column names,
			// which the API key lookup needs.
			require.NoError(t, model.InitLogDB())
			user := createMiddlewarePATUser(t, "deleted-key-owner", "deleted-key-owner-pat")
			key := "deletedownerkey0123456789abcdefghijklmnopqrstuvwx"
			require.NoError(t, model.DB.Create(&model.Token{
				UserId: user.Id, Key: key, Name: "owner key", Status: common.TokenStatusEnabled,
				ExpiredTime: -1, UnlimitedQuota: true,
			}).Error)

			// A failed owner lookup must remain a server error, rather than being
			// mistaken for the deleted-owner case, on both authentication paths.
			const callbackName = "test:api-key-owner-lookup-failure"
			require.NoError(t, model.DB.Callback().Query().Before("gorm:query").Register(callbackName, func(tx *gorm.DB) {
				if tx.Statement.Table == "users" {
					tx.AddError(errors.New("forced API key owner lookup failure"))
				}
			}))
			for _, path := range []string{"/v1/chat/completions", "/api/usage/token"} {
				response := request(path, key)
				assert.Equal(t, http.StatusInternalServerError, response.Code, path)
				assert.NotContains(t, response.Body.String(), "forced API key owner lookup failure", path)
			}
			require.NoError(t, model.DB.Callback().Query().Remove(callbackName))

			for _, path := range []string{"/v1/chat/completions", "/api/usage/token"} {
				assert.Equal(t, http.StatusOK, request(path, key).Code, path)
			}
			_, err := model.DeleteUserById(user.Id)
			require.NoError(t, err)
			for _, path := range []string{"/v1/chat/completions", "/api/usage/token"} {
				response := request(path, key)
				assert.Equal(t, http.StatusUnauthorized, response.Code, path)
				assert.Contains(t, response.Body.String(), `"message":"无效的令牌`, path)
			}
		})
	}
}

func createMiddlewareScopedToken(t *testing.T, userID int, expiresAt int64, scopes ...string) (string, *model.UserAccessToken) {
	t.Helper()
	suffix, err := common.GenerateRandomCharsKey(43)
	require.NoError(t, err)
	raw := model.AccessTokenPrefix + suffix
	token := &model.UserAccessToken{Name: "middleware token", TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw), ExpiresAt: expiresAt}
	require.NoError(t, token.SetScopes(scopes))
	require.NoError(t, model.CreateUserAccessToken(userID, token, service.AccessTokenMaxPerUser))
	return raw, token
}

func middlewareBearerRequest(router *gin.Engine, path, token string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodGet, path, nil)
	request.Header.Set("Authorization", "Bearer "+token)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	return response
}

func TestUserAuthAppliesAccessTokenRouteRules(t *testing.T) {
	setupDashboardAuthMiddlewareTest(t)
	gin.SetMode(gin.TestMode)
	wasMaster := common.IsMasterNode
	common.IsMasterNode = true
	t.Cleanup(func() { common.IsMasterNode = wasMaster })
	require.NoError(t, model.DB.AutoMigrate(&model.CasbinRule{}, &model.AuthzRole{}))
	require.NoError(t, authz.Init(model.DB))
	// The channel router declares this rule when it registers the route.
	DeclareAccessTokenPermissionRoute(http.MethodGet, "/api/channel/", authz.ChannelRead)

	legacy := "middleware-legacy-token"
	admin := createMiddlewarePATUser(t, "route-rule-admin", legacy)
	require.NoError(t, model.DB.Model(admin).Update("role", common.RoleAdminUser).Error)
	profile, _ := createMiddlewareScopedToken(t, admin.Id, 0, "profile:read")
	channel, _ := createMiddlewareScopedToken(t, admin.Id, time.Now().Unix()+3600, "channel:read")
	expired, _ := createMiddlewareScopedToken(t, admin.Id, time.Now().Unix()-1, "profile:read")
	keyReader, _ := createMiddlewareScopedToken(t, admin.Id, 0, "api_key:read")
	keyWriter, _ := createMiddlewareScopedToken(t, admin.Id, 0, "api_key:write")
	keyRevealer, _ := createMiddlewareScopedToken(t, admin.Id, 0, "api_key:reveal")
	monitor, _ := createMiddlewareScopedToken(t, admin.Id, 0, "monitor:write")
	wallet, _ := createMiddlewareScopedToken(t, admin.Id, 0, "wallet:read")
	walletWriter, _ := createMiddlewareScopedToken(t, admin.Id, 0, "wallet:write")
	billingReader, _ := createMiddlewareScopedToken(t, admin.Id, 0, "billing:read")
	billingWriter, _ := createMiddlewareScopedToken(t, admin.Id, 0, "billing:write")
	_, err := service.NormalizeAccessTokenScopes(admin.Id, common.RoleAdminUser, []string{"monitor:write"})
	require.NoError(t, err)
	_, err = service.NormalizeAccessTokenScopes(admin.Id, common.RoleCommonUser, []string{"monitor:write"})
	require.ErrorIs(t, err, service.ErrAccessTokenScopeForbidden)

	ok := func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"id": c.GetInt("id")}) }
	router := gin.New()
	router.GET("/api/user/self", UserAuth(), ok)
	router.GET("/api/user/access_tokens", UserAuth(), ok)
	router.GET("/api/undeclared", UserAuth(), ok)
	router.GET("/api/channel/", AdminAuth(), RequirePermission(authz.ChannelRead), ok)
	router.GET("/api/pricing", TryUserAuth(), ok)
	router.GET("/api/token/group-metrics", UserAuth(), ok)
	router.GET("/api/token/:id/route/status", UserAuth(), ok)
	router.PUT("/api/token/:id/route", UserAuth(), ok)
	router.POST("/api/token/batch/keys", UserAuth(), ok)
	router.PUT("/api/status-monitor/cache/baseline", AdminAuth(), ok)
	router.GET("/api/user/billing/self", UserAuth(), ok)
	router.GET("/api/user/invoices/settings", UserAuth(), ok)
	router.PUT("/api/user/invoices/settings", AdminAuth(), ok)
	router.GET("/api/user/invoices/templates", UserAuth(), ok)
	router.POST("/api/user/invoices/templates", UserAuth(), ok)
	router.PUT("/api/user/invoices/templates/:template_id", UserAuth(), ok)
	router.DELETE("/api/user/invoices/templates/:template_id", UserAuth(), ok)
	router.GET("/api/user/invoices/self", UserAuth(), ok)
	router.GET("/api/user/invoices/eligible", UserAuth(), ok)
	router.POST("/api/user/invoices", UserAuth(), ok)
	router.POST("/api/user/invoices/:id/withdraw", UserAuth(), ok)
	router.GET("/api/user/invoices/:id/file", UserAuth(), ok)
	router.POST("/api/user/invoices/:id/email", UserAuth(), ok)
	router.GET("/api/user/invoices", AdminAuth(), ok)
	router.GET("/api/user/invoices/notifications", AdminAuth(), ok)
	router.PUT("/api/user/invoices/notifications", AdminAuth(), ok)
	router.POST("/api/user/invoices/:id/file", AdminAuth(), ok)
	router.GET("/api/user/invoices/email-templates", AdminAuth(), ok)
	router.PUT("/api/user/invoices/email-templates", AdminAuth(), ok)
	router.POST("/api/user/invoices/email-templates/preview", AdminAuth(), ok)
	router.PUT("/api/user/invoices/:id", AdminAuth(), ok)
	router.POST("/api/user/lottery/draw", UserAuth(), ok)
	router.POST("/api/sso/chatgpt2api/authorize", UserAuth(), ok)

	for _, test := range []struct {
		name, method, path, token, code, reason string
		status                                  int
	}{
		{name: "granted scope on a never expiring token", path: "/api/user/self", token: profile, status: http.StatusOK},
		{name: "missing scope", path: "/api/user/self", token: channel, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "undeclared route", path: "/api/undeclared", token: profile, status: http.StatusForbidden, code: "ACCESS_TOKEN_ROUTE_UNDECLARED", reason: "route_undeclared"},
		{name: "session route", path: "/api/user/access_tokens", token: profile, status: http.StatusForbidden, code: "AUTH_SESSION_REQUIRED", reason: "session_required"},
		{name: "permission route with its scope", path: "/api/channel/", token: channel, status: http.StatusOK},
		{name: "permission route without its scope", path: "/api/channel/", token: profile, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "expired token", path: "/api/user/self", token: expired, status: http.StatusUnauthorized, code: "ACCESS_TOKEN_EXPIRED", reason: "expired"},
		{name: "legacy token before the deadline", path: "/api/user/self", token: legacy, status: http.StatusOK},
		{name: "legacy token on a session route", path: "/api/user/access_tokens", token: legacy, status: http.StatusForbidden, code: "AUTH_SESSION_REQUIRED", reason: "session_required"},
		{name: "read token routing status", path: "/api/token/1/route/status", token: keyReader, status: http.StatusOK},
		{name: "read token group metrics", path: "/api/token/group-metrics", token: keyReader, status: http.StatusOK},
		{name: "profile cannot read token group metrics", path: "/api/token/group-metrics", token: profile, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "expired token cannot read group metrics", path: "/api/token/group-metrics", token: expired, status: http.StatusUnauthorized, code: "ACCESS_TOKEN_EXPIRED", reason: "expired"},
		{name: "read scope cannot change routing", method: http.MethodPut, path: "/api/token/1/route", token: keyReader, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "write token routing", method: http.MethodPut, path: "/api/token/1/route", token: keyWriter, status: http.StatusOK},
		{name: "read scope cannot reveal batch keys", method: http.MethodPost, path: "/api/token/batch/keys", token: keyReader, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "write scope cannot reveal batch keys", method: http.MethodPost, path: "/api/token/batch/keys", token: keyWriter, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "reveal scope can reveal batch keys", method: http.MethodPost, path: "/api/token/batch/keys", token: keyRevealer, status: http.StatusOK},
		{name: "admin changes monitoring baseline", method: http.MethodPut, path: "/api/status-monitor/cache/baseline", token: monitor, status: http.StatusOK},
		{name: "unrelated scope cannot change monitoring", method: http.MethodPut, path: "/api/status-monitor/cache/baseline", token: profile, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "read personal billing", path: "/api/user/billing/self", token: wallet, status: http.StatusOK},
		{name: "read personal invoices", path: "/api/user/invoices/self", token: wallet, status: http.StatusOK},
		{name: "read personal invoice templates", path: "/api/user/invoices/templates", token: wallet, status: http.StatusOK},
		{name: "profile cannot read personal invoice templates", path: "/api/user/invoices/templates", token: profile, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "create personal invoice template", method: http.MethodPost, path: "/api/user/invoices/templates", token: walletWriter, status: http.StatusOK},
		{name: "read wallet cannot create invoice template", method: http.MethodPost, path: "/api/user/invoices/templates", token: wallet, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "update personal invoice template", method: http.MethodPut, path: "/api/user/invoices/templates/4", token: walletWriter, status: http.StatusOK},
		{name: "read wallet cannot update invoice template", method: http.MethodPut, path: "/api/user/invoices/templates/4", token: wallet, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "delete personal invoice template", method: http.MethodDelete, path: "/api/user/invoices/templates/4", token: walletWriter, status: http.StatusOK},
		{name: "read wallet cannot delete invoice template", method: http.MethodDelete, path: "/api/user/invoices/templates/4", token: wallet, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "expired token cannot create invoice template", method: http.MethodPost, path: "/api/user/invoices/templates", token: expired, status: http.StatusUnauthorized, code: "ACCESS_TOKEN_EXPIRED", reason: "expired"},
		{name: "read eligible invoice orders", path: "/api/user/invoices/eligible", token: wallet, status: http.StatusOK},
		{name: "profile cannot read invoices", path: "/api/user/invoices/self", token: profile, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "profile cannot read eligible orders", path: "/api/user/invoices/eligible", token: profile, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "apply for invoice", method: http.MethodPost, path: "/api/user/invoices", token: walletWriter, status: http.StatusOK},
		{name: "read wallet cannot apply for invoice", method: http.MethodPost, path: "/api/user/invoices", token: wallet, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "withdraw own invoice", method: http.MethodPost, path: "/api/user/invoices/4/withdraw", token: walletWriter, status: http.StatusOK},
		{name: "read wallet cannot withdraw invoice", method: http.MethodPost, path: "/api/user/invoices/4/withdraw", token: wallet, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "download own issued invoice", method: http.MethodGet, path: "/api/user/invoices/4/file", token: wallet, status: http.StatusOK},
		{name: "profile cannot download invoice", method: http.MethodGet, path: "/api/user/invoices/4/file", token: profile, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "email own invoice", method: http.MethodPost, path: "/api/user/invoices/4/email", token: walletWriter, status: http.StatusOK},
		{name: "read wallet cannot email invoice", method: http.MethodPost, path: "/api/user/invoices/4/email", token: wallet, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},

		{name: "wallet reads invoice minimum", path: "/api/user/invoices/settings", token: wallet, status: http.StatusOK},
		{name: "admin changes invoice minimum", method: http.MethodPut, path: "/api/user/invoices/settings", token: billingWriter, status: http.StatusOK},
		{name: "wallet cannot change invoice minimum", method: http.MethodPut, path: "/api/user/invoices/settings", token: walletWriter, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "billing read cannot change invoice minimum", method: http.MethodPut, path: "/api/user/invoices/settings", token: billingReader, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "admin reads invoice templates", path: "/api/user/invoices/email-templates", token: billingReader, status: http.StatusOK},
		{name: "admin previews invoice templates", method: http.MethodPost, path: "/api/user/invoices/email-templates/preview", token: billingReader, status: http.StatusOK},
		{name: "admin saves invoice templates", method: http.MethodPut, path: "/api/user/invoices/email-templates", token: billingWriter, status: http.StatusOK},
		{name: "read billing cannot save templates", method: http.MethodPut, path: "/api/user/invoices/email-templates", token: billingReader, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "wallet cannot read templates", path: "/api/user/invoices/email-templates", token: wallet, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "admin reads all invoices", path: "/api/user/invoices", token: billingReader, status: http.StatusOK},
		{name: "wallet cannot read all invoices", path: "/api/user/invoices", token: wallet, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "admin reads invoice notification recipients", path: "/api/user/invoices/notifications", token: billingReader, status: http.StatusOK},
		{name: "billing read cannot edit invoice recipients", method: http.MethodPut, path: "/api/user/invoices/notifications", token: billingReader, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "admin edits invoice notification recipients", method: http.MethodPut, path: "/api/user/invoices/notifications", token: billingWriter, status: http.StatusOK},
		{name: "admin uploads issued invoice", method: http.MethodPost, path: "/api/user/invoices/4/file", token: billingWriter, status: http.StatusOK},
		{name: "billing read cannot upload invoice", method: http.MethodPost, path: "/api/user/invoices/4/file", token: billingReader, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "admin processes invoice", method: http.MethodPut, path: "/api/user/invoices/4", token: billingWriter, status: http.StatusOK},
		{name: "read billing cannot process invoice", method: http.MethodPut, path: "/api/user/invoices/4", token: billingReader, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "wallet writer cannot process invoice", method: http.MethodPut, path: "/api/user/invoices/4", token: walletWriter, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "read wallet cannot draw lottery", method: http.MethodPost, path: "/api/user/lottery/draw", token: wallet, status: http.StatusForbidden, code: "ACCESS_TOKEN_SCOPE_DENIED", reason: "scope_denied"},
		{name: "PAT cannot authorize browser SSO", method: http.MethodPost, path: "/api/sso/chatgpt2api/authorize", token: profile, status: http.StatusForbidden, code: "AUTH_SESSION_REQUIRED", reason: "session_required"},
	} {
		t.Run(test.name, func(t *testing.T) {
			method := test.method
			if method == "" {
				method = http.MethodGet
			}
			request := httptest.NewRequest(method, test.path, nil)
			request.Header.Set("Authorization", "Bearer "+test.token)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			assert.Equal(t, test.status, response.Code, response.Body.String())
			if test.code != "" {
				assert.Contains(t, response.Body.String(), `"code":"`+test.code+`"`)
			}
			var audit model.AuditLog
			require.NoError(t, model.LOG_DB.Where("category = ?", model.AuditCategoryAccessToken).Order("id desc").First(&audit).Error)
			assert.Equal(t, model.AccessTokenFingerprint(test.token), audit.TokenRef)
			assert.Equal(t, test.status, audit.Status)
			if test.reason == "" {
				return
			}
			require.NotNil(t, audit.Other.Op)
			params, err := common.Marshal(audit.Other.Op.Params)
			require.NoError(t, err)
			assert.Contains(t, string(params), `"failure_reason":"`+test.reason+`"`)
			if test.code == "ACCESS_TOKEN_SCOPE_DENIED" {
				assert.Contains(t, string(params), `"required_scope":"`)
			}
		})
	}

	// Retained administrative grants cannot bypass a subsequent role demotion.
	require.NoError(t, model.DB.Model(admin).Update("role", common.RoleCommonUser).Error)
	for _, route := range []struct{ method, path, token string }{
		{http.MethodGet, "/api/user/invoices", billingReader},
		{http.MethodPut, "/api/user/invoices/4", billingWriter},
	} {
		request := httptest.NewRequest(route.method, route.path, nil)
		request.Header.Set("Authorization", "Bearer "+route.token)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		assert.Equal(t, http.StatusForbidden, response.Code, "demoted user cannot access %s", route.path)
	}
	request := httptest.NewRequest(http.MethodPut, "/api/status-monitor/cache/baseline", nil)
	request.Header.Set("Authorization", "Bearer "+monitor)
	denied := httptest.NewRecorder()
	router.ServeHTTP(denied, request)
	assert.Equal(t, http.StatusForbidden, denied.Code)
	require.NoError(t, model.DB.Model(admin).Update("role", common.RoleAdminUser).Error)

	// The token grant never widens the account: revoking the Casbin permission
	// rejects a token that still carries the scope.
	require.NoError(t, authz.SetUserPermissions(admin.Id, authz.PermissionsMap{authz.ResourceChannel: {authz.ActionRead: false}}))
	response := middlewareBearerRequest(router, "/api/channel/", channel)
	assert.Equal(t, http.StatusForbidden, response.Code)
	assert.NotContains(t, response.Body.String(), "ACCESS_TOKEN_SCOPE_DENIED")

	require.NoError(t, model.DB.Model(admin).Update("status", common.UserStatusDisabled).Error)
	response = middlewareBearerRequest(router, "/api/user/self", profile)
	assert.Equal(t, http.StatusUnauthorized, response.Code)
	assert.Contains(t, response.Body.String(), `"code":"AUTH_USER_DISABLED"`)
	require.NoError(t, model.DB.Model(admin).Update("status", common.UserStatusEnabled).Error)
	assert.Equal(t, http.StatusOK, middlewareBearerRequest(router, "/api/user/self", profile).Code, "disabling a user keeps the token")

	require.NoError(t, model.DB.Model(&model.Option{}).Where(&model.Option{Key: "LegacyAccessTokenRetireAt"}).Update("value", fmt.Sprint(time.Now().Unix()-1)).Error)
	require.NoError(t, model.EnsureLegacyAccessTokenRetireAt(time.Now().Unix()))
	response = middlewareBearerRequest(router, "/api/user/self", legacy)
	assert.Equal(t, http.StatusUnauthorized, response.Code)
	assert.Contains(t, response.Body.String(), `"code":"ACCESS_TOKEN_LEGACY_RETIRED"`)
	response = middlewareBearerRequest(router, "/api/pricing", legacy)
	assert.Equal(t, http.StatusOK, response.Code)
	assert.JSONEq(t, `{"id":0}`, response.Body.String(), "optional authentication treats a retired token as anonymous")
	assert.Equal(t, http.StatusOK, middlewareBearerRequest(router, "/api/user/self", profile).Code, "the deadline only retires legacy tokens")
}

func TestAccessTokenIdentityAndSingleLookup(t *testing.T) {
	setupDashboardAuthMiddlewareTest(t)
	gin.SetMode(gin.TestMode)
	legacy := "middleware-identity-legacy"
	user := createMiddlewarePATUser(t, "identity-user", legacy)
	scoped, token := createMiddlewareScopedToken(t, user.Id, 0, "profile:read")

	router := gin.New()
	router.Use(AccessTokenAudit())
	router.GET("/api/user/self", UserAuth(), func(c *gin.Context) {
		_, session := GetSessionAuthIdentity(c)
		identity, stepUp := GetStepUpIdentity(c)
		c.JSON(http.StatusOK, gin.H{"session": session, "step_up": stepUp, "identity": identity})
	})

	var queries []string
	const callbackName = "test:access-token-lookup-count"
	require.NoError(t, model.DB.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		queries = append(queries, tx.Statement.Table+" "+tx.Statement.SQL.String())
	}))
	t.Cleanup(func() { model.DB.Callback().Query().Remove(callbackName) })
	countQueries := func(table, fragment string) int {
		count := 0
		for _, query := range queries {
			if strings.HasPrefix(query, table+" ") && strings.Contains(query, fragment) {
				count++
			}
		}
		return count
	}

	for _, test := range []struct {
		name, token string
		stepUp      bool
		tokenTable  int
		legacyQuery int
	}{
		{name: "scoped token", token: scoped, stepUp: true, tokenTable: 1},
		{name: "legacy token", token: legacy, legacyQuery: 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			queries = nil
			response := middlewareBearerRequest(router, "/api/user/self", test.token)
			require.Equal(t, http.StatusOK, response.Code, response.Body.String())
			var body struct {
				Session  bool                 `json:"session"`
				StepUp   bool                 `json:"step_up"`
				Identity service.AuthIdentity `json:"identity"`
			}
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &body))
			assert.False(t, body.Session, "an access token is never a browser session")
			assert.Equal(t, test.stepUp, body.StepUp)
			if test.stepUp {
				assert.Equal(t, service.AuthIdentity{UserID: user.Id, SessionID: model.AccessTokenSessionID(token.Id), UserAuthVersion: user.AuthVersion, SessionVersion: model.AccessTokenSessionVersion}, body.Identity)
			}
			// The access audit and authentication share one lookup: the
			// credential query plus the owner's user row.
			assert.Len(t, queries, 2)
			assert.Equal(t, test.tokenTable, countQueries("user_access_tokens", "token_hash"))
			assert.Equal(t, test.legacyQuery, countQueries("users", "access_token = "))
		})
	}
}

func TestAPIKeyFromWebSocketSubprotocol(t *testing.T) {
	tests := []struct {
		name      string
		protocols string
		wantKey   string
		wantOK    bool
	}{
		{
			name:      "responses protocol only",
			protocols: "responses",
			wantOK:    false,
		},
		{
			name:      "realtime protocol only",
			protocols: "realtime",
			wantOK:    false,
		},
		{
			name:      "responses with insecure key",
			protocols: "responses, openai-insecure-api-key.sk-test",
			wantKey:   "sk-test",
			wantOK:    true,
		},
		{
			name:      "realtime with beta and insecure key",
			protocols: "realtime, openai-insecure-api-key.sk-realtime, openai-beta.realtime-v1",
			wantKey:   "sk-realtime",
			wantOK:    true,
		},
		{
			name:      "empty insecure key",
			protocols: "responses, openai-insecure-api-key.",
			wantOK:    false,
		},
		{
			name:      "bare insecure marker is not a key",
			protocols: "openai-insecure-api-key",
			wantOK:    false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotKey, gotOK := apiKeyFromWebSocketSubprotocol(tt.protocols)
			assert.Equal(t, tt.wantOK, gotOK)
			assert.Equal(t, tt.wantKey, gotKey)
		})
	}
}

func TestApplyWebSocketSubprotocolAuthorizationDoesNotOverrideProtocolOnly(t *testing.T) {
	header := http.Header{}
	header.Set("Authorization", "Bearer sk-original")
	header.Set("Sec-WebSocket-Protocol", "responses")
	header.Add("Sec-WebSocket-Protocol", "openai-beta.realtime-v1")

	assert.False(t, applyWebSocketSubprotocolAuthorization(header))
	assert.Equal(t, "Bearer sk-original", header.Get("Authorization"))
}

func TestApplyWebSocketSubprotocolAuthorizationOverridesWithInsecureKey(t *testing.T) {
	header := http.Header{}
	header.Set("Authorization", "Bearer sk-original")
	header.Set("Sec-WebSocket-Protocol", "responses, openai-insecure-api-key.sk-from-protocol")

	assert.True(t, applyWebSocketSubprotocolAuthorization(header))
	assert.Equal(t, "Bearer sk-from-protocol", header.Get("Authorization"))
}

func TestApplyWebSocketSubprotocolAuthorizationReadsRepeatedHeaders(t *testing.T) {
	header := http.Header{}
	header.Set("Authorization", "Bearer sk-original")
	header.Add("Sec-WebSocket-Protocol", "responses")
	header.Add("Sec-WebSocket-Protocol", "openai-insecure-api-key.sk-later-field")

	assert.True(t, applyWebSocketSubprotocolAuthorization(header))
	assert.Equal(t, "Bearer sk-later-field", header.Get("Authorization"))
}

type captchaTransport func(*http.Request) (*http.Response, error)

func (f captchaTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestCaptchaVerification(t *testing.T) {
	previous, enabled, secret, client := common.OptionMap, common.TurnstileCheckEnabled, common.TurnstileSecretKey, captchaClient
	t.Cleanup(func() {
		common.OptionMap, common.TurnstileCheckEnabled, common.TurnstileSecretKey, captchaClient = previous, enabled, secret, client
	})
	t.Chdir(t.TempDir())
	sealed, err := (common.AliyunCaptchaCredentials{ID: "test-id", Secret: "test-key"}).Seal()
	require.NoError(t, err)
	common.TurnstileSecretKey = "test-cloudflare"
	router := gin.New()
	router.POST("/test", TurnstileCheck(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	const success = `{"Code":"Success","Success":true,"Result":{"VerifyResult":true,"VerifyCode":"T001"}}`
	const token = "proof+/=="
	for _, test := range []struct {
		name, result string
		allow        bool
	}{
		{"Shanghai", success, true},
		{"Singapore", success, true},
		{"replayed", strings.Replace(success, "T001", "F018", 1), false},
		{"expired", strings.Replace(success, "T001", "F019", 1), false},
		{"test mode", strings.Replace(success, "T001", "T005", 1), false},
		{"overload", strings.Replace(success, "T001", "T002", 1), false},
		{"rejected", strings.Replace(success, "VerifyResult\":true", "VerifyResult\":false", 1), false},
		{"API error", strings.Replace(success, "Success\":true", "Success\":false", 1), false},
		{"malformed", success + "!", false},
		{"timeout", "", false},
		{"HTTP failure", success, false},
		{"missing credentials", success, false},
		{"corrupted credentials", success, false},
		{"missing header", success, false},
		{"unknown provider", success, false},
		{"disabled", "", true},
		{"legacy Turnstile", `{"success":true}`, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			common.TurnstileCheckEnabled = test.name != "disabled"
			common.OptionMap = map[string]string{"CaptchaProvider": "aliyun", "AliyunCaptchaPrefix": "site", "AliyunCaptchaSceneId": "scene"}
			common.OptionMap[common.AliyunCaptchaCredentialsOption] = sealed
			host := "captcha.cn-shanghai.aliyuncs.com"
			req := httptest.NewRequest(http.MethodPost, "/test?turnstile=legacy", nil)
			req.Header.Set("X-Captcha-Token", token)
			switch test.name {
			case "Singapore":
				common.OptionMap["AliyunCaptchaRegion"] = "sgp"
				host = "captcha.ap-southeast-1.aliyuncs.com"
			case "missing credentials":
				delete(common.OptionMap, common.AliyunCaptchaCredentialsOption)
			case "corrupted credentials":
				common.OptionMap[common.AliyunCaptchaCredentialsOption] = sealed[4:]
			case "missing header":
				req.Header.Del("X-Captcha-Token")
			case "unknown provider":
				common.OptionMap["CaptchaProvider"] = "unsupported"
			case "legacy Turnstile":
				delete(common.OptionMap, "CaptchaProvider")
				req.Header.Del("X-Captcha-Token")
				host = "challenges.cloudflare.com"
			}
			captchaClient = &http.Client{Transport: captchaTransport(func(r *http.Request) (*http.Response, error) {
				assert.Equal(t, "https", r.URL.Scheme)
				assert.Equal(t, host, r.URL.Host)
				assert.Empty(t, r.URL.RawQuery)
				require.NoError(t, r.ParseForm())
				if test.name == "legacy Turnstile" {
					assert.Equal(t, "legacy", r.PostForm.Get("response"))
				} else {
					assert.Equal(t, token, r.PostForm.Get("CaptchaVerifyParam"))
					assert.Equal(t, "scene", r.PostForm.Get("SceneId"))
					assert.Contains(t, r.Header.Get("Authorization"), "Credential=test-id,")
				}
				if test.name == "timeout" {
					return nil, context.DeadlineExceeded
				}
				status := http.StatusOK
				if test.name == "HTTP failure" {
					status = http.StatusBadGateway
				}
				return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(test.result))}, nil
			})}
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if test.allow {
				assert.Equal(t, http.StatusNoContent, rec.Code)
				return
			}
			var result struct {
				Success bool
				Message string
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
			assert.False(t, result.Success)
			assert.Equal(t, "Verification failed. Please try again.", result.Message)
		})
	}
}

func TestAliyunCaptchaCredentialsAreEncryptedAtRest(t *testing.T) {
	t.Chdir(t.TempDir())
	credentials := common.AliyunCaptchaCredentials{ID: "ram-test-id", Secret: "ram-secret-value"}
	sealed, err := credentials.Seal()
	require.NoError(t, err)
	require.NotContains(t, sealed, credentials.ID)
	require.NotContains(t, sealed, credentials.Secret)

	ciphertext, err := os.ReadFile(filepath.Join("data", "aliyun-captcha.key"))
	require.NoError(t, err)
	assert.Equal(t, 32, len(ciphertext))
	info, err := os.Stat(filepath.Join("data", "aliyun-captcha.key"))
	require.NoError(t, err)
	assert.Equal(t, os.FileMode(0600), info.Mode().Perm())

	opened, ok := common.OpenAliyunCaptchaCredentials(sealed)
	require.True(t, ok)
	assert.Equal(t, credentials, opened)
	_, ok = common.OpenAliyunCaptchaCredentials(sealed[4:])
	assert.False(t, ok)
}

func TestCaptchaACS3Signature(t *testing.T) {
	const body = "CaptchaVerifyParam=proof%2B%2F%3D%3D&SceneId=scene"
	req := httptest.NewRequest(http.MethodPost, "https://captcha.cn-shanghai.aliyuncs.com/", strings.NewReader(body))
	signCaptchaRequest(req, body, "test-id", "test-key", time.Date(2026, 12, 12, 1, 2, 3, 0, time.UTC), "test-nonce")
	assert.Equal(t, "ACS3-HMAC-SHA256 Credential=test-id,SignedHeaders=host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=9450aef7614ec39ea5791cd82a67d0b307015d012d3b206225cd611a2a8337a9", req.Header.Get("Authorization"))
}
