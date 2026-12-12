package model

import (
	"fmt"
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func setLotteryPrizePoolForTest(t *testing.T, prizes []LotteryPrize) {
	t.Helper()
	data, err := common.Marshal(prizes)
	require.NoError(t, err)
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	oldValue, existed := common.OptionMap[LotteryPrizePoolOptionKey]
	common.OptionMap[LotteryPrizePoolOptionKey] = string(data)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		defer common.OptionMapRWMutex.Unlock()
		if existed {
			common.OptionMap[LotteryPrizePoolOptionKey] = oldValue
		} else {
			delete(common.OptionMap, LotteryPrizePoolOptionKey)
		}
	})
}

func setLotteryConfigForTest(t *testing.T, config LotteryConfig) {
	t.Helper()
	data, err := common.Marshal(config)
	require.NoError(t, err)
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	oldValue, existed := common.OptionMap[LotteryConfigOptionKey]
	common.OptionMap[LotteryConfigOptionKey] = string(data)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		defer common.OptionMapRWMutex.Unlock()
		if existed {
			common.OptionMap[LotteryConfigOptionKey] = oldValue
		} else {
			delete(common.OptionMap, LotteryConfigOptionKey)
		}
	})
}

func setupLotteryTest(t *testing.T) (int, time.Time) {
	t.Helper()
	t.Cleanup(func() {
		for _, record := range []any{
			&LotteryDraw{}, &LotteryChanceGrant{}, &LotteryDailyActivity{},
			&LotteryProfile{}, &LotteryCampaign{}, &BillingTransaction{},
			&AffiliateReward{}, &TopUp{}, &Log{}, &User{},
		} {
			require.NoError(t, DB.Unscoped().Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(record).Error)
		}
	})
	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 100
	setLotteryPrizePoolForTest(t, lotteryPrizePool())
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
	})
	user := User{
		Id: 61, Username: "lottery-user", AffCode: "lottery_aff",
		Status: common.UserStatusEnabled, Quota: 1000,
	}
	require.NoError(t, DB.Create(&user).Error)
	now := time.Date(2026, time.August, 16, 12, 0, 0, 0, time.Local)
	require.NoError(t, DB.Create(&LotteryCampaign{
		Id: 1, StartedAt: lotteryDayStart(
			time.Date(2026, time.August, 10, 12, 0, 0, 0, time.Local),
		).Unix(),
	}).Error)
	return user.Id, now
}

func addLotteryConsumeLog(
	t *testing.T,
	userId int,
	at time.Time,
	quota int,
) {
	t.Helper()
	require.NoError(t, LOG_DB.Create(&Log{
		UserId: userId, Type: LogTypeConsume,
		CreatedAt: at.Unix(), Quota: quota,
		RequestId: common.GetUUID(),
	}).Error)
}

func TestLotteryStatusAwardsWeeklyAndStreakChancesIdempotently(
	t *testing.T,
) {
	userId, now := setupLotteryTest(t)
	for offset := 0; offset < 7; offset++ {
		day := time.Date(
			2026, time.August, 10+offset, 15, 0, 0, 0, time.Local,
		)
		addLotteryConsumeLog(t, userId, day, 20*100)
	}

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 6, status.AvailableChances)
	assert.Equal(t, 140*100, status.WeeklySpendQuota)
	assert.Equal(t, 2, status.WeeklyEarnedChances)
	assert.True(t, status.TodayActive)
	assert.Equal(t, 7, status.CurrentStreak)

	repeated, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 6, repeated.AvailableChances)
	var grantCount int64
	require.NoError(t, DB.Model(&LotteryChanceGrant{}).
		Where("user_id = ?", userId).
		Count(&grantCount).Error)
	assert.EqualValues(t, 4, grantCount)
}

func TestLotteryWeeklySpendChancesAreCappedAtFive(t *testing.T) {
	userId, now := setupLotteryTest(t)
	addLotteryConsumeLog(t, userId, now, 400*100)

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 5, status.WeeklyEarnedChances)
	assert.Equal(t, 5, status.AvailableChances)
}

func TestLotteryAccountingRegressionsAcrossDatabases(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			if dialect != "sqlite" {
				var driver gorm.Dialector
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dialect == "postgres" {
					dsn = os.Getenv("TEST_POSTGRES_DSN")
				}
				if dsn == "" {
					t.Skip("test database DSN is not configured")
				}
				if dialect == "mysql" {
					driver = mysql.Open(dsn)
				} else {
					driver = postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
				}
				db, err := gorm.Open(driver, &gorm.Config{})
				require.NoError(t, err)
				sqlDB, err := db.DB()
				require.NoError(t, err)
				sqlDB.SetMaxOpenConns(1)
				previousDB, previousLogDB := DB, LOG_DB
				previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
				DB, LOG_DB = db, db
				common.SetDatabaseTypes(common.DatabaseType(dialect), common.DatabaseType(dialect))
				initCol()
				t.Cleanup(func() {
					assert.NoError(t, sqlDB.Close())
					DB, LOG_DB = previousDB, previousLogDB
					common.SetDatabaseTypes(previousMainType, previousLogType)
					initCol()
				})
				require.NoError(t, db.AutoMigrate(
					&User{}, &Log{}, &TopUp{}, &BillingTransaction{}, &AffiliateReward{},
					&LotteryCampaign{}, &LotteryProfile{}, &LotteryDailyActivity{}, &LotteryChanceGrant{}, &LotteryDraw{},
				))
			}
			var version string
			versionSQL := "SELECT version()"
			if dialect == "sqlite" {
				versionSQL = "SELECT sqlite_version()"
			}
			require.NoError(t, DB.Raw(versionSQL).Scan(&version).Error)
			t.Logf("%s %s", dialect, version)

			t.Run("batch consumes grants and accounts for every prize", func(t *testing.T) {
				userID, now := setupLotteryTest(t)
				config := defaultLotteryConfig()
				config.Rules.PityDrawLimit = 0
				setLotteryConfigForTest(t, config)
				for i, count := range []int{30, 70} {
					require.NoError(t, DB.Create(&LotteryChanceGrant{
						EventKey: fmt.Sprintf("batch-grant-%d", i), UserId: userID,
						Type: LotteryGrantTypeManual, Chances: count, CreatedAt: now.Unix(),
					}).Error)
				}
				rolls := make([]int, 100)
				for i := range rolls {
					if i%2 == 1 {
						rolls[i] = 99
					}
				}
				result, err := drawLotteriesAt(userID, now, rolls)
				require.NoError(t, err)
				require.Len(t, result.Draws, 100)
				assert.Equal(t, result.Draws[99], result.Draw)
				assert.Zero(t, result.Status.AvailableChances)
				require.Len(t, result.Status.RecentDraws, 10)
				assert.Equal(t, result.Draw.Id, result.Status.RecentDraws[0].Id)
				var user User
				require.NoError(t, DB.First(&user, userID).Error)
				assert.Equal(t, 6000, user.Quota)
				var grants []LotteryChanceGrant
				require.NoError(t, DB.Where("user_id = ?", userID).Find(&grants).Error)
				for _, grant := range grants {
					assert.Equal(t, grant.Chances, grant.Consumed)
				}
				var entries []BillingTransaction
				require.NoError(t, DB.Where("user_id = ?", userID).Find(&entries).Error)
				require.Len(t, entries, 50)
				for i, draw := range result.Draws {
					if i%2 == 1 {
						assert.Zero(t, draw.Quota)
						assert.Equal(t, LotteryDrawStatusNoPrize, draw.Status)
						continue
					}
					assert.Equal(t, 100, draw.Quota)
					assert.Equal(t, draw.EventKey, entries[i/2].EventKey)
					assert.Equal(t, draw.Quota, entries[i/2].Quota)
				}
				_, err = drawLotteriesAt(userID, now, []int{0})
				assert.ErrorIs(t, err, ErrNoLotteryChances)
			})

			t.Run("guarantee counts lower prizes and resets on a grand prize", func(t *testing.T) {
				userID, now := setupLotteryTest(t)
				config := defaultLotteryConfig()
				config.Rules.PityDrawLimit = 3
				config.Prizes = []LotteryPrize{
					{Type: "disabled", Amount: 50},
					{Type: "large", Amount: 8, Probability: 5},
					{Type: "large_tie", Amount: 8, Probability: 10},
					{Type: "small", Amount: 2, Probability: 40},
					{Type: LotteryPrizeNone, Probability: 45},
				}
				setLotteryConfigForTest(t, config)
				require.NoError(t, DB.Create(&LotteryChanceGrant{
					EventKey: "guarantee-grant", UserId: userID,
					Type: LotteryGrantTypeManual, Chances: 9, CreatedAt: now.Unix(),
				}).Error)
				for i := range 2 {
					require.NoError(t, DB.Create(&LotteryDraw{
						EventKey: fmt.Sprintf("historic-small-prize-%d", i), UserId: userID,
						Prize: "small", Quota: 200, Status: LotteryDrawStatusAwarded, CreatedAt: now.Add(-time.Hour).Unix(),
					}).Error)
				}
				status, err := getLotteryStatusAt(userID, now)
				require.NoError(t, err)
				assert.Equal(t, 1, status.PityDrawsRemaining)

				first, err := drawLotteryAt(userID, now, 30)
				require.NoError(t, err)
				assert.Equal(t, "large", first.Draw.Prize)
				assert.Equal(t, 3, first.Status.PityDrawsRemaining)

				batch, err := drawLotteriesAt(userID, now, []int{30, 7, 99, 30, 7, 99, 30})
				require.NoError(t, err)
				require.Len(t, batch.Draws, 7)
				for i, want := range []string{"small", "large_tie", LotteryPrizeNone, "small", "large_tie", LotteryPrizeNone, "small"} {
					assert.Equal(t, want, batch.Draws[i].Prize)
				}
				assert.Equal(t, 1, batch.Status.PityDrawsRemaining)
				last, err := drawLotteryAt(userID, now, 99)
				require.NoError(t, err)
				assert.Equal(t, "large", last.Draw.Prize)
				assert.Equal(t, 3, last.Status.PityDrawsRemaining)
				assert.Zero(t, last.Status.AvailableChances)
				var user User
				require.NoError(t, DB.First(&user, userID).Error)
				assert.Equal(t, 4800, user.Quota)
				var entries []BillingTransaction
				require.NoError(t, DB.Where("user_id = ?", userID).Order("id ASC").Find(&entries).Error)
				require.Len(t, entries, 7)
				assert.Equal(t, last.Draw.EventKey, entries[6].EventKey)
				assert.Equal(t, 800, entries[6].Quota)
			})

			t.Run("ten draws carry progress across batches and only upgrade the due draw", func(t *testing.T) {
				userID, now := setupLotteryTest(t)
				require.NoError(t, DB.Create(&LotteryChanceGrant{
					EventKey: "ten-draw-guarantee", UserId: userID,
					Type: LotteryGrantTypeManual, Chances: 12, CreatedAt: now.Unix(),
				}).Error)
				first, err := drawLotteriesAt(userID, now, []int{99, 50})
				require.NoError(t, err)
				require.Equal(t, 8, first.Status.PityDrawsRemaining)
				batch, err := drawLotteriesAt(userID, now, []int{0, 50, 1, 2, 3, 99, 4, 99, 5, 69})
				require.NoError(t, err)
				require.Len(t, batch.Draws, 10)
				var total int
				for i, want := range []int{100, 500, 100, 100, 100, 0, 100, 800, 100, 500} {
					assert.Equal(t, want, batch.Draws[i].Quota, "draw %d", i+1)
					total += batch.Draws[i].Quota
				}
				assert.Equal(t, 2400, total)
				assert.Equal(t, 8, batch.Status.PityDrawsRemaining)
				assert.Zero(t, batch.Status.AvailableChances)
			})

			t.Run("batch rolls back an earlier guaranteed prize when a later credit fails", func(t *testing.T) {
				userID, now := setupLotteryTest(t)
				config := defaultLotteryConfig()
				config.Rules.PityDrawLimit = 1
				setLotteryConfigForTest(t, config)
				grant := LotteryChanceGrant{EventKey: "batch-rollback", UserId: userID,
					Type: LotteryGrantTypeManual, Chances: 10, CreatedAt: now.Unix()}
				require.NoError(t, DB.Create(&grant).Error)
				require.NoError(t, DB.Model(&User{}).Where("id = ?", userID).
					Update("quota", common.MaxWalletQuota-1200).Error)
				_, err := drawLotteriesAt(userID, now, []int{99, 99})
				require.ErrorIs(t, err, ErrTopUpQuotaLimitExceeded)
				var user User
				require.NoError(t, DB.First(&user, userID).Error)
				assert.Equal(t, common.MaxWalletQuota-1200, user.Quota)
				require.NoError(t, DB.First(&grant, grant.Id).Error)
				assert.Zero(t, grant.Consumed)
				for _, record := range []any{&LotteryDraw{}, &BillingTransaction{}} {
					var count int64
					require.NoError(t, DB.Model(record).Where("user_id = ?", userID).Count(&count).Error)
					assert.Zero(t, count)
				}
			})

			t.Run("zero threshold keeps ordinary draw results", func(t *testing.T) {
				userID, now := setupLotteryTest(t)
				config := defaultLotteryConfig()
				config.Rules.PityDrawLimit = 0
				setLotteryConfigForTest(t, config)
				require.NoError(t, DB.Create(&LotteryChanceGrant{
					EventKey: "guarantee-disabled-grant", UserId: userID,
					Type: LotteryGrantTypeManual, Chances: 11, CreatedAt: now.Unix(),
				}).Error)
				rolls := make([]int, 11)
				for i := range rolls {
					rolls[i] = 99
				}
				result, err := drawLotteriesAt(userID, now, rolls)
				require.NoError(t, err)
				require.Len(t, result.Draws, 11)
				assert.Zero(t, result.Status.PityDrawsRemaining)
				for _, draw := range result.Draws {
					assert.Equal(t, LotteryDrawStatusNoPrize, draw.Status)
				}
			})

			t.Run("batch with insufficient chances leaves the wallet and chances unchanged", func(t *testing.T) {
				userID, now := setupLotteryTest(t)
				grant := LotteryChanceGrant{EventKey: "batch-insufficient", UserId: userID,
					Type: LotteryGrantTypeManual, Chances: 9, CreatedAt: now.Unix()}
				require.NoError(t, DB.Create(&grant).Error)
				_, err := drawLotteriesAt(userID, now, make([]int, 10))
				require.ErrorIs(t, err, ErrNoLotteryChances)
				require.NoError(t, DB.First(&grant, grant.Id).Error)
				assert.Zero(t, grant.Consumed)
				var user User
				require.NoError(t, DB.First(&user, userID).Error)
				assert.Equal(t, 1000, user.Quota)
				var count int64
				require.NoError(t, DB.Model(&LotteryDraw{}).Where("user_id = ?", userID).Count(&count).Error)
				assert.Zero(t, count)
			})

			t.Run("missed weeks are awarded once with independent caps", func(t *testing.T) {
				userID, sunday := setupLotteryTest(t)
				config := defaultLotteryConfig()
				config.Rules.StreakRewards = nil
				setLotteryConfigForTest(t, config)
				addLotteryConsumeLog(t, userID, sunday, 50*100)
				addLotteryConsumeLog(t, userID, sunday.AddDate(0, 0, 7), 400*100)
				now := sunday.AddDate(0, 0, 8)
				for range 2 {
					status, err := getLotteryStatusAt(userID, now)
					require.NoError(t, err)
					assert.Equal(t, 6, status.AvailableChances)
					assert.Zero(t, status.WeeklyEarnedChances)
				}
				_, err := drawLotteryAt(userID, now, 99)
				require.NoError(t, err)
				status, err := getLotteryStatusAt(userID, now)
				require.NoError(t, err)
				assert.Equal(t, 5, status.AvailableChances)
			})

			t.Run("large prizes credit their full amount and reverse once", func(t *testing.T) {
				userID, now := setupLotteryTest(t)
				common.QuotaPerUnit = 500000
				config := defaultLotteryConfig()
				config.Prizes = []LotteryPrize{
					{Type: "large_reward", Name: "5000 USD", Amount: 5000, Probability: 100},
					{Type: LotteryPrizeNone, Name: "No prize"},
				}
				require.NoError(t, validateLotteryConfig(config))
				setLotteryConfigForTest(t, config)
				require.NoError(t, DB.Create(&LotteryChanceGrant{
					EventKey: "large-prize", UserId: userID, Type: LotteryGrantTypeManual,
					Chances: 1, CreatedAt: now.Unix(),
				}).Error)
				result, err := drawLotteryAt(userID, now, 0)
				require.NoError(t, err)
				assert.Equal(t, 2500000000, result.Draw.Quota)
				var user User
				require.NoError(t, DB.First(&user, userID).Error)
				assert.Equal(t, 2500001000, user.Quota)
				var entry BillingTransaction
				require.NoError(t, DB.Where("event_key = ?", result.Draw.EventKey).First(&entry).Error)
				assert.Equal(t, 2500000000, entry.Quota)
				require.NoError(t, RevokeLotteryReward(result.Draw.Id, 99, "regression verification"))
				assert.ErrorIs(t, RevokeLotteryReward(result.Draw.Id, 99, "retry reversal"), ErrLotteryDrawAlreadyRevoked)
				require.NoError(t, DB.First(&user, userID).Error)
				assert.Equal(t, 1000, user.Quota)
			})

			t.Run("cumulative recharge expiry follows campaign edits", func(t *testing.T) {
				userID, now := setupLotteryTest(t)
				config := defaultLotteryConfig()
				config.GrantRules = []LotteryChanceGrantRule{{
					Id: "expiry-update", Type: LotteryChanceGrantRuleRecharge, Name: "Recharge campaign",
					Enabled: true, Threshold: 50, Chances: 2, Limit: LotteryRechargeGrantCumulative,
					StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(time.Hour).Unix(),
				}}
				setLotteryConfigForTest(t, config)
				require.NoError(t, DB.Create(&TopUp{
					UserId: userID, Amount: 50, Money: 50, TradeNo: "expiry-update-topup",
					Status: common.TopUpStatusSuccess, CreateTime: now.Unix(), CompleteTime: now.Unix(),
				}).Error)
				initial, err := getLotteryStatusAt(userID, now)
				require.NoError(t, err)
				require.Equal(t, 2, initial.AvailableChances)
				_, err = drawLotteryAt(userID, now, 99)
				require.NoError(t, err)
				config.GrantRules[0].EndAt = now.Add(4 * time.Hour).Unix()
				setLotteryConfigForTest(t, config)
				extended, err := getLotteryStatusAt(userID, now.Add(2*time.Hour))
				require.NoError(t, err)
				assert.Equal(t, 1, extended.AvailableChances)
				config.GrantRules[0].EndAt = now.Add(3 * time.Hour).Unix()
				setLotteryConfigForTest(t, config)
				expired, err := getLotteryStatusAt(userID, now.Add(3*time.Hour))
				require.NoError(t, err)
				assert.Zero(t, expired.AvailableChances)
				_, err = drawLotteryAt(userID, now.Add(3*time.Hour), 0)
				assert.ErrorIs(t, err, ErrNoLotteryChances)
				var grants []LotteryChanceGrant
				require.NoError(t, DB.Where("user_id = ? AND type = ?", userID, "recharge_expiry-update").Find(&grants).Error)
				require.Len(t, grants, 1)
				assert.Equal(t, config.GrantRules[0].EndAt, grants[0].ExpiresAt)
			})

			t.Run("streak exceeds the recent activity window", func(t *testing.T) {
				userID, now := setupLotteryTest(t)
				start := lotteryDayStart(now).AddDate(0, 0, -19)
				require.NoError(t, DB.Model(&LotteryCampaign{}).Where("id = ?", 1).Update("started_at", start.Unix()).Error)
				config := defaultLotteryConfig()
				config.Rules.WeeklyChanceLimit = 0
				config.Rules.StreakRewards = []LotteryStreakReward{{Days: 20, Chances: 1}}
				setLotteryConfigForTest(t, config)
				for offset := range 20 {
					addLotteryConsumeLog(t, userID, start.AddDate(0, 0, offset).Add(time.Hour), 20*100)
				}
				status, err := getLotteryStatusAt(userID, now)
				require.NoError(t, err)
				assert.Equal(t, 1, status.AvailableChances)
				assert.Equal(t, 20, status.CurrentStreak)
				assert.Len(t, status.RecentActivity, 14)
				nextDay, err := getLotteryStatusAt(userID, now.AddDate(0, 0, 1))
				require.NoError(t, err)
				assert.Equal(t, 20, nextDay.CurrentStreak)
				broken, err := getLotteryStatusAt(userID, now.AddDate(0, 0, 2))
				require.NoError(t, err)
				assert.Zero(t, broken.CurrentStreak)
			})
		})
	}
}

func TestLotteryConfigurableBaseRules(t *testing.T) {
	userId, now := setupLotteryTest(t)
	config := defaultLotteryConfig()
	config.Rules = LotteryRules{
		WeeklySpendAmount: 100,
		WeeklyChanceLimit: 1,
		DailyActiveAmount: 30,
		StreakRewards:     []LotteryStreakReward{{Days: 2, Chances: 2}},
	}
	setLotteryConfigForTest(t, config)
	addLotteryConsumeLog(t, userId, now.AddDate(0, 0, -1), 50*100)
	addLotteryConsumeLog(t, userId, now, 50*100)

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 3, status.AvailableChances)
	assert.Equal(t, 100*100, status.WeeklyTargetQuota)
	assert.Equal(t, 1, status.WeeklyEarnedChances)
	assert.Equal(t, 2, status.CurrentStreak)
	assert.Equal(t, config.Rules, status.Rules)
}

func TestLotteryRechargeGrantIsIdempotent(t *testing.T) {
	userId, now := setupLotteryTest(t)
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "recharge-festival", Type: LotteryChanceGrantRuleRecharge,
		Name: "Recharge festival", Enabled: true, Threshold: 50, Chances: 2,
		StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(72 * time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	topUp := TopUp{
		UserId: userId, Amount: 100, Money: 100,
		TradeNo: "lottery-recharge", Status: common.TopUpStatusSuccess,
		CreateTime: now.Add(-time.Minute).Unix(), CompleteTime: now.Unix(),
	}
	require.NoError(t, DB.Create(&topUp).Error)

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 2, status.AvailableChances)
	repeated, err := getLotteryStatusAt(userId, now.Add(24*time.Hour))
	require.NoError(t, err)
	assert.Equal(t, 2, repeated.AvailableChances)
	var count int64
	require.NoError(t, DB.Model(&LotteryChanceGrant{}).
		Where("event_key = ?", fmt.Sprintf("recharge:recharge-festival:topup:%d", topUp.Id)).
		Count(&count).Error)
	assert.EqualValues(t, 1, count)
}

func TestRechargeCreatesLotteryGrantImmediately(t *testing.T) {
	userId, now := setupLotteryTest(t)
	ruleNow := time.Now()
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "recharge-immediate", Type: LotteryChanceGrantRuleRecharge,
		Name: "Immediate recharge grant", Enabled: true, Threshold: 50, Chances: 2,
		StartAt: ruleNow.Add(-time.Hour).Unix(), EndAt: ruleNow.Add(time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	topUp := TopUp{
		UserId: userId, Amount: 50, Money: 50,
		TradeNo: "lottery-recharge-immediate", PaymentMethod: "alipay",
		PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending,
		CreateTime: now.Add(-time.Minute).Unix(),
	}
	require.NoError(t, DB.Create(&topUp).Error)

	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 100
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })
	_, err := RechargeEpay(topUp.TradeNo, "alipay", "127.0.0.1")
	require.NoError(t, err)

	var grant LotteryChanceGrant
	require.NoError(t, DB.Where(
		"event_key = ?",
		fmt.Sprintf("recharge:recharge-immediate:topup:%d", topUp.Id),
	).First(&grant).Error)
	assert.Equal(t, 2, grant.Chances)
	assert.Equal(t, "Immediate recharge grant", grant.SourceName)
}

func TestRechargeGrantUsesCreditedRechargeAmountBeforeDiscount(t *testing.T) {
	userId, now := setupLotteryTest(t)
	ruleNow := time.Now()
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "discounted-recharge", Type: LotteryChanceGrantRuleRecharge,
		Name: "Discounted recharge", Enabled: true, Threshold: 50, Chances: 2,
		StartAt: ruleNow.Add(-time.Hour).Unix(), EndAt: ruleNow.Add(time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	topUp := TopUp{
		UserId: userId, Amount: 50, Money: 45,
		TradeNo: "lottery-recharge-discounted", PaymentMethod: "alipay",
		PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending,
		CreateTime: now.Add(-time.Minute).Unix(),
	}
	require.NoError(t, DB.Create(&topUp).Error)

	_, err := RechargeEpay(topUp.TradeNo, "alipay", "127.0.0.1")
	require.NoError(t, err)
	var grant LotteryChanceGrant
	require.NoError(t, DB.Where("type = ?", "recharge_discounted-recharge").First(&grant).Error)
	assert.Equal(t, 2, grant.Chances)
}

func TestCompletedRechargeCallbackRepairsMissingGrant(t *testing.T) {
	userId, now := setupLotteryTest(t)
	ruleNow := time.Now()
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "callback-recovery", Type: LotteryChanceGrantRuleRecharge,
		Name: "Callback recovery", Enabled: true, Threshold: 50, Chances: 1,
		StartAt: ruleNow.Add(-time.Hour).Unix(), EndAt: ruleNow.Add(time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	topUp := TopUp{
		UserId: userId, Amount: 50, Money: 45,
		TradeNo: "lottery-recharge-recovery", PaymentMethod: "alipay",
		PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusSuccess,
		CreateTime: now.Add(-time.Minute).Unix(), CompleteTime: ruleNow.Unix(),
	}
	require.NoError(t, DB.Create(&topUp).Error)

	alreadyDone, err := RechargeEpay(topUp.TradeNo, "alipay", "127.0.0.1")
	require.NoError(t, err)
	assert.True(t, alreadyDone)
	var count int64
	require.NoError(t, DB.Model(&LotteryChanceGrant{}).
		Where("type = ?", "recharge_callback-recovery").Count(&count).Error)
	assert.EqualValues(t, 1, count)
}

func TestGetAllLotteryGrantsSupportsAdminFilters(t *testing.T) {
	userId, now := setupLotteryTest(t)
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "admin-recharge", Type: LotteryChanceGrantRuleRecharge,
		Name: "Admin recharge campaign", Enabled: true, Threshold: 50, Chances: 2,
	}}
	setLotteryConfigForTest(t, config)
	require.NoError(t, DB.Create(&[]LotteryChanceGrant{
		{EventKey: "grant-admin-recharge", UserId: userId, Type: "recharge_admin-recharge", Chances: 2, CreatedAt: now.Unix()},
		{EventKey: "grant-admin-used", UserId: userId, Type: LotteryGrantTypeWeeklySpend, Chances: 1, Consumed: 1, CreatedAt: now.Add(-time.Minute).Unix()},
		{EventKey: "grant-admin-expired", UserId: userId, Type: "campaign_old", Chances: 3, ExpiresAt: now.Add(-time.Hour).Unix(), CreatedAt: now.Add(-2 * time.Minute).Unix()},
	}).Error)

	page, err := GetAllLotteryGrants(1, 20, LotteryGrantFilter{
		UserKeyword: "lottery-user", Source: "recharge", Status: "available",
	})
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.EqualValues(t, 1, page.Total)
	assert.Equal(t, "Admin recharge campaign", page.Items[0].SourceName)
	assert.Equal(t, "grant-admin-recharge", page.Items[0].EventReference)

	expired, err := GetAllLotteryGrants(1, 20, LotteryGrantFilter{Status: "expired"})
	require.NoError(t, err)
	require.Len(t, expired.Items, 1)
	assert.Equal(t, "campaign_old", expired.Items[0].Type)
}

func TestCreateManualLotteryGrantIsAuditedAndIdempotent(t *testing.T) {
	userId, _ := setupLotteryTest(t)
	operator := User{
		Id: 62, Username: "lottery-admin", AffCode: "lottery_admin_aff",
		Status: common.UserStatusEnabled, Role: common.RoleAdminUser,
	}
	require.NoError(t, DB.Create(&operator).Error)
	expiresAt := time.Now().Add(24 * time.Hour).Unix()

	grant, err := CreateManualLotteryGrant(LotteryManualGrantInput{
		UserKeyword: "lottery-user", Chances: 3, Reason: "repair missed recharge grant",
		ExpiresAt: expiresAt, OperatorUserId: operator.Id, RequestId: "manual-request-001",
	})
	require.NoError(t, err)
	assert.Equal(t, userId, grant.UserId)
	assert.Equal(t, LotteryGrantTypeManual, grant.Type)
	assert.Equal(t, LotteryGrantSourceManual, grant.SourceName)
	assert.Equal(t, operator.Id, grant.OperatorUserId)
	assert.Equal(t, "repair missed recharge grant", grant.Detail)
	var grantLog Log
	require.NoError(t, LOG_DB.Where("user_id = ? AND type = ?", userId, LogTypeSystem).First(&grantLog).Error)
	var grantLogOther AuditOther
	require.NoError(t, common.UnmarshalJsonStr(grantLog.Other, &grantLogOther))
	require.NotNil(t, grantLogOther.AdminInfo)
	assert.Equal(t, operator.Id, grantLogOther.AdminInfo.AdminID)
	assert.Equal(t, operator.Id, grantLogOther.AdminInfo.OperatorUserID)
	assert.Equal(t, grant.Id, grantLogOther.AdminInfo.LotteryGrantID)
	assert.Empty(t, grantLogOther.AdminInfo.RechargeRuleID)
	assert.Empty(t, grantLogOther.AdminInfo.RechargeDate)

	repeated, err := CreateManualLotteryGrant(LotteryManualGrantInput{
		UserKeyword: strconv.Itoa(userId), Chances: 3, Reason: "repair missed recharge grant",
		ExpiresAt: expiresAt, OperatorUserId: operator.Id, RequestId: "manual-request-001",
	})
	require.NoError(t, err)
	assert.Equal(t, grant.Id, repeated.Id)
	var count int64
	require.NoError(t, DB.Model(&LotteryChanceGrant{}).Where("type = ?", LotteryGrantTypeManual).Count(&count).Error)
	assert.EqualValues(t, 1, count)

	page, err := GetAllLotteryGrants(1, 20, LotteryGrantFilter{Source: "manual"})
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, operator.Id, page.Items[0].OperatorUserId)
	assert.Equal(t, "repair missed recharge grant", page.Items[0].Detail)

	numericUsername := User{
		Id: 63, Username: "123456", AffCode: "numeric_username_aff",
		Status: common.UserStatusEnabled,
	}
	require.NoError(t, DB.Create(&numericUsername).Error)
	numericGrant, err := CreateManualLotteryGrant(LotteryManualGrantInput{
		UserKeyword: "123456", Chances: 1, Reason: "补发遗漏机会",
		OperatorUserId: operator.Id, RequestId: "manual-request-006",
	})
	require.NoError(t, err)
	assert.Equal(t, numericUsername.Id, numericGrant.UserId)
}

func TestManualRechargeCompensationPreventsAutomaticDuplicate(t *testing.T) {
	userId, _ := setupLotteryTest(t)
	operator := User{
		Id: 62, Username: "lottery-admin", AffCode: "lottery_admin_aff",
		Status: common.UserStatusEnabled, Role: common.RoleAdminUser,
	}
	require.NoError(t, DB.Create(&operator).Error)
	now := time.Now()
	rule := LotteryChanceGrantRule{
		Id: "manual-recharge-repair", Type: LotteryChanceGrantRuleRecharge,
		Name: "Daily recharge repair", Enabled: true, Threshold: 50,
		Limit: LotteryRechargeGrantDaily, Chances: 1,
		StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(72 * time.Hour).Unix(),
	}
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{rule}
	setLotteryConfigForTest(t, config)
	require.NoError(t, DB.Create(&TopUp{
		UserId: userId, Amount: 50, Money: 50,
		TradeNo: "manual-recharge-repair", Status: common.TopUpStatusSuccess,
		CreateTime: now.Add(-time.Minute).Unix(), CompleteTime: now.Unix(),
	}).Error)
	rechargeDate := now.In(time.Local).Format("2006-01-02")

	grant, err := CreateManualLotteryGrant(LotteryManualGrantInput{
		UserKeyword: "lottery-user", Chances: rule.Chances,
		Reason: "repair missed daily recharge grant", OperatorUserId: operator.Id,
		RequestId: "manual-recharge-request-001", RechargeRuleId: rule.Id,
		RechargeDate: rechargeDate,
	})
	require.NoError(t, err)
	assert.Equal(t, LotteryGrantTypeManual, grant.Type)
	assert.Equal(t, rule.EndAt, grant.ExpiresAt)
	assert.Equal(t, fmt.Sprintf(
		"recharge:%s:day:%s:user:%d", rule.Id, rechargeDate, userId,
	), grant.EventReference)

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 1, status.AvailableChances)
	var grants []LotteryChanceGrant
	require.NoError(t, DB.Where("user_id = ?", userId).Find(&grants).Error)
	require.Len(t, grants, 1)
	assert.Equal(t, LotteryGrantTypeManual, grants[0].Type)
	var grantLog Log
	require.NoError(t, LOG_DB.Where("user_id = ? AND type = ?", userId, LogTypeSystem).First(&grantLog).Error)
	var grantLogOther AuditOther
	require.NoError(t, common.UnmarshalJsonStr(grantLog.Other, &grantLogOther))
	require.NotNil(t, grantLogOther.AdminInfo)
	assert.Equal(t, operator.Id, grantLogOther.AdminInfo.OperatorUserID)
	assert.Equal(t, grant.Id, grantLogOther.AdminInfo.LotteryGrantID)
	assert.Equal(t, rule.Id, grantLogOther.AdminInfo.RechargeRuleID)
	assert.Equal(t, rechargeDate, grantLogOther.AdminInfo.RechargeDate)
}

func TestCreateManualLotteryGrantRejectsInvalidOrUnknownTargets(t *testing.T) {
	_, _ = setupLotteryTest(t)
	testCases := []struct {
		name      string
		user      string
		chances   int
		reason    string
		expiresAt int64
		requestId string
		ruleId    string
		date      string
		expected  error
	}{
		{name: "unknown user", user: "missing-user", chances: 1, reason: "manual repair", requestId: "manual-request-002", expected: ErrLotteryGrantTargetNotFound},
		{name: "zero chances", user: "lottery-user", chances: 0, reason: "manual repair", requestId: "manual-request-003", expected: ErrInvalidLotteryManualGrant},
		{name: "missing reason", user: "lottery-user", chances: 1, reason: " ", requestId: "manual-request-004", expected: ErrInvalidLotteryManualGrant},
		{name: "expired grant", user: "lottery-user", chances: 1, reason: "manual repair", expiresAt: time.Now().Add(-time.Hour).Unix(), requestId: "manual-request-005", expected: ErrInvalidLotteryManualGrant},
		{name: "incomplete recharge link", user: "lottery-user", chances: 1, reason: "manual repair", requestId: "manual-request-007", ruleId: "missing-rule", expected: ErrInvalidLotteryManualGrant},
		{name: "unknown recharge rule", user: "lottery-user", chances: 1, reason: "manual repair", requestId: "manual-request-008", ruleId: "missing-rule", date: time.Now().Format("2006-01-02"), expected: ErrInvalidLotteryManualGrant},
	}
	for _, testCase := range testCases {
		t.Run(testCase.name, func(t *testing.T) {
			_, err := CreateManualLotteryGrant(LotteryManualGrantInput{
				UserKeyword: testCase.user, Chances: testCase.chances, Reason: testCase.reason,
				ExpiresAt: testCase.expiresAt, OperatorUserId: 99, RequestId: testCase.requestId,
				RechargeRuleId: testCase.ruleId, RechargeDate: testCase.date,
			})
			assert.ErrorIs(t, err, testCase.expected)
		})
	}
}

func TestLotteryRechargeGrantDoesNotRewardSplitPaymentsTwice(t *testing.T) {
	userId, now := setupLotteryTest(t)
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "recharge-split", Type: LotteryChanceGrantRuleRecharge,
		Name: "Recharge split", Enabled: true, Threshold: 100, Chances: 1,
		StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(72 * time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	for index := 0; index < 2; index++ {
		topUp := TopUp{
			UserId: userId, Amount: 50, Money: 50,
			TradeNo: fmt.Sprintf("lottery-split-%d", index), Status: common.TopUpStatusSuccess,
			CreateTime: now.Add(-time.Duration(index+1) * time.Minute).Unix(), CompleteTime: now.Unix(),
		}
		require.NoError(t, DB.Create(&topUp).Error)
	}

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 1, status.AvailableChances)
	var count int64
	require.NoError(t, DB.Model(&LotteryChanceGrant{}).
		Where("user_id = ? AND type = ?", userId, "recharge_recharge-split").
		Count(&count).Error)
	assert.EqualValues(t, 1, count)
}

func TestLotteryDailyRechargeGrantIsScopedPerUserAndIdempotent(t *testing.T) {
	firstUserId, now := setupLotteryTest(t)
	secondUser := User{
		Id: 62, Username: "lottery-user-two", AffCode: "lottery_aff_two",
		Status: common.UserStatusEnabled, Quota: 1000,
	}
	require.NoError(t, DB.Create(&secondUser).Error)
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "recharge-daily", Type: LotteryChanceGrantRuleRecharge,
		Name: "Daily recharge", Enabled: true, Threshold: 50,
		Limit: LotteryRechargeGrantDaily, Chances: 1,
		StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(72 * time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	for _, userId := range []int{firstUserId, secondUser.Id} {
		for index := 0; index < 2; index++ {
			require.NoError(t, DB.Create(&TopUp{
				UserId: userId, Amount: 25, Money: 25,
				TradeNo:      fmt.Sprintf("lottery-daily-%d-%d", userId, index),
				Status:       common.TopUpStatusSuccess,
				CreateTime:   now.Add(-time.Duration(index+1) * time.Minute).Unix(),
				CompleteTime: now.Unix(),
			}).Error)
		}
	}

	for _, userId := range []int{firstUserId, secondUser.Id} {
		status, err := getLotteryStatusAt(userId, now)
		require.NoError(t, err)
		assert.Equal(t, 1, status.AvailableChances)
		repeated, err := getLotteryStatusAt(userId, now)
		require.NoError(t, err)
		assert.Equal(t, 1, repeated.AvailableChances)

		var count int64
		eventKey := fmt.Sprintf(
			"recharge:recharge-daily:day:%s:user:%d",
			now.Format("2006-01-02"), userId,
		)
		require.NoError(t, DB.Model(&LotteryChanceGrant{}).
			Where("event_key = ? AND user_id = ?", eventKey, userId).
			Count(&count).Error)
		assert.EqualValues(t, 1, count)
	}
}

func TestLotteryDailyRechargeGrantPreservesLegacyRecipient(t *testing.T) {
	userId, now := setupLotteryTest(t)
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "recharge-daily-legacy", Type: LotteryChanceGrantRuleRecharge,
		Name: "Daily recharge legacy", Enabled: true, Threshold: 50,
		Limit: LotteryRechargeGrantDaily, Chances: 1,
		StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(72 * time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	require.NoError(t, DB.Create(&TopUp{
		UserId: userId, Amount: 50, Money: 50,
		TradeNo: "lottery-daily-legacy", Status: common.TopUpStatusSuccess,
		CreateTime: now.Add(-time.Minute).Unix(), CompleteTime: now.Unix(),
	}).Error)
	legacyEventKey := fmt.Sprintf(
		"recharge:recharge-daily-legacy:day:%s", now.Format("2006-01-02"),
	)
	require.NoError(t, DB.Create(&LotteryChanceGrant{
		EventKey: legacyEventKey, UserId: userId,
		Type: "recharge_recharge-daily-legacy", Chances: 1,
		CreatedAt: now.Add(-time.Minute).Unix(),
	}).Error)

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 1, status.AvailableChances)
	var grants []LotteryChanceGrant
	require.NoError(t, DB.Where(
		"user_id = ? AND type = ?", userId, "recharge_recharge-daily-legacy",
	).Find(&grants).Error)
	require.Len(t, grants, 1)
	assert.Equal(t, legacyEventKey, grants[0].EventKey)
	assert.Equal(t, config.GrantRules[0].EndAt, grants[0].ExpiresAt)
}

func TestLotteryDailyRechargeGrantSkipsLegacyTopUpGrant(t *testing.T) {
	userId, now := setupLotteryTest(t)
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "recharge-daily-topup-legacy", Type: LotteryChanceGrantRuleRecharge,
		Name: "Daily recharge top-up legacy", Enabled: true, Threshold: 50,
		Limit: LotteryRechargeGrantDaily, Chances: 1,
		StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(72 * time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	topUp := TopUp{
		UserId: userId, Amount: 50, Money: 50,
		TradeNo: "lottery-daily-topup-legacy", Status: common.TopUpStatusSuccess,
		CreateTime: now.Add(-time.Minute).Unix(), CompleteTime: now.Unix(),
	}
	require.NoError(t, DB.Create(&topUp).Error)
	legacyEventKey := fmt.Sprintf(
		"recharge:%s:topup:%d", config.GrantRules[0].Id, topUp.Id,
	)
	require.NoError(t, DB.Create(&LotteryChanceGrant{
		EventKey: legacyEventKey, UserId: userId,
		Type: "recharge_" + config.GrantRules[0].Id, Chances: 1,
		CreatedAt: now.Add(-time.Minute).Unix(),
	}).Error)

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 1, status.AvailableChances)
	var grants []LotteryChanceGrant
	require.NoError(t, DB.Where(
		"user_id = ? AND type = ?", userId, "recharge_"+config.GrantRules[0].Id,
	).Find(&grants).Error)
	require.Len(t, grants, 1)
	assert.Equal(t, legacyEventKey, grants[0].EventKey)
}

func TestLotteryUnlimitedRechargeGrantRewardsEveryQualifyingTopUp(t *testing.T) {
	userId, now := setupLotteryTest(t)
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "recharge-unlimited", Type: LotteryChanceGrantRuleRecharge,
		Name: "Unlimited recharge", Enabled: true, Threshold: 50,
		Limit: LotteryRechargeGrantUnlimited, Chances: 2,
		StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(72 * time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	for index, amount := range []int64{50, 49, 100} {
		require.NoError(t, DB.Create(&TopUp{
			UserId: userId, Amount: amount, Money: float64(amount),
			TradeNo:      fmt.Sprintf("lottery-unlimited-%d", index),
			Status:       common.TopUpStatusSuccess,
			CreateTime:   now.Add(-time.Duration(index+1) * time.Minute).Unix(),
			CompleteTime: now.Unix(),
		}).Error)
	}

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 4, status.AvailableChances)
	repeated, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 4, repeated.AvailableChances)
	var count int64
	require.NoError(t, DB.Model(&LotteryChanceGrant{}).
		Where("user_id = ? AND type = ?", userId, "recharge_recharge-unlimited").
		Count(&count).Error)
	assert.EqualValues(t, 2, count)
}

func TestLotteryEventGrantIsClaimedOncePerUser(t *testing.T) {
	userId, now := setupLotteryTest(t)
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "spring-festival", Type: LotteryChanceGrantRuleEvent,
		Name: "Spring festival", Enabled: true, Chances: 3,
		StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(72 * time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)

	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 3, status.AvailableChances)
	repeated, err := getLotteryStatusAt(userId, now.Add(24*time.Hour))
	require.NoError(t, err)
	assert.Equal(t, 3, repeated.AvailableChances)
	require.Len(t, repeated.ActiveGrantRules, 1)
	var count int64
	require.NoError(t, DB.Model(&LotteryChanceGrant{}).
		Where("event_key = ?", fmt.Sprintf("campaign:spring-festival:user:%d", userId)).
		Count(&count).Error)
	assert.EqualValues(t, 1, count)
}

func TestLotteryEventGrantCanReclaimUnusedChances(t *testing.T) {
	userId, now := setupLotteryTest(t)
	config := defaultLotteryConfig()
	config.GrantRules = []LotteryChanceGrantRule{{
		Id: "reclaim-event", Type: LotteryChanceGrantRuleEvent,
		Name: "Reclaim event", Enabled: true, Chances: 1, Reclaim: true,
		StartAt: now.Add(-time.Hour).Unix(), EndAt: now.Add(time.Hour).Unix(),
	}}
	setLotteryConfigForTest(t, config)
	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 1, status.AvailableChances)
	expired, err := getLotteryStatusAt(userId, now.Add(2*time.Hour))
	require.NoError(t, err)
	assert.Equal(t, 0, expired.AvailableChances)
}

func TestLotteryDrawConsumesChanceAndCreditsPrize(t *testing.T) {
	userId, now := setupLotteryTest(t)
	addLotteryConsumeLog(t, userId, now, 50*100)

	result, err := drawLotteryAt(userId, now, 50)
	require.NoError(t, err)
	assert.Equal(t, LotteryPrizeFive, result.Draw.Prize)
	assert.Equal(t, 5*100, result.Draw.Quota)
	assert.Equal(t, LotteryDrawStatusAwarded, result.Draw.Status)
	assert.Zero(t, result.Status.AvailableChances)

	var user User
	require.NoError(t, DB.First(&user, userId).Error)
	assert.Equal(t, 1500, user.Quota)
	var transaction BillingTransaction
	require.NoError(t, DB.Where(
		"event_key = ?", result.Draw.EventKey,
	).First(&transaction).Error)
	assert.Equal(t, BillingTypeLottery, transaction.Type)
	assert.Equal(t, 5*100, transaction.Quota)

	_, err = drawLotteryAt(userId, now, 0)
	assert.ErrorIs(t, err, ErrNoLotteryChances)
}

func TestLotteryBatchRejectsInvalidCounts(t *testing.T) {
	for _, count := range []int{-1, 0, 101, 1 << 30} {
		t.Run(strconv.Itoa(count), func(t *testing.T) {
			_, err := DrawLotteryBatch(61, count)
			require.Error(t, err)
		})
	}
	for _, rolls := range [][]int{nil, make([]int, 101), {-1}, {100}} {
		_, err := drawLotteriesAt(61, time.Now(), rolls)
		require.Error(t, err)
	}
}

func TestLotteryDrawRejectsWalletOverflowWithoutConsumingChance(t *testing.T) {
	userId, now := setupLotteryTest(t)
	addLotteryConsumeLog(t, userId, now, 50*100)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", userId).
		Update("quota", common.MaxWalletQuota).Error)

	_, err := drawLotteryAt(userId, now, 50)
	require.ErrorIs(t, err, ErrTopUpQuotaLimitExceeded)

	var user User
	require.NoError(t, DB.First(&user, userId).Error)
	assert.Equal(t, common.MaxWalletQuota, user.Quota)
	var drawCount int64
	require.NoError(t, DB.Model(&LotteryDraw{}).Where("user_id = ?", userId).Count(&drawCount).Error)
	assert.Zero(t, drawCount)
	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.Equal(t, 1, status.AvailableChances)
}

func TestLotteryNoPrizeStillConsumesExactlyOneChance(t *testing.T) {
	userId, now := setupLotteryTest(t)
	addLotteryConsumeLog(t, userId, now, 100*100)

	result, err := drawLotteryAt(userId, now, 99)
	require.NoError(t, err)
	assert.Equal(t, LotteryPrizeNone, result.Draw.Prize)
	assert.Zero(t, result.Draw.Quota)
	assert.Equal(t, 1, result.Status.AvailableChances)

	var user User
	require.NoError(t, DB.First(&user, userId).Error)
	assert.Equal(t, 1000, user.Quota)
	var transactionCount int64
	require.NoError(t, DB.Model(&BillingTransaction{}).
		Where("event_key = ?", result.Draw.EventKey).
		Count(&transactionCount).Error)
	assert.Zero(t, transactionCount)
}

func TestLotteryRewardReversalIsTraceableAndIdempotent(t *testing.T) {
	userId, now := setupLotteryTest(t)
	addLotteryConsumeLog(t, userId, now, 50*100)
	result, err := drawLotteryAt(userId, now, 50)
	require.NoError(t, err)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", userId).Update("quota", 100).Error)

	require.NoError(t, RevokeLotteryReward(result.Draw.Id, 99, "fraud review"))
	var user User
	require.NoError(t, DB.First(&user, userId).Error)
	assert.Equal(t, -400, user.Quota)
	var draw LotteryDraw
	require.NoError(t, DB.First(&draw, result.Draw.Id).Error)
	assert.Equal(t, LotteryDrawStatusRevoked, draw.Status)
	assert.Equal(t, 99, draw.RevokedBy)
	assert.Equal(t, "fraud review", draw.RevokeReason)
	assert.Positive(t, draw.RevokedAt)

	var reversal BillingTransaction
	require.NoError(t, DB.Where("event_key = ?", "lottery-reversal:"+strconv.FormatInt(draw.Id, 10)).First(&reversal).Error)
	assert.Equal(t, BillingTypeLotteryReversal, reversal.Type)
	assert.Equal(t, -result.Draw.Quota, reversal.Quota)
	assert.Equal(t, result.Draw.EventKey, reversal.Reference)
	assert.Equal(t, 99, reversal.OperatorUserId)
	history, total, _, _, err := GetBillingHistoryWithTypeStats(BillingHistoryFilter{
		UserId: userId, Types: []string{BillingTypeLotteryReversal},
		PageInfo: &common.PageInfo{Page: 1, PageSize: 10},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 1, total)
	require.Len(t, history, 1)
	assert.Equal(t, result.Draw.EventKey, history[0].Reference)
	assert.Equal(t, -result.Draw.Quota, history[0].Quota)

	err = RevokeLotteryReward(result.Draw.Id, 99, "repeat")
	assert.ErrorIs(t, err, ErrLotteryDrawAlreadyRevoked)
	require.NoError(t, DB.First(&user, userId).Error)
	assert.Equal(t, -400, user.Quota)
}

func TestUserLotteryDrawsArePaginated(t *testing.T) {
	userId, now := setupLotteryTest(t)
	for index := 1; index <= 3; index++ {
		require.NoError(t, DB.Create(&LotteryDraw{
			EventKey: common.GetUUID(), UserId: userId,
			Prize: LotteryPrizeOne, Quota: 100,
			Status:    LotteryDrawStatusAwarded,
			CreatedAt: now.Unix() + int64(index),
		}).Error)
	}
	page, err := GetUserLotteryDraws(userId, 2, 2)
	require.NoError(t, err)
	assert.EqualValues(t, 3, page.Total)
	require.Len(t, page.Items, 1)
	assert.Equal(t, now.Unix()+1, page.Items[0].CreatedAt)
}

func TestLotteryStreakRemainsVisibleBeforeTodayBecomesActive(t *testing.T) {
	userId, _ := setupLotteryTest(t)
	for offset := 0; offset < 3; offset++ {
		addLotteryConsumeLog(
			t,
			userId,
			time.Date(
				2026, time.August, 10+offset, 15, 0, 0, 0, time.Local,
			),
			20*100,
		)
	}
	now := time.Date(
		2026, time.August, 13, 9, 0, 0, 0, time.Local,
	)
	status, err := getLotteryStatusAt(userId, now)
	require.NoError(t, err)
	assert.False(t, status.TodayActive)
	assert.Equal(t, 3, status.CurrentStreak)
}

func TestLotteryPrizeRollBoundaries(t *testing.T) {
	prizes := lotteryPrizePool()
	tests := []struct {
		roll  int
		prize string
	}{
		{0, LotteryPrizeOne},
		{49, LotteryPrizeOne},
		{50, LotteryPrizeFive},
		{69, LotteryPrizeFive},
		{70, LotteryPrizeEight},
		{74, LotteryPrizeEight},
		{75, LotteryPrizeNone},
		{99, LotteryPrizeNone},
	}
	for _, test := range tests {
		assert.Equal(t, test.prize, lotteryPrizeForRoll(test.roll, prizes).Type)
	}
}

func TestLotteryPrizePoolCanBeConfigured(t *testing.T) {
	setupLotteryTest(t)
	prizes := []LotteryPrize{
		{Type: LotteryPrizeOne, Amount: 2, Probability: 10},
		{Type: LotteryPrizeFive, Amount: 6, Probability: 20},
		{Type: LotteryPrizeEight, Amount: 10, Probability: 30},
		{Type: LotteryPrizeNone, Probability: 40},
	}
	setLotteryPrizePoolForTest(t, prizes)
	assert.Equal(t, 2, lotteryPrizeForRoll(0, GetLotteryPrizePool()).Amount)
	assert.Equal(t, 6, lotteryPrizeForRoll(10, GetLotteryPrizePool()).Amount)
	assert.Equal(t, 10, lotteryPrizeForRoll(30, GetLotteryPrizePool()).Amount)
	assert.Equal(t, LotteryPrizeNone, lotteryPrizeForRoll(99, GetLotteryPrizePool()).Type)
}

func TestLotteryPrizePoolRejectsInvalidProbabilityTotal(t *testing.T) {
	prizes := lotteryPrizePool()
	prizes[0].Probability = 49
	assert.Error(t, validateLotteryPrizePool(prizes))
}

func TestGetAllLotteryDrawsIncludesUser(t *testing.T) {
	userId, now := setupLotteryTest(t)
	require.NoError(t, DB.Create(&LotteryDraw{
		EventKey: common.GetUUID(), UserId: userId, Prize: LotteryPrizeFive,
		Quota: 500, CreatedAt: now.Unix(),
	}).Error)

	page, err := GetAllLotteryDraws(1, 20, LotteryDrawFilter{})
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, userId, page.Items[0].UserId)
	assert.Equal(t, "lottery-user", page.Items[0].Username)
	assert.EqualValues(t, 1, page.Total)

	filtered, err := GetAllLotteryDraws(1, 20, LotteryDrawFilter{
		UserKeyword: "lottery-user",
		Result:      "won",
	})
	require.NoError(t, err)
	require.Len(t, filtered.Items, 1)
	assert.Equal(t, page.Items[0].Id, filtered.Items[0].Id)

	empty, err := GetAllLotteryDraws(1, 20, LotteryDrawFilter{Result: "none"})
	require.NoError(t, err)
	assert.Empty(t, empty.Items)
}
