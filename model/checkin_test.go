/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package model

import (
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestUserCheckinAwardsLotteryChancesForFullCalendarMonths(t *testing.T) {
	truncateTables(t)
	checkinSetting := operation_setting.GetCheckinSetting()
	previousSetting := *checkinSetting
	*checkinSetting = operation_setting.CheckinSetting{Enabled: true, MinQuota: 1000, MaxQuota: 1000}
	t.Cleanup(func() { *checkinSetting = previousSetting })

	tests := []struct {
		name        string
		userId      int
		month       time.Time
		lastDay     int
		missingDay  int
		wantChances int
	}{
		{name: "January has 31 days", userId: 801, month: time.Date(2025, time.January, 1, 12, 0, 0, 0, time.Local), lastDay: 31, wantChances: LotteryCheckinRewardChances},
		{name: "February has 28 days", userId: 802, month: time.Date(2025, time.February, 1, 12, 0, 0, 0, time.Local), lastDay: 28, wantChances: LotteryCheckinRewardChances},
		{name: "leap February has 29 days", userId: 803, month: time.Date(2024, time.February, 1, 12, 0, 0, 0, time.Local), lastDay: 29, wantChances: LotteryCheckinRewardChances},
		{name: "an earlier day was missed", userId: 804, month: time.Date(2025, time.January, 1, 12, 0, 0, 0, time.Local), lastDay: 31, missingDay: 15},
		{name: "the month is not complete yet", userId: 805, month: time.Date(2025, time.January, 1, 12, 0, 0, 0, time.Local), lastDay: 30},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			user := User{
				Id: test.userId, Username: fmt.Sprintf("checkin-user-%d", test.userId), AffCode: "checkin-" + test.name,
				Status: common.UserStatusEnabled, Quota: 2000,
			}
			require.NoError(t, DB.Create(&user).Error)
			for day := 1; day < test.lastDay; day++ {
				if day == test.missingDay {
					continue
				}
				date := time.Date(test.month.Year(), test.month.Month(), day, 0, 0, 0, 0, time.Local)
				require.NoError(t, DB.Create(&Checkin{
					UserId: test.userId, CheckinDate: date.Format("2006-01-02"),
					QuotaAwarded: 1000, CreatedAt: date.Unix(),
				}).Error)
			}

			checkinDate := time.Date(test.month.Year(), test.month.Month(), test.lastDay, 12, 0, 0, 0, time.Local)
			checkin, err := userCheckinAt(test.userId, checkinDate)
			require.NoError(t, err)
			assert.Equal(t, test.wantChances, checkin.LotteryChancesAwarded)

			var grants []LotteryChanceGrant
			require.NoError(t, DB.Where("user_id = ?", test.userId).Find(&grants).Error)
			if test.wantChances > 0 {
				require.Len(t, grants, 1)
				assert.Equal(t, LotteryCheckinRewardChances, grants[0].Chances)
				assert.Equal(t, LotteryGrantTypeCheckinMonth, grants[0].Type)
			} else {
				assert.Empty(t, grants)
			}

			_, err = userCheckinAt(test.userId, checkinDate)
			require.Error(t, err)
			require.NoError(t, DB.Where("user_id = ?", test.userId).Find(&grants).Error)
			expectedGrants := 0
			if test.wantChances > 0 {
				expectedGrants = 1
			}
			assert.Len(t, grants, expectedGrants)
		})
	}
}

func TestUserCheckinAwardsARewardForEachFullMonth(t *testing.T) {
	truncateTables(t)
	checkinSetting := operation_setting.GetCheckinSetting()
	previousSetting := *checkinSetting
	*checkinSetting = operation_setting.CheckinSetting{Enabled: true, MinQuota: 1000, MaxQuota: 1000}
	t.Cleanup(func() { *checkinSetting = previousSetting })

	userId := 806
	user := User{
		Id: userId, Username: "checkin-two-months", AffCode: "checkin-two-months",
		Status: common.UserStatusEnabled, Quota: 2000,
	}
	require.NoError(t, DB.Create(&user).Error)

	for month, lastDay := range []int{31, 28} {
		monthStart := time.Date(2025, time.January+time.Month(month), 1, 0, 0, 0, 0, time.Local)
		for day := 1; day < lastDay; day++ {
			date := time.Date(monthStart.Year(), monthStart.Month(), day, 0, 0, 0, 0, monthStart.Location())
			require.NoError(t, DB.Create(&Checkin{
				UserId: userId, CheckinDate: date.Format("2006-01-02"),
				QuotaAwarded: 1000, CreatedAt: date.Unix(),
			}).Error)
		}

		checkin, err := userCheckinAt(userId, time.Date(monthStart.Year(), monthStart.Month(), lastDay, 12, 0, 0, 0, monthStart.Location()))
		require.NoError(t, err)
		assert.Equal(t, LotteryCheckinRewardChances, checkin.LotteryChancesAwarded)
	}

	var grants []LotteryChanceGrant
	require.NoError(t, DB.Where("user_id = ?", userId).Order("event_key").Find(&grants).Error)
	require.Len(t, grants, 2)
	assert.Equal(t, "checkin-full-month:806:2025-01", grants[0].EventKey)
	assert.Equal(t, "checkin-full-month:806:2025-02", grants[1].EventKey)
}

func TestUserCheckinCreditsCachedQuotaBeforeReturning(t *testing.T) {
	truncateTables(t)
	useUserCacheMiniRedis(t)
	checkinSetting := operation_setting.GetCheckinSetting()
	previousSetting := *checkinSetting
	*checkinSetting = operation_setting.CheckinSetting{Enabled: true, MinQuota: 1000, MaxQuota: 1000}
	t.Cleanup(func() { *checkinSetting = previousSetting })

	user := createReserveTestUser(t, 2000)
	cached, err := GetUserCache(user.Id)
	require.NoError(t, err)
	require.Equal(t, 2000, cached.Quota)

	date := time.Date(2025, time.January, 15, 12, 0, 0, 0, time.Local)
	checkin, err := userCheckinAt(user.Id, date)
	require.NoError(t, err)
	assert.Equal(t, 1000, checkin.QuotaAwarded)
	cached, err = cacheGetUserBase(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 3000, cached.Quota, "the committed reward must be available as soon as check-in returns")
	assert.Equal(t, 3000, getUserQuotaFromDB(t, user.Id))

	_, err = userCheckinAt(user.Id, date)
	require.Error(t, err)
	cached, err = cacheGetUserBase(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 3000, cached.Quota, "a duplicate check-in must not credit the cache again")
	assert.Equal(t, 3000, getUserQuotaFromDB(t, user.Id))
}

func TestCheckinMonthlyLotteryGrantDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var dialector gorm.Dialector
			databaseType := common.DatabaseType(dialect)
			switch dialect {
			case "sqlite":
				dialector = sqlite.Open(":memory:")
			case "mysql":
				dsn := strings.TrimSpace(os.Getenv("TEST_MYSQL_DSN"))
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				dialector = mysql.Open(dsn)
			case "postgres":
				dsn := strings.TrimSpace(os.Getenv("TEST_POSTGRES_DSN"))
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				dialector = postgres.New(postgres.Config{
					DSN: dsn, PreferSimpleProtocol: true,
				})
			}

			db, err := gorm.Open(dialector, &gorm.Config{})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })

			var version string
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("%s %s", dialect, version)

			oldDB, oldLogDB := DB, LOG_DB
			oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
			DB, LOG_DB = db, db
			common.SetDatabaseTypes(databaseType, databaseType)
			initCol()
			t.Cleanup(func() {
				DB, LOG_DB = oldDB, oldLogDB
				common.SetDatabaseTypes(oldMainType, oldLogType)
				initCol()
			})
			require.NoError(t, db.AutoMigrate(&User{}, &Checkin{}, &LotteryChanceGrant{}))

			checkinSetting := operation_setting.GetCheckinSetting()
			previousSetting := *checkinSetting
			*checkinSetting = operation_setting.CheckinSetting{Enabled: true, MinQuota: 1, MaxQuota: 1}
			t.Cleanup(func() { *checkinSetting = previousSetting })

			for _, quota := range []int{1, 0} {
				t.Run(fmt.Sprintf("quota_%d", quota), func(t *testing.T) {
					checkinSetting.MinQuota, checkinSetting.MaxQuota = quota, quota
					user := User{
						Username: "checkin-" + common.GetUUID(), AffCode: common.GetUUID(),
						Status: common.UserStatusEnabled, Quota: 100,
					}
					require.NoError(t, DB.Create(&user).Error)
					t.Cleanup(func() {
						DB.Where("user_id = ?", user.Id).Delete(&Checkin{})
						DB.Where("user_id = ?", user.Id).Delete(&LotteryChanceGrant{})
						DB.Delete(&user)
					})

					month := time.Date(2025, time.February, 1, 0, 0, 0, 0, time.Local)
					for day := 1; day < 28; day++ {
						date := time.Date(month.Year(), month.Month(), day, 0, 0, 0, 0, month.Location())
						require.NoError(t, DB.Create(&Checkin{
							UserId: user.Id, CheckinDate: date.Format("2006-01-02"),
							QuotaAwarded: 1, CreatedAt: date.Unix(),
						}).Error)
					}

					checkin, err := userCheckinAt(user.Id, time.Date(2025, time.February, 28, 12, 0, 0, 0, time.Local))
					require.NoError(t, err)
					assert.Equal(t, quota, checkin.QuotaAwarded)
					assert.Equal(t, LotteryCheckinRewardChances, checkin.LotteryChancesAwarded)
					require.NoError(t, DB.First(&user, user.Id).Error)
					assert.Equal(t, 100+quota, user.Quota)
					_, err = userCheckinAt(user.Id, time.Date(2025, time.February, 28, 12, 0, 0, 0, time.Local))
					require.Error(t, err, "duplicate check-in must not award again")

					var grant LotteryChanceGrant
					require.NoError(t, DB.Where("user_id = ?", user.Id).First(&grant).Error)
					assert.Equal(t, LotteryGrantTypeCheckinMonth, grant.Type)
					assert.Equal(t, LotteryCheckinRewardChances, grant.Chances)
					var grants int64
					require.NoError(t, DB.Model(&LotteryChanceGrant{}).Where("user_id = ?", user.Id).Count(&grants).Error)
					assert.EqualValues(t, 1, grants)

					require.NoError(t, DB.Delete(&user).Error)
					_, err = userCheckinAt(user.Id, time.Date(2025, time.March, 1, 12, 0, 0, 0, time.Local))
					require.Error(t, err, "a missing user must fail even when the reward is zero")
					var checkins int64
					require.NoError(t, DB.Model(&Checkin{}).
						Where("user_id = ? AND checkin_date = ?", user.Id, "2025-03-01").Count(&checkins).Error)
					assert.Zero(t, checkins, "a failed quota update must roll back the check-in")
				})
			}
		})
	}
}
