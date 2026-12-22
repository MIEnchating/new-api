package service

import (
	"fmt"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestNotificationCleanupPreservesActiveWindowsAcrossSweeps(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const key = "900030:cleanup"
		previousDuration := constant.NotificationLimitDurationMinute
		t.Cleanup(func() {
			notifyLimitStore.Delete(key)
			constant.NotificationLimitDurationMinute = previousDuration
		})
		constant.NotificationLimitDurationMinute = 90
		window := limitCount{Count: 2, Timestamp: time.Now()}
		notifyLimitStore.Store(key, window)
		scheduleNotificationCleanup()

		time.Sleep(time.Hour)
		synctest.Wait()
		got, ok := notifyLimitStore.Load(key)
		require.True(t, ok)
		assert.Equal(t, window, got)

		time.Sleep(time.Hour)
		synctest.Wait()
		_, ok = notifyLimitStore.Load(key)
		assert.False(t, ok, "the next sweep removes the expired window")
	})
}

func TestNotificationMemoryLimitConcurrentReservations(t *testing.T) {
	originalCount := constant.NotifyLimitCount
	originalMinute := constant.NotificationLimitDurationMinute
	t.Cleanup(func() {
		constant.NotifyLimitCount = originalCount
		constant.NotificationLimitDurationMinute = originalMinute
	})
	constant.NotifyLimitCount = 2
	constant.NotificationLimitDurationMinute = 720

	for i, name := range []string{"new window", "expired window"} {
		t.Run(name, func(t *testing.T) {
			userID := 900020 + i
			key := fmt.Sprintf("%d:%s", userID, dto.NotifyTypeQuotaExceed)
			notifyLimitStore.Delete(key)
			t.Cleanup(func() { notifyLimitStore.Delete(key) })
			if i == 1 {
				notifyLimitStore.Store(key, limitCount{Count: 2, Timestamp: time.Now().Add(-721 * time.Minute)})
			}
			type result struct {
				allowed bool
				err     error
			}
			start := make(chan struct{})
			results := make(chan result, 8)
			var workers sync.WaitGroup
			for range cap(results) {
				workers.Go(func() {
					<-start
					allowed, err := checkMemoryLimit(userID, dto.NotifyTypeQuotaExceed)
					results <- result{allowed: allowed, err: err}
				})
			}
			close(start)
			workers.Wait()
			close(results)
			accepted := 0
			for result := range results {
				require.NoError(t, result.err)
				if result.allowed {
					accepted++
				}
			}
			assert.Equal(t, 2, accepted, "concurrent notifications share one window's allowance")
			allowed, err := checkMemoryLimit(userID, dto.NotifyTypeQuotaExceed)
			require.NoError(t, err)
			assert.False(t, allowed, "the exhausted window remains closed")
		})
	}
}

// 限流窗口必须由 NOTIFICATION_LIMIT_DURATION_MINUTE 决定，不能在整点被重置
func TestCheckNotificationLimitWindowSpansClockHours(t *testing.T) {
	originalRedis := common.RedisEnabled
	originalCount := constant.NotifyLimitCount
	originalMinute := constant.NotificationLimitDurationMinute
	t.Cleanup(func() {
		common.RedisEnabled = originalRedis
		constant.NotifyLimitCount = originalCount
		constant.NotificationLimitDurationMinute = originalMinute
	})
	common.RedisEnabled = false
	constant.NotifyLimitCount = 2
	constant.NotificationLimitDurationMinute = 720

	tests := []struct {
		name        string
		windowStart time.Duration
		expected    bool
	}{
		{name: "limit reached two hours ago still blocks", windowStart: 2 * time.Hour, expected: false},
		{name: "limit reached after window expired allows", windowStart: 721 * time.Minute, expected: true},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			userId := 900001 + i
			key := fmt.Sprintf("%d:%s", userId, dto.NotifyTypeQuotaExceed)
			notifyLimitStore.Store(key, limitCount{Count: 2, Timestamp: time.Now().Add(-tt.windowStart)})
			t.Cleanup(func() { notifyLimitStore.Delete(key) })

			canSend, err := CheckNotificationLimit(userId, dto.NotifyTypeQuotaExceed)
			require.NoError(t, err)
			assert.Equal(t, tt.expected, canSend)
		})
	}
}

func TestCheckNotificationLimitRedisWindowSpansClockHours(t *testing.T) {
	originalRedis := common.RedisEnabled
	originalRDB := common.RDB
	originalCount := constant.NotifyLimitCount
	originalMinute := constant.NotificationLimitDurationMinute
	server := miniredis.RunT(t)
	common.RDB = redis.NewClient(&redis.Options{Addr: server.Addr(), MaxRetries: -1})
	t.Cleanup(func() {
		_ = common.RDB.Close()
		common.RDB = originalRDB
		common.RedisEnabled = originalRedis
		constant.NotifyLimitCount = originalCount
		constant.NotificationLimitDurationMinute = originalMinute
	})
	common.RedisEnabled = true
	constant.NotifyLimitCount = 2
	constant.NotificationLimitDurationMinute = 720

	// 窗口在 2 小时前开始并已发满，剩余 10 小时
	userId := 900010
	key := fmt.Sprintf("notify_limit:%d:%s", userId, dto.NotifyTypeQuotaExceed)
	require.NoError(t, server.Set(key, "2"))
	server.SetTTL(key, 10*time.Hour)

	steps := []struct {
		name     string
		elapse   time.Duration
		expected bool
	}{
		{name: "limit reached two hours ago still blocks", expected: false},
		{name: "new window opens after the old one ends", elapse: 10*time.Hour + time.Minute, expected: true},
		{name: "second notification in the new window", expected: true},
		{name: "third notification in the new window is blocked", expected: false},
		{name: "new window ends after the configured duration", elapse: 720 * time.Minute, expected: true},
	}
	for _, step := range steps {
		server.FastForward(step.elapse)
		canSend, err := CheckNotificationLimit(userId, dto.NotifyTypeQuotaExceed)
		require.NoError(t, err, step.name)
		assert.Equal(t, step.expected, canSend, step.name)
	}
}
