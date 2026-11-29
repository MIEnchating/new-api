package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm/clause"
)

func TestTaskBillingCutoverAcrossDatabases(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dsn := os.Getenv("TEST_MYSQL_DSN")
			if dialect == "postgres" {
				dsn = os.Getenv("TEST_POSTGRES_DSN")
			}
			if dialect == "sqlite" {
				dsn = "local"
				previous := common.SQLitePath
				common.SQLitePath = filepath.Join(t.TempDir(), "cutover.db")
				t.Cleanup(func() { common.SQLitePath = previous })
			}
			if dsn == "" {
				t.Skip("test database DSN is not configured")
			}
			t.Setenv("CUTOVER_TEST_DSN", dsn)
			db, _, err := chooseDB("CUTOVER_TEST_DSN", false)
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
			require.NoError(t, db.Migrator().DropTable(&Task{}, &Option{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&Task{}, &Option{})) })
			require.NoError(t, db.AutoMigrate(&Task{}, &Option{}))
			legacy := Task{TaskID: "legacy-billing", Status: TaskStatusInProgress, Quota: 12345}
			require.NoError(t, db.Create(&legacy).Error)
			raw := `{"billing_context":{"billing_mode":"per_second","model_price":0.4,"group_ratio":1,"other_ratios":{"seconds":5},"second_price_snapshot":{"base_price":0.4,"prices":{"720p":0.8},"resolution":"720p"}}}`
			require.NoError(t, db.Model(&Task{}).Where("id = ?", legacy.ID).Update("private_data", raw).Error)
			require.NoError(t, db.Create(&[]Option{
				{Key: "billing_setting.billing_mode", Value: `{"video":"per_second"}`},
				{Key: "ModelPrice", Value: `{"video":0.4}`},
				{Key: "ModelSecondPrice", Value: `{"video":{"prices":{"720p":0.8}}}`},
			}).Error)
			for range 2 {
				require.NoError(t, db.AutoMigrate(&Task{}, &Option{}))
			}
			var mode Option
			require.NoError(t, db.Where(clause.Eq{Column: "key", Value: "billing_setting.billing_mode"}).First(&mode).Error)
			assert.JSONEq(t, `{"video":"per_second"}`, mode.Value)
			var stored Task
			require.NoError(t, db.First(&stored, legacy.ID).Error)
			assert.Equal(t, legacy.Status, stored.Status)
			assert.Equal(t, legacy.Quota, stored.Quota)
			require.NotNil(t, stored.PrivateData.BillingContext)
			require.NotNil(t, stored.PrivateData.BillingContext.SecondPriceSnapshot)
			assert.Equal(t, "per_second", stored.PrivateData.BillingContext.BillingMode)
			assert.Equal(t, 0.8, stored.PrivateData.BillingContext.SecondPriceSnapshot.PriceFor("720P"))
		})
	}
}
