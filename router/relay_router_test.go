package router

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestListModelsSupportsOpenAIAndGeminiAuthentication(t *testing.T) {
	setupRelayRouterTestDB(t)

	user := model.User{
		Username: "models-user",
		Status:   common.UserStatusEnabled,
		Group:    "default",
		Quota:    100,
	}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{
		UserId:         user.Id,
		Key:            "modelstestkey",
		Status:         common.TokenStatusEnabled,
		ExpiredTime:    -1,
		UnlimitedQuota: true,
	}).Error)

	engine := gin.New()
	SetRelayRouter(engine)

	tests := []struct {
		name           string
		path           string
		headerName     string
		expectedObject string
		expectedField  string
	}{
		{
			name:           "OpenAI bearer token",
			path:           "/v1/models",
			headerName:     "Authorization",
			expectedObject: "list",
			expectedField:  "data",
		},
		{
			name:          "Gemini API key header",
			path:          "/v1/models",
			headerName:    "x-goog-api-key",
			expectedField: "models",
		},
		{
			name:          "Gemini API key query",
			path:          "/v1/models?key=modelstestkey",
			expectedField: "models",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, test.path, nil)
			if test.headerName != "" {
				value := "modelstestkey"
				if test.headerName == "Authorization" {
					value = "Bearer " + value
				}
				request.Header.Set(test.headerName, value)
			}

			engine.ServeHTTP(recorder, request)

			require.Equal(t, http.StatusOK, recorder.Code)
			var payload map[string]any
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
			assert.Contains(t, payload, test.expectedField)
			assert.NotContains(t, payload, "error")
			if test.expectedObject != "" {
				assert.Equal(t, test.expectedObject, payload["object"])
			}
		})
	}
}

func TestGeminiCountTokensReturnsNotFoundBeforeChannelSelection(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	SetRelayRouter(engine)

	for _, path := range []string{
		"/v1beta/models/gemini-test:countTokens",
		"/v1beta/models/gemini-test:countTokens?alt=json",
		"/v1/models/gemini-test:countTokens",
		"/v1/models/gemini-test:countTokens?alt=json",
	} {
		t.Run(path, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"contents":[{"parts":[{"text":"hello"}]}]}`))
			request.Header.Set("Content-Type", "application/json")
			recorder := httptest.NewRecorder()

			engine.ServeHTTP(recorder, request)

			require.Equal(t, http.StatusNotFound, recorder.Code)
			var payload struct {
				Error struct {
					Type    string `json:"type"`
					Message string `json:"message"`
				} `json:"error"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
			assert.Equal(t, "invalid_request_error", payload.Error.Type)
			assert.Equal(t, "Invalid URL (POST "+request.URL.Path+")", payload.Error.Message)
			assert.Contains(t, recorder.Header().Get("Cache-Control"), "no-store")
		})
	}
}

func TestGeminiRelayHandsLongRunningPredictionToPluginRoute(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	user := model.User{Username: "veo-user", Status: common.UserStatusEnabled, Group: "default", Quota: 100}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{UserId: user.Id, Key: "veotestkey", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}).Error)

	engine := gin.New()
	SetRelayRouter(engine)
	source, err := plugins.Source("google")
	require.NoError(t, err)
	registry := jsplugin.NewRegistry()
	_, err = registry.RegisterFactory(source, jsplugin.Options{Key: "google"})
	require.NoError(t, err)
	// The plugin route authenticates as in production, then names itself.
	handlers := func(generation *jsplugin.RoutingGeneration, group jsplugin.RouteGroup) []gin.HandlerFunc {
		production := productionPluginRouteHandlers(generation, group)
		return []gin.HandlerFunc{production[0], production[1], production[2], func(c *gin.Context) {
			c.String(http.StatusOK, "plugin %s for user %d", group.Bindings[0].Plugin.Meta.Key, c.GetInt("id"))
		}}
	}
	require.NoError(t, registry.SetGenerationPreparer(newPluginGenerationBuilder(engine.Routes(), nil, handlers).prepare))
	require.Empty(t, registry.RoutingErrors())
	previousRegistry := defaultPluginDispatcher.registry
	defaultPluginDispatcher.registry = registry
	t.Cleanup(func() { defaultPluginDispatcher.registry = previousRegistry })
	engine.NoRoute(defaultPluginDispatcher.dispatch)

	for _, testCase := range []struct {
		method   string
		path     string
		toPlugin bool
	}{
		{method: http.MethodPost, path: "/v1beta/models/veo-3.1-generate-preview:predictLongRunning", toPlugin: true},
		{method: http.MethodGet, path: "/v1beta/models/veo-3.1-generate-preview/operations/task_sample", toPlugin: true},
		{method: http.MethodPost, path: "/v1beta/models/gemini-2.5-flash:generateContent"},
	} {
		t.Run(testCase.path, func(t *testing.T) {
			request := httptest.NewRequest(testCase.method, testCase.path, strings.NewReader(`{}`))
			request.Header.Set("x-goog-api-key", "veotestkey")
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)

			if testCase.toPlugin {
				assert.Equal(t, fmt.Sprintf("plugin google for user %d", user.Id), recorder.Body.String())
				return
			}
			// The relay looks for a Gemini channel serving the model; there is none.
			assert.Equal(t, http.StatusNotFound, recorder.Code)
			assert.Contains(t, recorder.Body.String(), `"code":"model_not_found"`)
		})
	}
}

func TestFrontendBaseURLRedirectPreservesHost(t *testing.T) {
	gin.SetMode(gin.TestMode)
	originalIsMasterNode := common.IsMasterNode
	common.IsMasterNode = false
	t.Cleanup(func() { common.IsMasterNode = originalIsMasterNode })
	t.Setenv("FRONTEND_BASE_URL", "https://frontend.example.com/")

	engine := gin.New()
	SetRouter(engine, WebAssets{}, nil)

	tests := []struct {
		target       string
		wantLocation string
	}{
		{"/console/token?page=2", "https://frontend.example.com/console/token?page=2"},
		{"a.attacker.test://x/console/token?page=2", "https://frontend.example.com/console/token?page=2"},
		{"a.attacker.test:@evil.test/console", "https://frontend.example.com/"},
		{"//attacker.test/console", "https://frontend.example.com/attacker.test/console"},
	}
	for _, tt := range tests {
		t.Run(tt.target, func(t *testing.T) {
			parsedTarget, err := url.ParseRequestURI(tt.target)
			require.NoError(t, err)
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.URL = parsedTarget
			req.RequestURI = tt.target
			recorder := httptest.NewRecorder()

			engine.ServeHTTP(recorder, req)

			require.Equal(t, http.StatusMovedPermanently, recorder.Code)
			location := recorder.Header().Get("Location")
			assert.Equal(t, tt.wantLocation, location)
			parsedLocation, err := url.Parse(location)
			require.NoError(t, err)
			assert.Equal(t, "frontend.example.com", parsedLocation.Host)
		})
	}
}

func setupRelayRouterTestDB(t *testing.T) {
	t.Helper()

	gin.SetMode(gin.TestMode)
	originalIsMasterNode := common.IsMasterNode
	originalRedisEnabled := common.RedisEnabled
	originalSQLitePath := common.SQLitePath
	originalMainDatabaseType := common.MainDatabaseType()
	originalLogDatabaseType := common.LogDatabaseType()
	originalSQLDSN, hadSQLDSN := os.LookupEnv("SQL_DSN")

	common.IsMasterNode = false
	common.RedisEnabled = false
	common.SQLitePath = fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	require.NoError(t, os.Setenv("SQL_DSN", "local"))
	require.NoError(t, model.InitDB())
	model.LOG_DB = model.DB
	require.NoError(t, model.DB.AutoMigrate(&model.User{}, &model.Token{}, &model.Ability{}))

	t.Cleanup(func() {
		if sqlDB, err := model.DB.DB(); err == nil {
			_ = sqlDB.Close()
		}
		common.IsMasterNode = originalIsMasterNode
		common.RedisEnabled = originalRedisEnabled
		common.SQLitePath = originalSQLitePath
		common.SetDatabaseTypes(originalMainDatabaseType, originalLogDatabaseType)
		if hadSQLDSN {
			require.NoError(t, os.Setenv("SQL_DSN", originalSQLDSN))
		} else {
			require.NoError(t, os.Unsetenv("SQL_DSN"))
		}
	})
}

func TestCodexCatalogUsesBearerModelPermissions(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	original := operation_setting.SelfUseModeEnabled
	operation_setting.SelfUseModeEnabled = true
	t.Cleanup(func() { operation_setting.SelfUseModeEnabled = original })
	user := model.User{Username: "catalog-user", Status: common.UserStatusEnabled, Group: "default", Quota: 100}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&[]model.Token{
		{UserId: user.Id, Key: "catalogkey", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true, ModelLimitsEnabled: true, ModelLimits: "gpt-6.2-sol,gpt-image-2,private-group,custom-chat,codex-auto-review"},
		{UserId: user.Id, Key: "expiredcatalog", Status: common.TokenStatusEnabled, ExpiredTime: 1, UnlimitedQuota: true},
		{UserId: user.Id, Key: "emptycatalog", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true, ModelLimitsEnabled: true, ModelLimits: "gpt-image-2"},
	}).Error)
	require.NoError(t, model.DB.Create(&[]model.Ability{
		{Group: "default", Model: "gpt-6.2-sol", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "gpt-6.2-sol", ChannelId: 2, Enabled: true},
		{Group: "default", Model: "gpt-image-2", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "custom-chat", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "codex-auto-review", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "not-allowed", ChannelId: 1, Enabled: true},
		{Group: "private", Model: "private-group", ChannelId: 1, Enabled: true},
	}).Error)
	engine := gin.New()
	SetRelayRouter(engine)
	get := func(key, query string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, "/v1/codex/models"+query, nil)
		if key != "" {
			r.Header.Set("Authorization", "Bearer sk-"+key)
		}
		engine.ServeHTTP(w, r)
		return w
	}
	for _, key := range []string{"", "expiredcatalog", "unknown"} {
		w := get(key, "?key=catalogkey")
		assert.Equal(t, http.StatusUnauthorized, w.Code)
		assert.NotContains(t, w.Body.String(), "catalogkey")
	}
	w := get("catalogkey", "?client_version=0.177.3&fast=gpt-6.2-sol&lite=gpt-6.2-sol&direct=custom-chat&code=gpt-6.2-sol&code=not-allowed")
	require.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Cache-Control"), "no-store")
	assert.NotContains(t, w.Body.String(), "catalogkey")
	var result struct {
		Models []map[string]any `json:"models"`
	}
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &result))
	require.Len(t, result.Models, 3)
	assert.Equal(t, "codex-auto-review", result.Models[0]["slug"])
	assert.Equal(t, "hide", result.Models[0]["visibility"])
	custom := result.Models[1]
	assert.Equal(t, "custom-chat", custom["slug"])
	assert.Equal(t, "direct", custom["tool_mode"])
	assert.Equal(t, []any{"text"}, custom["input_modalities"])
	assert.NotContains(t, custom, "use_responses_lite")
	gpt := result.Models[2]
	assert.Equal(t, "gpt-6.2-sol", gpt["slug"])
	assert.Equal(t, "GPT-6.2-Sol", gpt["display_name"])
	assert.Equal(t, "list", gpt["visibility"])
	assert.Equal(t, float64(500000), gpt["context_window"])
	assert.Equal(t, []any{"text", "image"}, gpt["input_modalities"])
	assert.Len(t, gpt["supported_reasoning_levels"], 6)
	assert.Equal(t, "code_mode_only", gpt["tool_mode"])
	assert.Equal(t, true, gpt["use_responses_lite"])
	assert.Equal(t, []any{"fast"}, gpt["additional_speed_tiers"])
	assert.NotEmpty(t, gpt["base_instructions"])
	assert.JSONEq(t, `{"models":[]}`, get("emptycatalog", "").Body.String())
}
