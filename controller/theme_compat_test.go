package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestUpdateOptionRejectsRetiredFrontendTheme(t *testing.T) {
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(
		http.MethodPut,
		"/api/option/",
		strings.NewReader(`{"key":"theme.frontend","value":"classic"}`),
	)

	UpdateOption(context)

	assert.Equal(t, http.StatusOK, response.Code)
	assert.JSONEq(t, `{"success":false,"message":"The Classic frontend has been removed. The theme can only be set to default","message_key":"The Classic frontend has been removed. The theme can only be set to default"}`, response.Body.String())
}

func TestGetStatusAdvertisesDefaultDashboard(t *testing.T) {
	general := operation_setting.GetGeneralSetting()
	previous := *general
	t.Cleanup(func() { *general = previous })
	general.ColorPreset = "cloud-peaks"
	general.HomepageTemplate = "papaya"
	general.PartnershipLink = "https://example.com/partners"
	previousMap := common.OptionMap
	common.OptionMap = map[string]string{}
	t.Cleanup(func() { common.OptionMap = previousMap })
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/status", nil)

	GetStatus(context)

	var payload struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &payload))
	assert.True(t, payload.Success)
	assert.Equal(t, "default", payload.Data["theme"])
	assert.Equal(t, "cloud-peaks", payload.Data["color_preset"])
	assert.Equal(t, "papaya", payload.Data["homepage_template"])
	assert.Equal(t, "https://example.com/partners", payload.Data["partnership_link"])
}

func TestUpdateOptionRejectsUnknownHomepageTemplates(t *testing.T) {
	for _, template := range []string{"terminal", "cloud-peaks", "", "unknown"} {
		data, err := common.Marshal(map[string]string{"key": "general_setting.homepage_template", "value": template})
		require.NoError(t, err)
		response := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(response)
		ctx.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(data)))
		UpdateOption(ctx)
		assert.JSONEq(t, `{"success":false,"message":"Invalid parameters","message_key":"Invalid parameters"}`, response.Body.String())
	}
}

func TestHomepageTemplatePublication(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.SystemTask{}, &model.User{}, &model.AuditLog{}))
	previousDB, previousLogDB := model.DB, model.LOG_DB
	mainType, logType := common.MainDatabaseType(), common.LogDatabaseType()
	previousOptions, previousRedis := common.OptionMap, common.RedisEnabled
	general := operation_setting.GetGeneralSetting()
	previous := *general
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(mainType, logType)
		common.OptionMap, common.RedisEnabled = previousOptions, previousRedis
		*general = previous
	})
	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.OptionMap, common.RedisEnabled = map[string]string{}, false
	general.ColorPreset = "cloud-peaks"
	for _, template := range []string{"cobalt", "papaya", "orbit", "aurora", "atlas", "studio", "prism", "original"} {
		const key = "general_setting.homepage_template"
		body, err := common.Marshal(map[string]string{"key": key, "value": template})
		require.NoError(t, err)
		response := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(response)
		ctx.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(body)))
		ctx.Set("role", common.RoleRootUser)
		UpdateOption(ctx)
		require.JSONEq(t, `{"success":true,"message":""}`, response.Body.String())
		var persisted model.Option
		require.NoError(t, db.Where(&model.Option{Key: key}).First(&persisted).Error)
		assert.Equal(t, template, persisted.Value)
		assert.Equal(t, template, general.HomepageTemplate)
		assert.Equal(t, "cloud-peaks", general.ColorPreset)
	}
}

func TestPartnershipLinkRejectsInvalidDestinations(t *testing.T) {
	for _, link := range []string{"javascript:void(0)", "https://", "https://name@example.com", "http://example.com"} {
		data, err := common.Marshal(map[string]string{"key": "general_setting.partnership_link", "value": link})
		require.NoError(t, err)
		response := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(response)
		ctx.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(data)))
		UpdateOption(ctx)
		var result struct {
			Success    bool   `json:"success"`
			MessageKey string `json:"message_key"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
		assert.False(t, result.Success)
		assert.Equal(t, "Enter a valid HTTPS link", result.MessageKey)
	}
}
