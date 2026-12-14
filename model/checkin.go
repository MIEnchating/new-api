package model

import (
	"fmt"
	"math/rand"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

// Checkin 签到记录
type Checkin struct {
	Id                    int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId                int    `json:"user_id" gorm:"not null;uniqueIndex:idx_user_checkin_date"`
	CheckinDate           string `json:"checkin_date" gorm:"type:varchar(10);not null;uniqueIndex:idx_user_checkin_date"` // 格式: YYYY-MM-DD
	QuotaAwarded          int    `json:"quota_awarded" gorm:"not null"`
	CreatedAt             int64  `json:"created_at" gorm:"bigint"`
	LotteryChancesAwarded int    `json:"lottery_chances_awarded" gorm:"-"`
}

// CheckinRecord 用于API返回的签到记录（不包含敏感字段）
type CheckinRecord struct {
	CheckinDate  string `json:"checkin_date"`
	QuotaAwarded int    `json:"quota_awarded"`
}

func (Checkin) TableName() string {
	return "checkins"
}

// GetUserCheckinRecords 获取用户在指定日期范围内的签到记录
func GetUserCheckinRecords(userId int, startDate, endDate string) ([]Checkin, error) {
	var records []Checkin
	err := DB.Where("user_id = ? AND checkin_date >= ? AND checkin_date <= ?",
		userId, startDate, endDate).
		Order("checkin_date DESC").
		Find(&records).Error
	return records, err
}

// HasCheckedInToday 检查用户今天是否已签到
func HasCheckedInToday(userId int) (bool, error) {
	return hasCheckedInOnDate(userId, time.Now().Format("2006-01-02"))
}

func hasCheckedInOnDate(userId int, date string) (bool, error) {
	var count int64
	err := DB.Model(&Checkin{}).
		Where("user_id = ? AND checkin_date = ?", userId, date).
		Count(&count).Error
	return count > 0, err
}

func UserCheckin(userId int) (*Checkin, error) {
	return userCheckinAt(userId, time.Now())
}

func userCheckinAt(userId int, now time.Time) (*Checkin, error) {
	setting := operation_setting.GetCheckinSetting()
	if !setting.Enabled {
		return nil, common.NewMessage("Check-in feature is not enabled")
	}
	now = now.In(time.Local)
	today := now.Format("2006-01-02")
	hasChecked, err := hasCheckedInOnDate(userId, today)
	if err != nil {
		return nil, err
	}
	if hasChecked {
		return nil, common.NewMessage("Already checked in today")
	}

	// 计算随机额度奖励
	quotaAwarded := setting.MinQuota
	if setting.MaxQuota > setting.MinQuota {
		quotaAwarded = setting.MinQuota + rand.Intn(setting.MaxQuota-setting.MinQuota+1)
	}
	if quotaAwarded < 0 || common.ValidateWalletQuota(quotaAwarded) != nil {
		return nil, common.NewMessage("Check-in failed: quota update error")
	}

	checkin := &Checkin{
		UserId:       userId,
		CheckinDate:  today,
		QuotaAwarded: quotaAwarded,
		CreatedAt:    now.Unix(),
	}

	err = DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(checkin).Error; err != nil {
			return common.NewMessage("Check-in failed, please try again later")
		}

		result := tx.Model(&User{}).
			Where("id = ? AND quota <= ?", userId, common.MaxWalletQuota-quotaAwarded).
			Update("quota", gorm.Expr("quota + ?", quotaAwarded))
		if result.Error != nil {
			return common.NewMessage("Check-in failed: quota update error")
		}
		if result.RowsAffected != 1 {
			if quotaAwarded != 0 {
				return common.NewMessage("Check-in failed: quota update error")
			}
			// MySQL reports changed rows by default, so a zero reward can
			// match an eligible user without changing their quota.
			var eligibleUsers int64
			if err := tx.Model(&User{}).
				Where("id = ? AND quota <= ?", userId, common.MaxWalletQuota).
				Count(&eligibleUsers).Error; err != nil || eligibleUsers != 1 {
				return common.NewMessage("Check-in failed: quota update error")
			}
		}

		monthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location())
		daysInMonth := monthStart.AddDate(0, 1, -1).Day()
		if now.Day() == daysInMonth {
			var previousCheckins int64
			if err := tx.Model(&Checkin{}).
				Where("user_id = ? AND checkin_date >= ? AND checkin_date < ?",
					userId, monthStart.Format("2006-01-02"), today).
				Count(&previousCheckins).Error; err != nil {
				return err
			}
			if previousCheckins != int64(daysInMonth-1) {
				return nil
			}

			checkin.LotteryChancesAwarded = LotteryCheckinRewardChances
			grant := LotteryChanceGrant{
				EventKey: fmt.Sprintf("checkin-full-month:%d:%s", userId, now.Format("2006-01")),
				UserId:   userId, Type: LotteryGrantTypeCheckinMonth,
				Chances: LotteryCheckinRewardChances, CreatedAt: now.Unix(),
			}
			if err := createLotteryGrantsIfAbsent(tx, grant); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	// Finish the cache credit before returning so the reward is immediately
	// available to quota reservations and no cache work outlives this call.
	_ = cacheIncrUserQuota(userId, int64(quotaAwarded))
	rearmWalletQuotaReminderIfRecovered(userId)
	return checkin, nil
}

// GetUserCheckinStats 获取用户签到统计信息
func GetUserCheckinStats(userId int, month string) (map[string]any, error) {
	// 获取指定月份的所有签到记录
	startDate := month + "-01"
	endDate := month + "-31"

	records, err := GetUserCheckinRecords(userId, startDate, endDate)
	if err != nil {
		return nil, err
	}

	// 转换为不包含敏感字段的记录
	checkinRecords := make([]CheckinRecord, len(records))
	for i, r := range records {
		checkinRecords[i] = CheckinRecord{
			CheckinDate:  r.CheckinDate,
			QuotaAwarded: r.QuotaAwarded,
		}
	}

	// 检查今天是否已签到
	hasCheckedToday, _ := HasCheckedInToday(userId)

	// 获取用户所有时间的签到统计
	var totalCheckins int64
	var totalQuota int64
	DB.Model(&Checkin{}).Where("user_id = ?", userId).Count(&totalCheckins)
	DB.Model(&Checkin{}).Where("user_id = ?", userId).Select("COALESCE(SUM(quota_awarded), 0)").Scan(&totalQuota)

	return map[string]any{
		"total_quota":      totalQuota,      // 所有时间累计获得的额度
		"total_checkins":   totalCheckins,   // 所有时间累计签到次数
		"checkin_count":    len(records),    // 本月签到次数
		"checked_in_today": hasCheckedToday, // 今天是否已签到
		"records":          checkinRecords,  // 本月签到记录详情（不含id和user_id）
	}, nil
}
