/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestBuildTokenUsageLabelsFollowUserLanguage(t *testing.T) {
	require.NoError(t, i18n.Init())

	tests := []struct {
		language       string
		accountBalance string
		keyQuota       string
	}{
		{language: "zh", accountBalance: "账户余额", keyQuota: "Key 额度"},
		{language: "zh-TW", accountBalance: "帳戶餘額", keyQuota: "Key 額度"},
		{language: "en", accountBalance: "Account Balance", keyQuota: "Key Quota"},
	}

	for _, tt := range tests {
		t.Run(tt.language, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			common.SetContextKey(c, constant.ContextKeyUserSetting, dto.UserSetting{Language: tt.language})
			labels := buildTokenUsageLabels(c)
			require.Equal(t, tt.accountBalance, labels["account_balance"])
			require.Equal(t, tt.keyQuota, labels["key_quota"])
		})
	}
}

func TestBuildTokenUsageDataIncludesAccountAndKeyQuota(t *testing.T) {
	token := &model.Token{
		Name:                "limited-key",
		AllowUserQuotaQuery: true,
		RemainQuota:         4_000_000,
		UsedQuota:           1_000_000,
		UnlimitedQuota:      false,
	}

	labels := gin.H{
		"account_balance": "账户余额",
		"key_quota":       "Key 额度",
		"api_key":         "API 密钥",
	}
	data := buildTokenUsageData(token, 12_500_000, 0, labels)
	account, ok := data["account"].(gin.H)
	require.True(t, ok)
	require.Equal(t, 12_500_000, account["total_available"])
	require.NotContains(t, account, "name")
	require.NotContains(t, account, "group")
	require.Equal(t, 5_000_000, data["total_granted"])
	require.Equal(t, 1_000_000, data["total_used"])
	require.Equal(t, 4_000_000, data["total_available"])
	require.Equal(t, false, data["unlimited_quota"])
	require.Equal(t, common.QuotaPerUnit, data["quota_per_unit"])
	require.Equal(t, labels, data["labels"])

	token.AllowUserQuotaQuery = false
	data = buildTokenUsageData(token, 12_500_000, 0, labels)
	require.NotContains(t, data, "account")
	require.Equal(t, 4_000_000, data["total_available"])
}

func TestGetTokenUsageUsesAuthenticatedTokenID(t *testing.T) {
	require.NoError(t, i18n.Init())
	db := setupTokenControllerTestDB(t)
	token := &model.Token{
		UserId:         42,
		Name:           "usage-key",
		Key:            "base-key",
		Status:         common.TokenStatusEnabled,
		ExpiredTime:    -1,
		RemainQuota:    3_000_000,
		UsedQuota:      1_000_000,
		UnlimitedQuota: false,
	}
	require.NoError(t, db.AutoMigrate(&model.User{}))
	require.NoError(t, db.Create(&model.User{Id: 42, Username: "usage-owner", Quota: 9_000_000}).Error)
	token.AllowUserQuotaQuery = true
	require.NoError(t, db.Create(token).Error)

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/usage/token/", nil)
	// The read-only auth middleware accepts routing suffixes and stores the
	// authenticated token ID. The handler must not try to parse this key again.
	c.Request.Header.Set("Authorization", "Bearer sk-base-key-92")
	c.Set("token_id", token.Id)
	common.SetContextKey(c, constant.ContextKeyUserQuota, 9_000_000)
	common.SetContextKey(c, constant.ContextKeyUserSetting, dto.UserSetting{Language: "zh"})

	GetTokenUsage(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Code bool `json:"code"`
		Data struct {
			Name           string  `json:"name"`
			TotalAvailable int     `json:"total_available"`
			QuotaPerUnit   float64 `json:"quota_per_unit"`
			Account        struct {
				TotalAvailable int `json:"total_available"`
			} `json:"account"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Code)
	require.Equal(t, "usage-key", response.Data.Name)
	require.Equal(t, 3_000_000, response.Data.TotalAvailable)
	require.Equal(t, common.QuotaPerUnit, response.Data.QuotaPerUnit)
	require.Equal(t, 9_000_000, response.Data.Account.TotalAvailable)
}

func TestMagpieUsageRespectsAccountPermissionAndUnlimitedKeys(t *testing.T) {
	require.NoError(t, i18n.Init())
	db := setupTokenControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.User{}))
	require.NoError(t, db.Create(&model.User{Id: 42, Username: "magpie-owner", Quota: 8_000_000, UsedQuota: 2_000_000}).Error)
	previousUnit := common.QuotaPerUnit
	t.Cleanup(func() { common.QuotaPerUnit = previousUnit })
	common.QuotaPerUnit = 1_000_000
	for _, tc := range []struct {
		name             string
		allow, unlimited bool
		want             string
	}{
		{"both limits", true, false, `{"user":{"left":8,"used":2,"total":10},"key":{"left":3,"used":1,"total":4}}`},
		{"key only", false, false, `{"key":{"left":3,"used":1,"total":4}}`},
		{"unlimited", true, true, `{"user":{"left":8,"used":2,"total":10},"key":{"used":1}}`},
		{"unlimited without account access", false, true, `{"key":{"used":1}}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token := &model.Token{UserId: 42, Name: tc.name, Key: tc.name, Status: common.TokenStatusEnabled, ExpiredTime: -1,
				AllowUserQuotaQuery: tc.allow, UnlimitedQuota: tc.unlimited, RemainQuota: 3_000_000, UsedQuota: 1_000_000}
			require.NoError(t, db.Create(token).Error)
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/usage/token/?format=magpie", nil)
			c.Set("token_id", token.Id)
			GetTokenUsage(c)
			require.Equal(t, http.StatusOK, recorder.Code)
			assert.JSONEq(t, tc.want, recorder.Body.String())
		})
	}
}
