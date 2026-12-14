package model

import (
	"context"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/internal/testdb"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// TestFormatUserLogsStripsQuotaSaturation verifies the admin-only quota
// saturation marker (nested under other.admin_info) is removed for non-admin
// log views, since formatUserLogs strips the whole admin_info object.
func TestFormatUserLogsStripsQuotaSaturation(t *testing.T) {
	other := common.MapToJsonStr(map[string]any{
		"model_price": 0.004,
		"admin_info": map[string]any{
			"quota_saturation": map[string]any{
				"op":      "QuotaFromDecimal",
				"kind":    "overflow",
				"clamped": common.MaxQuota,
			},
		},
	})
	logs := []*Log{{Other: other}}

	formatUserLogs(logs, 0)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	_, hasAdminInfo := parsed["admin_info"]
	require.False(t, hasAdminInfo, "admin_info (and nested quota_saturation) must be stripped for non-admin views")
	// Non-admin billing fields remain visible.
	require.Contains(t, parsed, "model_price")
}

func TestFormatUserLogsStripsUpstreamRequestID(t *testing.T) {
	actualResponseModel := "gpt-5.6-terra"
	logs := []*Log{{
		Type:                LogTypeError,
		ChannelId:           17,
		ChannelName:         "private-channel",
		RequestId:           "local-request-id",
		UpstreamRequestId:   "upstream-request-id",
		ActualResponseModel: &actualResponseModel,
		Content:             "status_code=500, upstream failed (request id: upstream-request-id)",
		Other: common.MapToJsonStr(map[string]interface{}{
			"channel_id":   17,
			"channel_name": "private-channel",
			"channel_type": 1,
			"request_path": "/v1/responses",
			"admin_info": map[string]interface{}{
				"upstream_request_ids": []string{"upstream-1", "upstream-2"},
			},
		}),
	}}

	formatUserLogs(logs, 0)

	require.Equal(t, "local-request-id", logs[0].RequestId)
	require.Zero(t, logs[0].ChannelId)
	require.Empty(t, logs[0].ChannelName)
	require.Empty(t, logs[0].UpstreamRequestId)
	require.Nil(t, logs[0].ActualResponseModel)
	require.Equal(t, "status_code=500, upstream failed", logs[0].Content)
	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	require.NotContains(t, parsed, "channel_id")
	require.NotContains(t, parsed, "channel_name")
	require.NotContains(t, parsed, "channel_type")
	require.NotContains(t, parsed, "admin_info")
	require.Equal(t, "/v1/responses", parsed["request_path"])
}

func TestRecordConsumeLogPersistsNullableActualResponseModel(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Log{}))
	require.True(t, db.Migrator().HasColumn(&Log{}, "actual_response_model"))

	previousLogDB := LOG_DB
	previousLogConsumeEnabled := common.LogConsumeEnabled
	LOG_DB = db
	common.LogConsumeEnabled = true
	t.Cleanup(func() {
		LOG_DB = previousLogDB
		common.LogConsumeEnabled = previousLogConsumeEnabled
	})

	c, _ := gin.CreateTestContext(nil)
	c.Set("username", "audit-user")
	c.Set(common.UpstreamRequestIdsKey, []string{"upstream-private"})
	RecordConsumeLog(c, 1, RecordConsumeLogParams{
		ModelName:           "gpt-5.6-sol",
		ActualResponseModel: "gpt-5.6-terra",
		Content: []*common.Message{common.NewMessage("Image generation {{quality}}", map[string]any{
			"quality": "high",
		})},
	})
	RecordConsumeLog(c, 1, RecordConsumeLogParams{ModelName: "gpt-5.6-sol"})

	var logs []Log
	require.NoError(t, db.Order("id ASC").Find(&logs).Error)
	require.Len(t, logs, 2)
	require.NotNil(t, logs[0].ActualResponseModel)
	assert.Equal(t, "gpt-5.6-terra", *logs[0].ActualResponseModel)
	assert.Nil(t, logs[1].ActualResponseModel)
	assert.Equal(t, "Image generation high", logs[0].Content)
	other, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.Equal(t, []any{map[string]any{
		"key": "Image generation {{quality}}", "params": map[string]any{"quality": "high"},
	}}, other["content_parts"])
	adminInfo, ok := other["admin_info"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, []any{"upstream-private"}, adminInfo["upstream_request_ids"])
	formatUserLogs([]*Log{&logs[0]}, 0)
	userOther, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.NotContains(t, userOther, "admin_info")
	assert.Equal(t, other["content_parts"], userOther["content_parts"])
}

func TestAppendUpstreamRequestIdsAdminInfo(t *testing.T) {
	c, _ := gin.CreateTestContext(nil)
	c.Set(common.UpstreamRequestIdsKey, []string{"upstream-1", "upstream-2"})
	c.Set(common.UpstreamRequestIdSourcesKey, map[string]string{
		"upstream-1": "x-oneapi-request-id",
		"upstream-2": "x-request-id",
	})
	other := map[string]interface{}{
		"admin_info": map[string]interface{}{"use_channel": []int{11, 12}},
	}

	appendUpstreamRequestIdsAdminInfo(c, other)

	adminInfo := other["admin_info"].(map[string]interface{})
	require.Equal(t, []string{"upstream-1", "upstream-2"}, adminInfo["upstream_request_ids"])
	require.Equal(t, map[string]string{
		"upstream-1": "x-oneapi-request-id",
		"upstream-2": "x-request-id",
	}, adminInfo["upstream_request_id_sources"])
	require.Equal(t, []int{11, 12}, adminInfo["use_channel"])
}

func TestUserLogQueriesExcludeAdminOnlyRetryFailures(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Log{}))

	previousLogDB := LOG_DB
	LOG_DB = db
	t.Cleanup(func() {
		LOG_DB = previousLogDB
	})

	intermediateOther := map[string]interface{}{
		"admin_info": map[string]interface{}{"retry_intermediate": true},
	}
	MarkLogAdminOnly(intermediateOther)
	require.NoError(t, db.Create(&Log{
		UserId:    42,
		Type:      LogTypeError,
		TokenId:   7,
		RequestId: "retry-request",
		Content:   "first channel failed",
		Other:     common.MapToJsonStr(intermediateOther),
	}).Error)
	require.NoError(t, db.Create(&Log{
		UserId:    42,
		Type:      LogTypeError,
		TokenId:   7,
		RequestId: "retry-request",
		Content:   "final channel failed",
		Other:     common.MapToJsonStr(map[string]interface{}{}),
	}).Error)

	userLogs, total, err := GetUserLogs(42, LogFilter{Type: LogTypeUnknown}, 0, 20)
	require.NoError(t, err)
	require.EqualValues(t, 1, total)
	require.Len(t, userLogs, 1)
	require.Equal(t, "final channel failed", userLogs[0].Content)

	tokenLogs, err := GetLogByTokenId(7)
	require.NoError(t, err)
	require.Len(t, tokenLogs, 1)
	require.Equal(t, "final channel failed", tokenLogs[0].Content)

	adminLogs, adminTotal, err := GetAllLogs(LogFilter{Type: LogTypeUnknown}, 0, 20)
	require.NoError(t, err)
	require.EqualValues(t, 2, adminTotal)
	require.Len(t, adminLogs, 2)
	intermediateLog := adminLogs[1]
	if adminLogs[0].Content == "first channel failed" {
		intermediateLog = adminLogs[0]
	}
	require.Equal(t, "first channel failed", intermediateLog.Content)
	adminOther, err := common.StrToMap(intermediateLog.Other)
	require.NoError(t, err)
	require.Equal(t, false, adminOther[logUserVisibleKey])
	adminInfo, ok := adminOther["admin_info"].(map[string]interface{})
	require.True(t, ok)
	require.Equal(t, true, adminInfo["retry_intermediate"])
}

func TestUserConsumptionSeparatesTaskBillingSources(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			open := func(env string, isLog bool) (*gorm.DB, common.DatabaseType) {
				dsn := testdb.IsolatedDSN(t, dialect)
				if dialect == "sqlite" {
					db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
					require.NoError(t, err)
					sqlDB, err := db.DB()
					require.NoError(t, err)
					sqlDB.SetMaxOpenConns(1)
					t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
					return db, common.DatabaseTypeSQLite
				}
				t.Setenv(env, dsn)
				db, dbType, err := chooseDB(env, isLog)
				require.NoError(t, err)
				sqlDB, err := db.DB()
				require.NoError(t, err)
				t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
				return db, dbType
			}
			db, mainType := open("USAGE_TEST_DSN", false)
			logDB, logType := open("USAGE_TEST_LOG_DSN", true)
			previousDB, previousLogDB := DB, LOG_DB
			previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
			DB, LOG_DB = db, logDB
			common.SetDatabaseTypes(mainType, logType)
			t.Cleanup(func() {
				DB, LOG_DB = previousDB, previousLogDB
				common.SetDatabaseTypes(previousMainType, previousLogType)
			})
			require.NoError(t, DB.AutoMigrate(&Task{}))
			require.NoError(t, LOG_DB.AutoMigrate(&Log{}))
			require.NoError(t, DB.Create(&[]Task{
				{UserId: 8, TaskID: "older-task", PrivateData: TaskPrivateData{BillingSource: "wallet"}},
				{UserId: 7, TaskID: "older-task", PrivateData: TaskPrivateData{BillingSource: "subscription"}},
			}).Error)
			require.NoError(t, LOG_DB.Create(&[]Log{
				{UserId: 7, CreatedAt: 10, Type: LogTypeConsume, Quota: 50},
				{UserId: 7, CreatedAt: 11, Type: LogTypeConsume, Quota: 20, Other: `{"billing_source":"subscription"}`},
				{UserId: 7, CreatedAt: 11, Type: LogTypeConsume, Quota: 25, Other: `{"is_task":true,"request_path":"/v1/videos","task_id":"older-task"}`},
				{UserId: 7, CreatedAt: 12, Type: LogTypeConsume, Quota: 5, RequestId: "legacy-adjustment", Other: `{"is_task":true,"task_id":"older-task","pre_consumed_quota":25,"actual_quota":30}`},
				{UserId: 7, CreatedAt: 13, Type: LogTypeConsume, Quota: 9, RequestId: "new-adjustment", Other: `{"billing_source":"wallet","is_task":true,"task_id":"new-task","pre_consumed_quota":25,"actual_quota":34}`},
				{UserId: 7, CreatedAt: 13, Type: LogTypeRefund, Quota: 4, Other: `{"billing_source":"subscription"}`},
				{UserId: 7, CreatedAt: 14, Type: LogTypeConsume, Quota: 100, Other: `{"user_visible":false}`},
				{UserId: 8, CreatedAt: 14, Type: LogTypeConsume, Quota: 100},
				{UserId: 7, CreatedAt: 15, Type: LogTypeConsume, Quota: 100},
			}).Error)
			usage, err := GetUserConsumptionForPeriod(t.Context(), 7, 10, 14)
			require.NoError(t, err)
			assert.Equal(t, UserConsumption{WalletQuota: 59, SubscriptionQuota: 50, Count: 3}, usage)
		})
	}
}

func TestSanitizeErrorLogContentsPreservesAdminUpstreamField(t *testing.T) {
	logs := []*Log{
		{
			Type:              LogTypeError,
			UpstreamRequestId: "upstream-request-id",
			Content:           "upstream failed (request id: upstream-request-id)",
		},
		{
			Type:    LogTypeManage,
			Content: "updated label (request id: preserved-as-content)",
		},
	}

	sanitizeErrorLogContents(logs)

	require.Equal(t, "upstream-request-id", logs[0].UpstreamRequestId)
	require.Equal(t, "upstream failed", logs[0].Content)
	require.Equal(t, "updated label (request id: preserved-as-content)", logs[1].Content)
}

func TestFormatUserLogsMasksTransportDetailsButAdminFormattingKeepsThem(t *testing.T) {
	rawContent := `status_code=500, Post "https://api.x5m5x.com/v1/images/generations?key=secret": dial tcp 194.147.98.184:443: connect: connection refused`
	userLogs := []*Log{{Type: LogTypeError, Content: rawContent}}
	adminLogs := []*Log{{Type: LogTypeError, Content: rawContent}}

	formatUserLogs(userLogs, 0)
	sanitizeErrorLogContents(adminLogs)

	require.Equal(t, "Network connection failed or server not responding", userLogs[0].Content)
	require.NotContains(t, userLogs[0].Content, "connection refused")
	require.NotContains(t, userLogs[0].Content, "api.x5m5x.com")
	require.NotContains(t, userLogs[0].Content, "194.147.98.184")
	require.NotContains(t, userLogs[0].Content, "secret")
	require.Equal(t, rawContent, adminLogs[0].Content)
}

func TestFormatUserLogsKeepsOriginalStreamStatus(t *testing.T) {
	endError := `Authorization: Bearer sk-terminal-secret from https://api.example.com/v1/responses (request id: upstream-terminal-id)`
	softErrors := []string{
		`authorization: bearer sk-soft-secret (request id: upstream-soft-id)`,
		`dial tcp 192.0.2.10:443: connection refused`,
	}
	logs := []*Log{{
		Type: LogTypeError,
		Other: common.MapToJsonStr(map[string]interface{}{
			"admin_info":   map[string]interface{}{"channel_id": 99},
			"channel_id":   99,
			"channel_name": "admin-only-channel",
			"error":        softErrors[1],
			"stream_status": map[string]interface{}{
				"status":      "error",
				"end_reason":  "scanner_error",
				"end_error":   endError,
				"error_count": 2,
				"errors":      softErrors,
			},
		}),
	}}

	formatUserLogs(logs, 0)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.Equal(t, "Network connection failed or server not responding", parsed["error"])
	streamStatus, ok := parsed["stream_status"].(map[string]interface{})
	require.True(t, ok)
	assert.Equal(t, "error", streamStatus["status"])
	assert.Equal(t, "scanner_error", streamStatus["end_reason"])
	assert.EqualValues(t, 2, streamStatus["error_count"])
	assert.Equal(t, endError, streamStatus["end_error"])

	streamErrors, ok := streamStatus["errors"].([]interface{})
	require.True(t, ok)
	assert.Equal(t, []interface{}{softErrors[0], softErrors[1]}, streamErrors)
	assert.NotContains(t, parsed, "admin_info")
	assert.NotContains(t, parsed, "channel_id")
	assert.NotContains(t, parsed, "channel_name")
}

func TestAuditLogsPreserveHTTPRequestID(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&User{}, &AuditLog{}))
	require.NoError(t, db.Create(&User{Id: 7, Username: "audit-admin", Password: "password"}).Error)

	previousDB := DB
	previousLogDB := LOG_DB
	previousRedisEnabled := common.RedisEnabled
	DB = db
	LOG_DB = db
	common.RedisEnabled = false
	t.Cleanup(func() {
		DB = previousDB
		LOG_DB = previousLogDB
		common.RedisEnabled = previousRedisEnabled
	})

	loginContext, _ := gin.CreateTestContext(httptest.NewRecorder())
	loginContext.Request = httptest.NewRequest("POST", "/api/user/login", nil)
	loginContext.Set(common.RequestIdKey, "http-login-request-id")
	RecordLoginLog(7, common.RoleAdminUser, "audit-admin", "Logged in successfully via 2fa", "127.0.0.1", "login",
		map[string]interface{}{"method": "2fa"}, AuditOther{LoginMethod: "2fa"}, loginContext)

	manageContext, _ := gin.CreateTestContext(httptest.NewRecorder())
	manageContext.Request = httptest.NewRequest("PUT", "/api/option", nil)
	manageContext.Set(common.RequestIdKey, "http-manage-request-id")
	RecordOperationAuditLog(7, common.RoleAdminUser, "Updated system setting RetryTimes", "127.0.0.1", "option.update",
		map[string]interface{}{"key": "RetryTimes", "from": "0", "to": "1"},
		&AuditAdminInfo{AdminID: 7}, &AuditRequestInfo{Method: "PUT", Status: 200, Success: true}, manageContext)

	var loginLog AuditLog
	require.NoError(t, db.Where("category = ?", AuditCategoryLogin).First(&loginLog).Error)
	require.Equal(t, "http-login-request-id", loginLog.RequestId)
	require.Equal(t, "2fa", loginLog.Other.LoginMethod)

	var manageLog AuditLog
	require.NoError(t, db.Where("category = ?", AuditCategoryOperation).First(&manageLog).Error)
	require.Equal(t, "http-manage-request-id", manageLog.RequestId)
	require.NotNil(t, manageLog.Other.AuditInfo)
}

func TestUserConsumeLogHidesStoredStreamConnectionErrors(t *testing.T) {
	logs := []*Log{{Type: LogTypeConsume, Other: `{"stream_status":{"status":"error","end_reason":"scanner_error","end_error":"read tcp backend.test:8080: i/o timeout","errors":["dial tcp backend.test:8080: i/o timeout","Overloaded"]}}`}}
	formatUserLogs(logs, 0)
	assert.JSONEq(t, `{"stream_status":{"status":"error","end_reason":"scanner_error","end_error":"Network connection failed or server not responding","errors":["Network connection failed or server not responding","Overloaded"]}}`, logs[0].Other)
}

func TestTaskPluginLogVisibilityIsRoleSeparated(t *testing.T) {
	other := common.MapToJsonStr(map[string]any{
		"model_price": 1.25,
		"admin_info": map[string]any{
			"task_plugin": map[string]any{
				"key":     "document-parser",
				"name":    "Document Parser",
				"version": "1.2.3",
			},
		},
		"root_info": map[string]any{
			"upstream_task_id": "upstream-private",
			"task_plugin": map[string]any{
				"generation": 42,
			},
		},
	})

	t.Run("user", func(t *testing.T) {
		logs := []*Log{{Other: other}}
		formatUserLogs(logs, 0)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.NotContains(t, parsed, "admin_info")
		assert.NotContains(t, parsed, "root_info")
		assert.Equal(t, 1.25, parsed["model_price"])
	})

	t.Run("admin", func(t *testing.T) {
		logs := []*Log{{Other: other}}
		FormatAdminLogs(logs)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Contains(t, parsed, "admin_info")
		assert.NotContains(t, parsed, "root_info")
	})

	t.Run("root", func(t *testing.T) {
		logs := []*Log{{Other: other}}
		FormatRootLogs(logs)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Contains(t, parsed, "admin_info")
		assert.Contains(t, parsed, "root_info")
	})
}

func TestLegacyLogOtherVisibilityIsRoleSeparated(t *testing.T) {
	other := common.MapToJsonStr(map[string]any{
		"request_path":  "/v1/chat/completions",
		"channel_id":    202,
		"channel_name":  "legacy-secret-channel",
		"channel_type":  1,
		"reject_reason": "legacy-policy-rejection",
		"admin_info": map[string]any{
			"existing_admin_field": "preserved",
		},
		"root_info": map[string]any{
			"upstream_request_id": "upstream-private",
		},
		"audit_info": map[string]any{
			"method": "POST",
		},
	})

	t.Run("user", func(t *testing.T) {
		logs := []*Log{{
			Id:          99,
			ChannelId:   77,
			ChannelName: "resolved-secret-channel",
			Other:       other,
		}}

		formatUserLogs(logs, 10)

		assert.Equal(t, 11, logs[0].Id)
		assert.Zero(t, logs[0].ChannelId)
		assert.Empty(t, logs[0].ChannelName)
		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Equal(t, "/v1/chat/completions", parsed["request_path"])
		for _, key := range []string{
			"channel_id",
			"channel_name",
			"channel_type",
			"reject_reason",
			"admin_info",
			"root_info",
			"audit_info",
		} {
			assert.NotContains(t, parsed, key)
		}
	})

	t.Run("admin", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		FormatAdminLogs(logs)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Equal(t, "legacy-secret-channel", parsed["channel_name"])
		assert.NotContains(t, parsed, "reject_reason")
		assert.NotContains(t, parsed, "root_info")
		assert.Contains(t, parsed, "audit_info")
		adminInfo, ok := parsed["admin_info"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "preserved", adminInfo["existing_admin_field"])
		assert.Equal(t, "legacy-policy-rejection", adminInfo["reject_reason"])
	})

	t.Run("root", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		FormatRootLogs(logs)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Equal(t, "legacy-secret-channel", parsed["channel_name"])
		assert.NotContains(t, parsed, "reject_reason")
		assert.Contains(t, parsed, "root_info")
		assert.Contains(t, parsed, "audit_info")
		adminInfo, ok := parsed["admin_info"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "preserved", adminInfo["existing_admin_field"])
		assert.Equal(t, "legacy-policy-rejection", adminInfo["reject_reason"])
	})
}

func TestLegacyRejectReasonDoesNotOverrideScopedValue(t *testing.T) {
	other := common.MapToJsonStr(map[string]any{
		"reject_reason": "legacy-value",
		"admin_info": map[string]any{
			"reject_reason": "scoped-value",
		},
	})
	logs := []*Log{{Other: other}}

	FormatRootLogs(logs)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.NotContains(t, parsed, "reject_reason")
	adminInfo, ok := parsed["admin_info"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "scoped-value", adminInfo["reject_reason"])
}

func TestLegacyRejectReasonHandlesNullAdminInfo(t *testing.T) {
	logs := []*Log{{Other: `{"reject_reason":"legacy-value","admin_info":null}`}}

	FormatAdminLogs(logs)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.NotContains(t, parsed, "reject_reason")
	adminInfo, ok := parsed["admin_info"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "legacy-value", adminInfo["reject_reason"])
}

func TestLogFormattingPreservesLargeIntegerLexemes(t *testing.T) {
	const other = `{"public_id":9007199254740993,"admin_info":{"admin_id":9007199254740995},"root_info":{"generation":18446744073709551615}}`

	t.Run("user", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		formatUserLogs(logs, 0)

		assert.Contains(t, logs[0].Other, `"public_id":9007199254740993`)
		assert.NotContains(t, logs[0].Other, "admin_id")
		assert.NotContains(t, logs[0].Other, "generation")
	})

	t.Run("admin", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		FormatAdminLogs(logs)

		assert.Contains(t, logs[0].Other, `"public_id":9007199254740993`)
		assert.Contains(t, logs[0].Other, `"admin_id":9007199254740995`)
		assert.NotContains(t, logs[0].Other, "generation")
	})

	t.Run("root", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		FormatRootLogs(logs)

		assert.Equal(t, other, logs[0].Other)
	})

	t.Run("unprivileged", func(t *testing.T) {
		const unprivileged = `{"public_id":9007199254740993,"model_price":0.004}`

		userLogs := []*Log{{Other: unprivileged}}
		formatUserLogs(userLogs, 0)
		assert.Equal(t, unprivileged, userLogs[0].Other)

		adminLogs := []*Log{{Other: unprivileged}}
		FormatAdminLogs(adminLogs)
		assert.Equal(t, unprivileged, adminLogs[0].Other)
	})
}

func TestErrorLogAddressMaskingPreservesHistoryAndPublicLinks(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Log{}, &User{}))
	previousDB, previousLogDB, previousRedis := DB, LOG_DB, common.RedisEnabled
	DB, LOG_DB, common.RedisEnabled = db, db, false
	t.Cleanup(func() {
		DB, LOG_DB, common.RedisEnabled = previousDB, previousLogDB, previousRedis
		sqlDB, err := db.DB()
		require.NoError(t, err)
		require.NoError(t, sqlDB.Close())
	})
	legacyContent := `Post "https://retired.private.example/v1/chat": EOF; Authorization: Bearer legacy-secret`
	require.NoError(t, db.Create(&Log{UserId: 42, TokenId: 7, Type: LogTypeError, Content: legacyContent}).Error)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, "https://private.example.com")
	content := `Invalid request at https://private.example.com/v1/chat?key=current-secret; see https://docs.example.org/errors; api.openai.com; Authorization: Bearer auth-secret`
	RecordErrorLog(c, 42, 17, "test-model", "", "test-token", content, 7, 0, false, "default", nil)

	userLogs, total, err := GetUserLogs(42, LogFilter{}, 0, 20)
	require.NoError(t, err)
	require.EqualValues(t, 2, total)
	tokenLogs, err := GetLogByTokenId(7)
	require.NoError(t, err)
	var exported []*Log
	require.NoError(t, StreamUserLogs(context.Background(), 42, LogFilter{}, func(log *Log) error {
		exported = append(exported, log)
		return nil
	}))
	for name, logs := range map[string][]*Log{"user list": userLogs, "token list": tokenLogs, "export": exported} {
		t.Run(name, func(t *testing.T) {
			require.Len(t, logs, 2)
			assert.Equal(t, "Network connection failed or server not responding", logs[1].Content)
			assert.Contains(t, logs[0].Content, "https://docs.example.org/errors")
			assert.Contains(t, logs[0].Content, "api.openai.com")
			for _, log := range logs {
				assert.NotContains(t, log.Content, "private.example")
				assert.NotContains(t, log.Content, "secret")
				assert.Zero(t, log.ChannelId)
				assert.NotContains(t, log.Other, "admin_info")
			}
		})
	}
	var stored Log
	require.NoError(t, db.Order("id DESC").First(&stored).Error)
	FormatAdminLogs([]*Log{&stored})
	assert.Equal(t, content, stored.Content)
}
