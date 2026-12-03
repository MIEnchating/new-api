package controller

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/perf_metrics_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

func usablePerfMetricGroups(c *gin.Context) []string {
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	usableGroups := service.GetUserUsableGroups(userGroup)
	// A non-nil empty list restricts the metrics query to zero groups.
	groups := make([]string, 0, len(usableGroups))
	for group := range usableGroups {
		if group == "auto" || ratio_setting.ContainsGroupRatio(group) {
			groups = append(groups, group)
		}
	}
	return groups
}

func GetPerfMetricsSummary(c *gin.Context) {
	getPerfMetricsSummary(c, usablePerfMetricGroups(c), false)
}

// GetTokenGroupMetrics only exposes groups available to the authenticated user.
func GetTokenGroupMetrics(c *gin.Context) {
	result, err := perfmetrics.QueryGroupSummary(24, usablePerfMetricGroups(c))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

func GetDashboardPerfMetricsSummary(c *gin.Context) {
	getPerfMetricsSummary(c, append(lo.Keys(ratio_setting.GetGroupRatioCopy()), "auto"), true)
}

func getPerfMetricsSummary(c *gin.Context, groups []string, includeLegacy bool) {
	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	recentModels := c.QueryArray("recent_model")
	if len(recentModels) > perfmetrics.MaxRecentModels {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	result, err := perfmetrics.QuerySummaryAll(hours, groups, includeLegacy, recentModels...)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}

func GetCacheMetrics(c *gin.Context) {
	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	availableGroups := getAvailableCacheGroups()
	configuredGroups := perf_metrics_setting.GetCacheMonitorGroups()
	displayGroups := resolveCacheMonitorGroups(availableGroups, configuredGroups)
	countsVisible := c.GetInt("role") >= common.RoleAdminUser
	result, err := perfmetrics.QueryCache(hours, displayGroups, countsVisible)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}
	if !countsVisible {
		hideCacheMetricCounts(&result)
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"start_ts":          result.StartTs,
			"end_ts":            result.EndTs,
			"groups":            result.Groups,
			"summary":           result.Summary,
			"baseline":          perf_metrics_setting.GetHealthThresholds().WarningCacheRate,
			"health_thresholds": perf_metrics_setting.GetHealthThresholds(),
			"bucket_seconds":    perf_metrics_setting.GetBucketSeconds(),
			"available_groups":  availableGroups,
			"display_groups":    displayGroups,
			"all_groups":        len(configuredGroups) == 0,
			"counts_visible":    countsVisible,
		},
	})
}

func hideCacheMetricCounts(result *perfmetrics.CacheQueryResult) {
	if result == nil {
		return
	}
	for groupIndex := range result.Groups {
		result.Groups[groupIndex].RequestCount = 0
		result.Groups[groupIndex].HitCount = 0
		for pointIndex := range result.Groups[groupIndex].Series {
			result.Groups[groupIndex].Series[pointIndex].RequestCount = 0
			result.Groups[groupIndex].Series[pointIndex].HitCount = 0
		}
	}
}

func getAvailableCacheGroups() []string {
	groups := append(lo.Keys(ratio_setting.GetGroupRatioCopy()), "auto")
	groups = lo.Uniq(groups)
	ordered := service.OrderGroupNames(groups)
	if !lo.Contains(ordered, "auto") {
		ordered = append(ordered, "auto")
	}
	return ordered
}

func resolveCacheMonitorGroups(availableGroups []string, configuredGroups []string) []string {
	if len(configuredGroups) == 0 {
		return append([]string(nil), availableGroups...)
	}

	allowed := lo.SliceToMap(availableGroups, func(group string) (string, struct{}) {
		return group, struct{}{}
	})
	resolved := make([]string, 0, len(configuredGroups))
	seen := make(map[string]struct{}, len(configuredGroups))
	for _, rawGroup := range configuredGroups {
		group := strings.TrimSpace(rawGroup)
		if _, ok := allowed[group]; !ok {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		resolved = append(resolved, group)
	}
	return resolved
}

type updateCacheHitRateBaselineRequest struct {
	Baseline *int `json:"baseline"`
}

func validateCacheHitRateBaseline(baseline int) error {
	if baseline < 0 || baseline > 100 {
		return fmt.Errorf("缓存命中率基线必须在 0 到 100 之间")
	}
	return nil
}

func UpdateCacheHitRateBaseline(c *gin.Context) {
	var request updateCacheHitRateBaselineRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorMsg(c, "无效的参数")
		return
	}
	if request.Baseline == nil {
		common.ApiErrorMsg(c, "无效的参数")
		return
	}
	if err := validateCacheHitRateBaseline(*request.Baseline); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}

	thresholds := perf_metrics_setting.GetHealthThresholds()
	thresholds.WarningCacheRate = float64(*request.Baseline)
	thresholds.CriticalCacheRate = min(thresholds.CriticalCacheRate, thresholds.WarningCacheRate)
	encoded, err := common.Marshal(thresholds)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOptionsBulk(map[string]string{
		"perf_metrics_setting.cache_hit_rate_baseline": strconv.Itoa(*request.Baseline),
		"perf_metrics_setting.health_thresholds":       string(encoded),
	}); err != nil {
		common.ApiError(c, err)
		return
	}

	recordManageAudit(c, "cache_hit_rate_baseline.update", map[string]any{
		"baseline": *request.Baseline,
	})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"baseline": *request.Baseline,
		},
	})
}

type updateCacheMonitorGroupsRequest struct {
	AllGroups bool     `json:"all_groups"`
	Groups    []string `json:"groups"`
}

func normalizeCacheMonitorGroups(request updateCacheMonitorGroupsRequest, availableGroups []string) ([]string, error) {
	if request.AllGroups {
		return []string{}, nil
	}

	groups := resolveCacheMonitorGroups(availableGroups, request.Groups)
	if len(groups) == 0 {
		return nil, fmt.Errorf("至少选择一个缓存监控分组")
	}
	if len(groups) != len(lo.Uniq(lo.Map(request.Groups, func(group string, _ int) string {
		return strings.TrimSpace(group)
	}))) {
		return nil, fmt.Errorf("缓存监控分组包含无效选项")
	}
	return groups, nil
}

func buildCacheMonitorGroupsAuditParams(
	availableGroups []string,
	previousGroups []string,
	groups []string,
) map[string]any {
	displayGroups := resolveCacheMonitorGroups(availableGroups, groups)
	previousDisplayGroups := resolveCacheMonitorGroups(availableGroups, previousGroups)
	return map[string]any{
		"all_groups":              len(groups) == 0,
		"display_groups":          displayGroups,
		"group_count":             len(displayGroups),
		"previous_all_groups":     len(previousGroups) == 0,
		"previous_display_groups": previousDisplayGroups,
	}
}

func UpdateCacheMonitorGroups(c *gin.Context) {
	var request updateCacheMonitorGroupsRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorMsg(c, "无效的参数")
		return
	}

	availableGroups := getAvailableCacheGroups()
	previousGroups := perf_metrics_setting.GetCacheMonitorGroups()
	groups, err := normalizeCacheMonitorGroups(request, availableGroups)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	encoded, err := common.Marshal(groups)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOptionsBulk(map[string]string{"perf_metrics_setting.cache_monitor_groups": string(encoded)}); err != nil {
		common.ApiError(c, err)
		return
	}

	displayGroups := resolveCacheMonitorGroups(availableGroups, groups)
	auditParams := buildCacheMonitorGroupsAuditParams(availableGroups, previousGroups, groups)
	recordManageAudit(c, "cache_monitor_groups.update", auditParams)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"all_groups":     len(groups) == 0,
			"display_groups": displayGroups,
		},
	})
}

func GetPerfMetrics(c *gin.Context) {
	modelName := c.Query("model")
	if modelName == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "model is required",
		})
		return
	}

	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	result, err := perfmetrics.Query(perfmetrics.QueryParams{
		Model:         modelName,
		Group:         c.Query("group"),
		Hours:         hours,
		AllowedGroups: usablePerfMetricGroups(c),
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}

func UpdateMonitorHealthThresholds(c *gin.Context) {
	var thresholds perf_metrics_setting.HealthThresholds
	if err := common.DecodeJson(c.Request.Body, &thresholds); err != nil {
		common.ApiErrorMsg(c, "无效的参数")
		return
	}
	if err := thresholds.Validate(); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	encoded, err := common.Marshal(thresholds)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOptionsBulk(map[string]string{"perf_metrics_setting.health_thresholds": string(encoded)}); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "option.update", map[string]any{"key": "perf_metrics_setting.health_thresholds", "health_thresholds": thresholds})
	c.JSON(http.StatusOK, gin.H{"success": true, "data": thresholds})
}
