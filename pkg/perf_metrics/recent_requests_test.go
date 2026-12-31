package perfmetrics

import (
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRecentRequestStatusUsesFinalResultsAndSeparateWindows(t *testing.T) {
	const now int64 = 10000
	acc := newRequestStatusAccumulator(now)
	for _, row := range []model.RelayRequestSample{
		{CreatedAt: now, RequestId: "same", Type: model.LogTypeConsume, UseTime: 2, Group: "a"},
		{CreatedAt: now - 1, RequestId: "same", Type: model.LogTypeError, UseTime: 10, Group: "b"},
		{CreatedAt: now - 300, RequestId: "failure", Type: model.LogTypeError, UseTime: 4, Group: "a"},
		{CreatedAt: now - 1800, RequestId: "older", Type: model.LogTypeConsume, UseTime: 6, Group: "a"},
	} {
		acc.add(row)
	}
	stats := acc.stats
	assert.Equal(t, RequestWindowStats{RequestCount: 2, SuccessCount: 1, FailureCount: 1, SuccessRate: 50, AvgLatencyMs: 3000, LastRequestAt: now, HasData: true}, stats.FiveMinutes)
	assert.EqualValues(t, 3, stats.ThirtyMinutes.RequestCount)
	assert.InDelta(t, 200.0/3, stats.ThirtyMinutes.SuccessRate, 0.0001)
	assert.EqualValues(t, 4000, stats.ThirtyMinutes.AvgLatencyMs)
	assert.NotContains(t, stats.ByGroup, "b")
	require.Len(t, stats.ByGroup["a"].Samples, 3)
	assert.Equal(t, RequestSample{Time: now, LatencyMs: 2000, Success: true}, stats.ByGroup["a"].Samples[0])
}

func TestModelAvailabilityIsScopedToGroupAndFinalOutcome(t *testing.T) {
	acc := newRequestStatusAccumulator(10000)
	for _, row := range []model.RelayRequestSample{
		{RequestId: "one", Group: "a", ModelName: "v1", Type: model.LogTypeConsume, CreatedAt: 10000},
		{RequestId: "one", Group: "a", ModelName: "v1", Type: model.LogTypeError, CreatedAt: 9999},
		{RequestId: "two", Group: "a", ModelName: "v2", Type: model.LogTypeConsume, UseTime: 12, CreatedAt: 9999},
		{RequestId: "three", Group: "b", ModelName: "v1", Type: model.LogTypeError, CreatedAt: 9998},
		{RequestId: "four", Group: "a", ModelName: "v1", Type: model.LogTypeError, CreatedAt: 9930},
	} {
		acc.add(row)
	}
	group := acc.stats.ByGroup["a"]
	assert.Equal(t, AvailabilitySummary{HasData: true, SuccessRate: 50, LatencyMs: new(int64(0)), Minutes: [30]uint8{28: MinuteFailed, 29: MinuteSuccess}}, group.ModelAvailability("v1"))
	assert.Equal(t, AvailabilitySummary{HasData: true, SuccessRate: 100, LatencyMs: new(int64(12000)), Minutes: [30]uint8{29: MinuteSlow}}, group.ModelAvailability("v2"))
	assert.Equal(t, AvailabilitySummary{}, group.ModelAvailability("V1"))
}

func TestAvailabilityMinutesUseFirstTokenAndShareOfSlowResponses(t *testing.T) {
	const now = 10000
	acc := newRequestStatusAccumulator(now)
	for i, row := range []model.RelayRequestSample{
		{CreatedAt: now, UseTime: 60, TTFTMs: 450},
		{CreatedAt: now, UseTime: 12, TTFTMs: 11999},
		{CreatedAt: now, UseTime: 20, TTFTMs: 12000},
		{CreatedAt: now - 60, UseTime: 55, TTFTMs: 950},
		{CreatedAt: now - 60, UseTime: 12},
		{CreatedAt: now - 120, UseTime: 12, TTFTMs: 12000},
		{CreatedAt: now - 180, UseTime: 9},
		{CreatedAt: now - 240, UseTime: 15, TTFTMs: 11999},
		{CreatedAt: now - 300, UseTime: 11},
	} {
		row.RequestId, row.Group, row.ModelName, row.Type = strconv.Itoa(i), "a", "v1", model.LogTypeConsume
		acc.add(row)
	}
	acc.add(model.RelayRequestSample{CreatedAt: now - 180, RequestId: "fail", Group: "a", ModelName: "v1", Type: model.LogTypeError})
	expected := [30]uint8{24: MinuteSuccess, 25: MinuteSuccess, 26: MinuteFailed, 27: MinuteSlow, 28: MinuteSlow, 29: MinuteSuccess}
	group := acc.stats.ByGroup["a"]
	assert.Equal(t, expected, acc.stats.AvailabilitySummary().Minutes)
	assert.Equal(t, expected, group.AvailabilitySummary().Minutes)
	assert.Equal(t, expected, group.ModelAvailability("v1").Minutes)
}

func TestStatusCacheUsesSameFinalRequestsAsMinutes(t *testing.T) {
	const now = 3660
	acc := newRequestStatusAccumulator(now)
	acc.cacheGroups = []string{"a"}
	for _, row := range []model.RelayRequestSample{
		{CreatedAt: now, RequestId: "latest", Group: "a", ModelName: "v1", Type: model.LogTypeConsume, TTFTMs: 800, UseTime: 35, CacheReadTokens: 80, CacheInputTokens: 100},
		{CreatedAt: now - 1, RequestId: "latest", Group: "a", ModelName: "v1", Type: model.LogTypeConsume, CacheReadTokens: 999, CacheInputTokens: 999},
		{CreatedAt: now - 2, RequestId: "fail", Group: "a", ModelName: "v2", Type: model.LogTypeError, CacheReadTokens: 900, CacheInputTokens: 900},
		{CreatedAt: now - 3, RequestId: "disabled", Group: "b", ModelName: "v1", Type: model.LogTypeConsume, CacheReadTokens: 50, CacheInputTokens: 100},
		{CreatedAt: now - 120, RequestId: "before-hour", Group: "a", ModelName: "v1", Type: model.LogTypeConsume, UseTime: 12, CacheReadTokens: 20, CacheInputTokens: 300},
		{CreatedAt: now - 1799, RequestId: "first", Group: "a", ModelName: "v3", Type: model.LogTypeConsume, UseTime: 1, CacheInputTokens: 100},
	} {
		acc.add(row)
	}
	a := acc.stats.ByGroup["a"]
	assert.Equal(t, new(20.0), a.GroupAvailability().CacheHitRate)
	assert.Equal(t, AvailabilitySummary{HasData: true, SuccessRate: 100, Minutes: [30]uint8{27: MinuteSlow, 29: MinuteSuccess}, CacheHitRate: new(25.0), LatencyMs: new(int64(6400))}, a.ModelAvailability("v1"))
	assert.Nil(t, a.ModelAvailability("v2").CacheHitRate)
	assert.Equal(t, new(0.0), a.ModelAvailability("v3").CacheHitRate)
	assert.Nil(t, acc.stats.ByGroup["b"].GroupAvailability().CacheHitRate)
	assert.Nil(t, acc.stats.ByGroup["b"].ModelAvailability("v1").CacheHitRate)
	assert.Nil(t, a.AvailabilitySummary().CacheHitRate)
}

func TestAvailabilityMinutesPreserveWorstOutcomeBeyondSampleLimit(t *testing.T) {
	const now int64 = 10000
	acc := newRequestStatusAccumulator(now)
	for i := range 288 {
		acc.add(model.RelayRequestSample{CreatedAt: now, RequestId: strconv.Itoa(i), Type: model.LogTypeConsume})
	}
	acc.add(model.RelayRequestSample{CreatedAt: now - 30, RequestId: "fail", Type: model.LogTypeError})
	acc.add(model.RelayRequestSample{CreatedAt: now - 40, RequestId: "slow", Type: model.LogTypeConsume, UseTime: 12})
	acc.add(model.RelayRequestSample{CreatedAt: now - 60, RequestId: "slow2", Type: model.LogTypeConsume, UseTime: 12})
	acc.add(model.RelayRequestSample{CreatedAt: now - 1800, RequestId: "first", Type: model.LogTypeConsume, UseTime: 9})
	var minutes [30]uint8
	minutes[0], minutes[28], minutes[29] = MinuteSuccess, MinuteSlow, MinuteFailed
	expected := AvailabilitySummary{HasData: true, SuccessRate: 99.7, Minutes: minutes}
	assert.Equal(t, expected, acc.stats.ByGroup["default"].AvailabilitySummary())
	assert.Equal(t, expected, acc.stats.AvailabilitySummary())
}

func TestRecentRequestStatusFirstTokenWindows(t *testing.T) {
	const now int64 = 10000
	rows := []model.RelayRequestSample{
		{CreatedAt: now, RequestId: "retry", Type: model.LogTypeConsume, Group: "b", TTFTMs: 8000},
		{CreatedAt: now - 1, RequestId: "retry", Type: model.LogTypeConsume, Group: "a", TTFTMs: 9000},
		{CreatedAt: now - 2, RequestId: "failure", Type: model.LogTypeError, Group: "a", TTFTMs: 5000},
		{CreatedAt: now - 3, RequestId: "no-timing", Type: model.LogTypeConsume, Group: "a"},
	}
	for i := int64(20); i > 10; i-- {
		rows = append(rows, model.RelayRequestSample{
			CreatedAt: now - (21-i)*180, RequestId: strconv.FormatInt(i, 10),
			Type: model.LogTypeConsume, Group: "a", TTFTMs: i * 100,
		})
	}
	acc := newRequestStatusAccumulator(now)
	for _, row := range rows {
		acc.add(row)
	}
	stats := acc.stats
	a := stats.ByGroup["a"]
	assert.EqualValues(t, 1, a.FiveMinutes.TTFTCount)
	assert.EqualValues(t, 2000, a.FiveMinutes.AvgTTFTMs)
	assert.EqualValues(t, 10, a.ThirtyMinutes.TTFTCount)
	assert.EqualValues(t, 1550, a.ThirtyMinutes.AvgTTFTMs)
	assert.EqualValues(t, 8000, stats.ByGroup["b"].ThirtyMinutes.AvgTTFTMs)
	assert.EqualValues(t, 11, stats.ThirtyMinutes.TTFTCount)
}

func TestBuildRequestWindowStats(t *testing.T) {
	assert.Equal(
		t,
		RequestWindowStats{RequestCount: 6, SuccessCount: 5, FailureCount: 1, SuccessRate: 83.33, AvgLatencyMs: 1500, LastRequestAt: 42, HasData: true},
		buildRequestWindowStats(6, 5, 1.5, 42),
	)
	assert.Equal(t, RequestWindowStats{}, buildRequestWindowStats(0, 0, 0, 0))
}

func TestRecentSuccessSeriesAggregatesHoursByRequestCount(t *testing.T) {
	assert.Equal(t, []SuccessRatePoint{
		{Ts: 3600, SuccessRate: 75},
		{Ts: 10800, SuccessRate: 33.33},
	}, recentSuccessSeries(map[int64]counters{
		3600:  {requestCount: 1, successCount: 0},
		3900:  {requestCount: 3, successCount: 3},
		7200:  {},
		11100: {requestCount: 3, successCount: 1},
	}))
	assert.Empty(t, recentSuccessSeries(nil))
	assert.Empty(t, recentSuccessSeries(map[int64]counters{3600: {}}))
}
