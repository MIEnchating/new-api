package middleware

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func useRateLimitMiniRedis(t *testing.T) (*miniredis.Miniredis, *redis.Client) {
	t.Helper()

	previousRedisEnabled := common.RedisEnabled
	previousRedisClient := common.RDB
	redisServer := miniredis.RunT(t)
	redisClient := redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
	require.NoError(t, redisClient.Ping(context.Background()).Err())

	common.RedisEnabled = true
	common.RDB = redisClient
	t.Cleanup(func() {
		_ = redisClient.Close()
		common.RedisEnabled = previousRedisEnabled
		common.RDB = previousRedisClient
	})

	return redisServer, redisClient
}

func performRateLimitRequest(router http.Handler, path string, remoteAddr string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, path, nil)
	request.RemoteAddr = remoteAddr
	router.ServeHTTP(recorder, request)
	return recorder
}

func TestRedisIPRateLimiterThresholdTTLAndNamespace(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.GET("/limited", rateLimitFactory(2, 37, "TEST"), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	remoteAddr := "192.0.2.10:12345"
	legacyKey := "rateLimit:TEST192.0.2.10"
	_, err := redisServer.Push(legacyKey, "legacy-list-entry")
	require.NoError(t, err)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/limited", remoteAddr).Code)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/limited", remoteAddr).Code)
	limitedResponse := performRateLimitRequest(router, "/limited", remoteAddr)
	assert.Equal(t, http.StatusTooManyRequests, limitedResponse.Code)
	assert.Equal(t, "37", limitedResponse.Header().Get("Retry-After"))

	key := redisIPRateLimitKey("TEST", "192.0.2.10")
	count, err := redisServer.Get(key)
	require.NoError(t, err)
	assert.Equal(t, "3", count)
	assert.Equal(t, 37*time.Second, redisServer.TTL(key))
	assert.True(t, redisServer.Exists(legacyKey), "the v2 counter must not touch an old list key")
}

func TestRedisUserRateLimiterUsesSharedFixedWindow(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	router := gin.New()
	router.GET(
		"/limited",
		func(c *gin.Context) { c.Set("id", 42) },
		userRateLimitFactory(1, 23, "USER"),
		func(c *gin.Context) { c.Status(http.StatusNoContent) },
	)

	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/limited", "192.0.2.20:12345").Code)
	assert.Equal(t, http.StatusTooManyRequests, performRateLimitRequest(router, "/limited", "198.51.100.20:12345").Code)

	key := redisUserRateLimitKey("USER", 42)
	assert.True(t, redisServer.Exists(key))
	assert.Equal(t, 23*time.Second, redisServer.TTL(key))
}

var lotteryRateLimitTestUsers atomic.Int64

var tokenUsageRateLimitTestUsers atomic.Int64

func TestTokenUsageRateLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousRedisEnabled := common.RedisEnabled
	previousEnable, previousNum, previousDuration := common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration
	common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = true, 1, 1200
	t.Cleanup(func() {
		common.RedisEnabled = previousRedisEnabled
		common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = previousEnable, previousNum, previousDuration
	})
	for _, backend := range []string{"memory", "redis"} {
		t.Run(backend, func(t *testing.T) {
			common.RedisEnabled = false
			var redisServer *miniredis.Miniredis
			if backend == "redis" {
				redisServer, _ = useRateLimitMiniRedis(t)
			}
			userID := 8400000 + int(tokenUsageRateLimitTestUsers.Add(2))
			router := gin.New()
			require.NoError(t, router.SetTrustedProxies(nil))
			completed := 0
			router.GET("/usage", func(c *gin.Context) { c.Set("id", userID) }, TokenUsageRateLimit(), func(c *gin.Context) {
				completed++
				c.Status(http.StatusNoContent)
			})
			router.GET("/unauthenticated", TokenUsageRateLimit(), func(c *gin.Context) {
				t.Error("unauthenticated requests must not reach the handler")
			})
			router.GET("/sensitive", func(c *gin.Context) { c.Set("id", userID) }, UserCriticalRateLimit("usage"), func(c *gin.Context) {
				c.Status(http.StatusNoContent)
			})

			const remoteAddr = "192.0.2.85:12345"
			assert.Equal(t, http.StatusUnauthorized, performRateLimitRequest(router, "/unauthenticated", remoteAddr).Code)
			assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/sensitive", remoteAddr).Code)
			assert.Equal(t, http.StatusTooManyRequests, performRateLimitRequest(router, "/sensitive", remoteAddr).Code)
			for i := range 60 {
				require.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/usage", remoteAddr).Code, "query %d", i+1)
			}
			limited := performRateLimitRequest(router, "/usage", "198.51.100.85:12345")
			assert.Equal(t, http.StatusTooManyRequests, limited.Code, "IP rotation must not bypass the limit")
			assert.Equal(t, "60", limited.Header().Get("Retry-After"))
			assert.Equal(t, 60, completed, "rejected requests must not reach the handler")
			userID++
			assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/usage", remoteAddr).Code, "users sharing an IP must have independent budgets")
			assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/sensitive", remoteAddr).Code, "balance polling must not consume the sensitive-operation budget")
			userID--
			if redisServer != nil {
				redisServer.FastForward(time.Minute)
				assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/usage", remoteAddr).Code, "polling must resume after the window expires")
			}
		})
	}
}

func TestLotteryDrawRateLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousEnable, previousNum, previousDuration := common.LotteryDrawRateLimitEnable, common.LotteryDrawRateLimitNum, common.LotteryDrawRateLimitDuration
	previousCriticalEnable, previousCriticalNum, previousCriticalDuration := common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration
	previousRedisEnabled := common.RedisEnabled
	t.Cleanup(func() {
		common.LotteryDrawRateLimitEnable, common.LotteryDrawRateLimitNum, common.LotteryDrawRateLimitDuration = previousEnable, previousNum, previousDuration
		common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = previousCriticalEnable, previousCriticalNum, previousCriticalDuration
		common.RedisEnabled = previousRedisEnabled
	})

	for _, backend := range []string{"memory", "redis"} {
		t.Run(backend, func(t *testing.T) {
			common.LotteryDrawRateLimitEnable, common.LotteryDrawRateLimitNum, common.LotteryDrawRateLimitDuration = true, 60, 60
			common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = true, 1, 1200
			common.RedisEnabled = false
			var redisServer *miniredis.Miniredis
			if backend == "redis" {
				redisServer, _ = useRateLimitMiniRedis(t)
			}

			userID := 8300000 + int(lotteryRateLimitTestUsers.Add(2))
			router := gin.New()
			require.NoError(t, router.SetTrustedProxies(nil))
			router.Use(func(c *gin.Context) { c.Set("id", userID) })
			completedDraws := 0
			router.POST("/draw", LotteryDrawRateLimit(), func(c *gin.Context) {
				completedDraws++
				c.Status(http.StatusNoContent)
			})
			router.GET("/critical", UserCriticalRateLimit("lottery-draw"), func(c *gin.Context) {
				c.Status(http.StatusNoContent)
			})
			draw := func(remoteAddr string) *httptest.ResponseRecorder {
				recorder := httptest.NewRecorder()
				request := httptest.NewRequest(http.MethodPost, "/draw", nil)
				request.RemoteAddr = remoteAddr
				router.ServeHTTP(recorder, request)
				return recorder
			}

			const remoteAddr = "192.0.2.80:12345"
			assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/critical", remoteAddr).Code)
			assert.Equal(t, http.StatusTooManyRequests, performRateLimitRequest(router, "/critical", remoteAddr).Code)
			// Exhausting the previous critical-operation bucket must not block draws.
			for i := range 60 {
				require.Equal(t, http.StatusNoContent, draw(remoteAddr).Code, "draw %d", i+1)
			}
			limited := draw("198.51.100.80:12345")
			assert.Equal(t, http.StatusTooManyRequests, limited.Code, "changing IP must not bypass the per-user limit")
			assert.Equal(t, "60", limited.Header().Get("Retry-After"))
			assert.Equal(t, 60, completedDraws, "rejected requests must not reach the draw handler")

			userID++
			assert.Equal(t, http.StatusNoContent, draw(remoteAddr).Code, "users sharing an IP have independent budgets")
			userID--

			if redisServer != nil {
				redisServer.FastForward(time.Minute)
				// The UI reveals each result after 2.4 seconds. All 100 chances
				// should remain usable without the old 20-draw/20-minute cap.
				for i := range 100 {
					require.Equal(t, http.StatusNoContent, draw(remoteAddr).Code, "sequential draw %d", i+1)
					redisServer.FastForward(2400 * time.Millisecond)
				}
			}

			common.LotteryDrawRateLimitEnable = false
			router.POST("/unlimited", LotteryDrawRateLimit(), func(c *gin.Context) {
				c.Status(http.StatusNoContent)
			})
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/unlimited", nil))
			assert.Equal(t, http.StatusNoContent, response.Code)
		})
	}
}

func TestRedisEmailVerificationRateLimiterPreservesResponseAndTTL(t *testing.T) {
	gin.SetMode(gin.TestMode)
	redisServer, _ := useRateLimitMiniRedis(t)

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.GET("/verify", EmailVerificationRateLimit(), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	remoteAddr := "192.0.2.30:12345"
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/verify", remoteAddr).Code)
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/verify", remoteAddr).Code)
	response := performRateLimitRequest(router, "/verify", remoteAddr)
	assert.Equal(t, http.StatusTooManyRequests, response.Code)
	assert.JSONEq(t, `{"success":false,"message":"Please wait 30 seconds before requesting another verification code.","message_key":"Please wait {{seconds}} seconds before requesting another verification code.","message_params":{"seconds":30}}`, response.Body.String())

	key := redisIPRateLimitKey(EmailVerificationRateLimitMark, "192.0.2.30")
	assert.True(t, redisServer.Exists(key))
	assert.Equal(t, time.Duration(EmailVerificationDuration)*time.Second, redisServer.TTL(key))
}

func TestRedisFixedWindowIsAtomicUnderConcurrency(t *testing.T) {
	redisServer, _ := useRateLimitMiniRedis(t)
	const (
		requestCount = 20
		maximumCount = 7
		duration     = int64(41)
	)
	key := redisIPRateLimitKey("CONCURRENT", "192.0.2.40")

	var allowedCount atomic.Int64
	errorsFound := make(chan error, requestCount)
	var waitGroup sync.WaitGroup
	waitGroup.Add(requestCount)
	for range requestCount {
		go func() {
			defer waitGroup.Done()
			allowed, _, _, err := redisFixedWindowTake(context.Background(), key, maximumCount, duration)
			if err != nil {
				errorsFound <- err
				return
			}
			if allowed {
				allowedCount.Add(1)
			}
		}()
	}
	waitGroup.Wait()
	close(errorsFound)
	for err := range errorsFound {
		require.NoError(t, err)
	}

	assert.Equal(t, int64(maximumCount), allowedCount.Load())
	count, err := redisServer.Get(key)
	require.NoError(t, err)
	assert.Equal(t, "20", count)
	assert.Equal(t, time.Duration(duration)*time.Second, redisServer.TTL(key))
}

func TestRedisFixedWindowResetsAtBoundary(t *testing.T) {
	redisServer, _ := useRateLimitMiniRedis(t)
	const duration = int64(10)
	key := redisIPRateLimitKey("BOUNDARY", "192.0.2.50")

	for range 2 {
		allowed, _, _, err := redisFixedWindowTake(context.Background(), key, 2, duration)
		require.NoError(t, err)
		assert.True(t, allowed)
	}
	allowed, _, _, err := redisFixedWindowTake(context.Background(), key, 2, duration)
	require.NoError(t, err)
	assert.False(t, allowed)

	// This reset is intentional fixed-window behavior. A client can consume one
	// full allowance immediately before and another immediately after a boundary.
	redisServer.FastForward(time.Duration(duration) * time.Second)
	for range 2 {
		allowed, _, _, err = redisFixedWindowTake(context.Background(), key, 2, duration)
		require.NoError(t, err)
		assert.True(t, allowed)
	}
}

func TestRedisFixedWindowRepairsCounterWithoutTTL(t *testing.T) {
	redisServer, _ := useRateLimitMiniRedis(t)
	const duration = int64(29)
	key := redisIPRateLimitKey("MISSING-TTL", "192.0.2.51")
	redisServer.Set(key, "5")

	allowed, count, ttl, err := redisFixedWindowTake(context.Background(), key, 3, duration)
	require.NoError(t, err)
	assert.False(t, allowed)
	assert.Equal(t, int64(6), count)
	assert.Equal(t, duration, ttl)
	assert.Equal(t, time.Duration(duration)*time.Second, redisServer.TTL(key))

	redisServer.FastForward(time.Duration(duration) * time.Second)
	assert.False(t, redisServer.Exists(key), "a recovered counter must not remain permanently rate-limited")
}

func TestRedisFailurePolicies(t *testing.T) {
	gin.SetMode(gin.TestMode)
	_, redisClient := useRateLimitMiniRedis(t)
	require.NoError(t, redisClient.Close())

	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.GET("/ip", rateLimitFactory(1, 30, "FAIL-IP"), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})
	router.GET(
		"/user",
		func(c *gin.Context) { c.Set("id", 7) },
		userRateLimitFactory(1, 30, "FAIL-USER"),
		func(c *gin.Context) { c.Status(http.StatusNoContent) },
	)
	router.GET("/email", EmailVerificationRateLimit(), func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	ipResponse := performRateLimitRequest(router, "/ip", "192.0.2.60:12345")
	assert.Equal(t, http.StatusInternalServerError, ipResponse.Code)
	assert.Empty(t, ipResponse.Body.String())
	userResponse := performRateLimitRequest(router, "/user", "192.0.2.61:12345")
	assert.Equal(t, http.StatusInternalServerError, userResponse.Code)
	assert.Empty(t, userResponse.Body.String())
	assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/email", "192.0.2.62:12345").Code)
}

func TestRedisRateLimiterRequestContextErrors(t *testing.T) {
	useRateLimitMiniRedis(t)

	canceledContext := func() context.Context {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		return ctx
	}
	expiredContext := func() context.Context {
		ctx, cancel := context.WithDeadline(context.Background(), time.Unix(0, 0))
		cancel()
		return ctx
	}

	tests := []struct {
		name       string
		path       string
		requestCtx func() context.Context
		wantStatus int
		wantLogged bool
	}{
		{name: "IP limiter client canceled", path: "/ip", requestCtx: canceledContext, wantStatus: 499},
		{name: "user limiter client canceled", path: "/user", requestCtx: canceledContext, wantStatus: 499},
		{name: "IP limiter deadline exceeded", path: "/ip", requestCtx: expiredContext, wantStatus: http.StatusInternalServerError, wantLogged: true},
		{name: "user limiter deadline exceeded", path: "/user", requestCtx: expiredContext, wantStatus: http.StatusInternalServerError, wantLogged: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var logs bytes.Buffer
			common.LogWriterMu.Lock()
			previousErrorWriter := gin.DefaultErrorWriter
			gin.DefaultErrorWriter = &logs
			common.LogWriterMu.Unlock()
			restoreErrorWriter := func() {
				common.LogWriterMu.Lock()
				gin.DefaultErrorWriter = previousErrorWriter
				common.LogWriterMu.Unlock()
			}
			t.Cleanup(restoreErrorWriter)

			downstreamCalled := false
			downstream := func(c *gin.Context) {
				downstreamCalled = true
				c.Status(http.StatusNoContent)
			}
			router := gin.New()
			require.NoError(t, router.SetTrustedProxies(nil))
			router.GET("/ip", rateLimitFactory(1, 30, "CTX-IP"), downstream)
			router.GET("/user", func(c *gin.Context) { c.Set("id", 9) }, userRateLimitFactory(1, 30, "CTX-USER"), downstream)

			recorder := httptest.NewRecorder()
			request := httptest.NewRequestWithContext(tt.requestCtx(), http.MethodGet, tt.path, nil)
			request.RemoteAddr = "192.0.2.63:12345"
			router.ServeHTTP(recorder, request)
			restoreErrorWriter()

			assert.Equal(t, tt.wantStatus, recorder.Code)
			assert.Empty(t, recorder.Body.String())
			assert.False(t, downstreamCalled)
			assert.Equal(t, tt.wantLogged, strings.Contains(logs.String(), "rate limit check failed"), logs.String())
		})
	}
}

func TestGlobalWebRateLimitCountsFrontendFilesInStaticBucket(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousWebEnable, previousWebNum, previousWebDuration := common.GlobalWebRateLimitEnable, common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration
	previousStaticEnable, previousStaticNum, previousStaticDuration := common.GlobalStaticRateLimitEnable, common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration
	t.Cleanup(func() {
		common.GlobalWebRateLimitEnable, common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration = previousWebEnable, previousWebNum, previousWebDuration
		common.GlobalStaticRateLimitEnable, common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration = previousStaticEnable, previousStaticNum, previousStaticDuration
	})
	common.GlobalWebRateLimitEnable, common.GlobalWebRateLimitNum, common.GlobalWebRateLimitDuration = true, 2, 41
	common.GlobalStaticRateLimitNum, common.GlobalStaticRateLimitDuration = 2, 43

	frontendDir := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(frontendDir, "static", "js"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "static", "js", "app.js"), []byte("app"), 0o644))
	frontendFS := static.LocalFile(frontendDir, false)

	const clientIP = "192.0.2.70"
	const remoteAddr = clientIP + ":12345"

	t.Run("static limiter disabled by default", func(t *testing.T) {
		redisServer, _ := useRateLimitMiniRedis(t)
		common.GlobalStaticRateLimitEnable = false
		router := gin.New()
		require.NoError(t, router.SetTrustedProxies(nil))
		router.NoRoute(GlobalWebRateLimit(frontendFS), func(c *gin.Context) { c.Status(http.StatusNoContent) })

		for range 5 {
			assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/app.js", remoteAddr).Code)
		}
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/channels", remoteAddr).Code)
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/missing.js", remoteAddr).Code)
		pageResponse := performRateLimitRequest(router, "/channels", remoteAddr)
		assert.Equal(t, http.StatusTooManyRequests, pageResponse.Code)
		assert.Equal(t, "41", pageResponse.Header().Get("Retry-After"))

		webCount, err := redisServer.Get(redisIPRateLimitKey("GW", clientIP))
		require.NoError(t, err)
		assert.Equal(t, "3", webCount)
		assert.False(t, redisServer.Exists(redisIPRateLimitKey("GS", clientIP)))
	})

	t.Run("static limiter enabled uses its own bucket", func(t *testing.T) {
		redisServer, _ := useRateLimitMiniRedis(t)
		common.GlobalStaticRateLimitEnable = true
		router := gin.New()
		require.NoError(t, router.SetTrustedProxies(nil))
		router.NoRoute(GlobalWebRateLimit(frontendFS), func(c *gin.Context) { c.Status(http.StatusNoContent) })

		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/app.js", remoteAddr).Code)
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/static/js/app.js", remoteAddr).Code)
		staticResponse := performRateLimitRequest(router, "/static/js/app.js", remoteAddr)
		assert.Equal(t, http.StatusTooManyRequests, staticResponse.Code)
		assert.Equal(t, "43", staticResponse.Header().Get("Retry-After"))
		assert.Equal(t, http.StatusNoContent, performRateLimitRequest(router, "/channels", remoteAddr).Code)

		staticCount, err := redisServer.Get(redisIPRateLimitKey("GS", clientIP))
		require.NoError(t, err)
		assert.Equal(t, "3", staticCount)
		webCount, err := redisServer.Get(redisIPRateLimitKey("GW", clientIP))
		require.NoError(t, err)
		assert.Equal(t, "1", webCount)
	})
}
