package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/internal/testdb"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDecemberCheckinBackfillDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var dsn, sqlitePath string
			if dialect == "sqlite" {
				sqlitePath = filepath.Join(t.TempDir(), "checkin.db")
				require.NoError(t, os.WriteFile(sqlitePath, nil, 0600))
			} else {
				envName := "TEST_MYSQL_DSN"
				if dialect == "postgres" {
					envName = "TEST_POSTGRES_DSN"
				}
				dsn = os.Getenv(envName)
				if dsn == "" {
					t.Skip(envName + " is not configured")
				}
				dsn = testdb.IsolatedDSN(t, dialect)
			}
			db, err := openBackfillDatabase(dsn, sqlitePath)
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
			var version string
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("%s %s", dialect, version)
			require.NoError(t, db.AutoMigrate(&model.User{}, &model.Checkin{}, &model.LotteryChanceGrant{}))
			// These DSNs must point to dedicated empty test databases.
			var usersBefore int64
			require.NoError(t, db.Unscoped().Model(&model.User{}).Count(&usersBefore).Error)
			require.Zero(t, usersBefore, "use a dedicated empty test database")
			users := []model.User{
				{Id: 1, Username: "partial", AffCode: "partial", Quota: 1234, Status: 1},
				{Id: 2, Username: "disabled", AffCode: "disabled", Quota: 500, Status: 2},
				{Id: 3, Username: "complete", AffCode: "complete", Quota: 700, Status: 1},
				{Id: 4, Username: "deleted", AffCode: "deleted", Quota: 900, Status: 1},
			}
			require.NoError(t, db.Create(&users).Error)
			require.NoError(t, db.Delete(&users[3]).Error)
			require.NoError(t, db.Unscoped().Order("id").Find(&users).Error)
			original := []model.Checkin{
				{UserId: 1, CheckinDate: "2026-12-02", QuotaAwarded: 100, CreatedAt: 123},
				{UserId: 1, CheckinDate: "2026-11-30", QuotaAwarded: 200, CreatedAt: 456},
				{UserId: 1, CheckinDate: "2026-12-08", QuotaAwarded: 300, CreatedAt: 789},
			}
			for day := range 7 {
				original = append(original, model.Checkin{
					UserId: 3, CheckinDate: fmt.Sprintf("2026-12-%02d", day+1), QuotaAwarded: 10, CreatedAt: 123,
				})
			}
			require.NoError(t, db.Create(&original).Error)
			grant := model.LotteryChanceGrant{EventKey: "existing", UserId: 1, Chances: 3, Consumed: 1}
			require.NoError(t, db.Create(&grant).Error)
			ctx := context.Background()

			preview, err := backfillDecemberCheckins(ctx, db, false)
			require.NoError(t, err)
			assert.Equal(t, backfillSummary{Users: 3, Existing: 8, Missing: 13}, preview)
			var records []model.Checkin
			require.NoError(t, db.Order("id").Find(&records).Error)
			assert.Equal(t, original, records, "preview must not insert or edit check-ins")

			applied, err := backfillDecemberCheckins(ctx, db, true)
			require.NoError(t, err)
			assert.Equal(t, backfillSummary{Users: 3, Existing: 8, Missing: 13, Inserted: 13}, applied)
			repeated, err := backfillDecemberCheckins(ctx, db, true)
			require.NoError(t, err)
			assert.Equal(t, backfillSummary{Users: 3, Existing: 21}, repeated)

			require.NoError(t, db.Order("id").Find(&records).Error)
			require.Len(t, records, len(original)+13)
			assert.Equal(t, original, records[:len(original)], "existing dates, rewards and timestamps must survive")
			for _, record := range records[len(original):] {
				assert.Zero(t, record.QuotaAwarded)
				assert.GreaterOrEqual(t, record.CheckinDate, "2026-12-01")
				assert.LessOrEqual(t, record.CheckinDate, "2026-12-07")
				assert.NotEqual(t, 4, record.UserId, "deleted users must not be repaired")
			}
			for _, userID := range []int{1, 2, 3} {
				var days []string
				require.NoError(t, db.Model(&model.Checkin{}).
					Where("user_id = ? AND checkin_date BETWEEN ? AND ?", userID, "2026-12-01", "2026-12-07").
					Order("checkin_date").Pluck("checkin_date", &days).Error)
				assert.Equal(t, []string{"2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"}, days)
			}
			var afterUsers []model.User
			require.NoError(t, db.Unscoped().Order("id").Find(&afterUsers).Error)
			assert.Equal(t, users, afterUsers, "wallets and user data must not change")
			var grants []model.LotteryChanceGrant
			require.NoError(t, db.Find(&grants).Error)
			assert.Equal(t, []model.LotteryChanceGrant{grant}, grants, "no lottery chances are granted early")
		})
	}
}

func TestBackfillRefusesMissingSQLiteDatabase(t *testing.T) {
	db, err := openBackfillDatabase("", filepath.Join(t.TempDir(), "missing.db"))
	require.Error(t, err)
	assert.Nil(t, db)
}
