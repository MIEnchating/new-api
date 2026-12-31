package controller

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/internal/testdb"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func requireAnimationMediaTools(t *testing.T) {
	t.Helper()
	launcher := os.Getenv("ANIMATION_MEDIA_SANDBOX")
	if launcher == "" {
		launcher = "bwrap"
	}
	for _, name := range []string{"ffmpeg", "ffprobe", launcher, "prlimit"} {
		if _, err := exec.LookPath(name); err != nil {
			t.Skipf("animation media integration requires %s", name)
		}
	}
}

func TestAnimationGalleryUnavailableSandbox(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ANIMATION_GALLERY_DIR", dir)
	t.Setenv("ANIMATION_MEDIA_SANDBOX", filepath.Join(dir, "denied"))
	require.NoError(t, os.WriteFile(os.Getenv("ANIMATION_MEDIA_SANDBOX"), []byte("#!/bin/sh\necho 'bwrap: No permissions to create a new namespace' >&2\nexit 1\n"), 0700))
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	for key, value := range map[string]string{
		"title": "", "model": "gpt-6.3-astra", "group": "codex-pro-旗舰", "effort": "high",
		"project": `{"prompt":"Coins","files":[{"path":"animation.js","code":"// video-spec: {\"durationSeconds\":42}\nfunction renderFrame(){}"}]}`,
	} {
		require.NoError(t, form.WriteField(key, value))
	}
	part, err := form.CreateFormFile("video", "animation.mp4")
	require.NoError(t, err)
	_, err = part.Write([]byte("clip"))
	require.NoError(t, err)
	require.NoError(t, form.Close())
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set("id", 7)
	c.Request = httptest.NewRequest(http.MethodPost, "/", &body)
	c.Request.Header.Set("Content-Type", form.FormDataContentType())
	PublishAnimation(c)
	assert.False(t, gjson.Get(w.Body.String(), "success").Bool())
	assert.Contains(t, w.Body.String(), "Gallery video processing is unavailable")
	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	assert.Len(t, entries, 1, "only the test launcher should remain")
}

func TestAnimationHighDefinitionPreview(t *testing.T) {
	requireAnimationMediaTools(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "input")
	require.NoError(t, exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=5",
		"-f", "lavfi", "-i", "sine=duration=5", "-c:v", "libx264", "-threads", "2", "-preset", "ultrafast",
		"-b:v", "15552k", "-c:a", "aac", "-f", "mp4", path).Run())
	original, err := os.ReadFile(path)
	require.NoError(t, err)
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("video", "clip.mp4")
	require.NoError(t, err)
	_, err = part.Write(original)
	require.NoError(t, err)
	require.NoError(t, form.Close())
	upload, err := multipart.NewReader(&body, form.Boundary()).ReadForm(1 << 20)
	require.NoError(t, err)
	defer upload.RemoveAll()

	stage := t.TempDir()
	ext, cover, err := prepareAnimationMedia(t.Context(), stage, upload.File["video"][0])
	require.NoError(t, err)
	assert.Equal(t, ".mp4", ext)
	assert.Contains(t, cover, "data:image/jpeg;base64,")
	stored, err := os.ReadFile(filepath.Join(stage, "input"))
	require.NoError(t, err)
	assert.True(t, bytes.Equal(original, stored), "the HD video and soundtrack must be unchanged")
	preview, err := exec.Command("ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration,size", "-of", "json", filepath.Join(stage, "hover.mp4")).Output()
	require.NoError(t, err)
	assert.Len(t, gjson.GetBytes(preview, "streams").Array(), 1)
	assert.Equal(t, "video", gjson.GetBytes(preview, "streams.0.codec_type").String())
	assert.Equal(t, int64(854), gjson.GetBytes(preview, "streams.0.width").Int())
	assert.Equal(t, int64(480), gjson.GetBytes(preview, "streams.0.height").Int())
	assert.InDelta(t, 4, gjson.GetBytes(preview, "format.duration").Float(), 0.04)
	t.Logf("1080p original %d bytes, silent preview %s bytes", len(stored), gjson.GetBytes(preview, "format.size").String())
}

func TestAnimationGalleryDatabaseMatrix(t *testing.T) {
	requireAnimationMediaTools(t)
	clip, err := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=960x540:r=24:d=1", "-f", "lavfi", "-i", "sine=duration=1", "-c:v", "libvpx-vp9", "-threads", "2", "-speed", "8", "-c:a", "libopus", "-f", "webm", "pipe:1").Output()
	require.NoError(t, err)
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dsn := testdb.IsolatedDSN(t, dialect)
			previousDB, previousPath, previousMaster := model.DB, common.SQLitePath, common.IsMasterNode
			mainType, logType := common.MainDatabaseType(), common.LogDatabaseType()
			t.Cleanup(func() {
				model.DB, common.SQLitePath, common.IsMasterNode = previousDB, previousPath, previousMaster
				common.SetDatabaseTypes(mainType, logType)
			})
			t.Setenv("SQL_DSN", dsn)
			common.SQLitePath = filepath.Join(t.TempDir(), "gallery.db")
			common.IsMasterNode = true
			directory := t.TempDir()
			t.Setenv("ANIMATION_GALLERY_DIR", directory)
			require.NoError(t, model.InitDB())
			conn, err := model.DB.DB()
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, conn.Close()) })
			var version string
			query := "SELECT VERSION()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, model.DB.Raw(query).Scan(&version).Error)
			t.Log(version)
			r := gin.New()
			r.Use(func(c *gin.Context) {
				id, _ := strconv.Atoi(c.GetHeader("Test-Owner"))
				c.Set("id", id)
				if id == 99 {
					c.Set("role", common.RoleAdminUser)
				} else {
					c.Set("role", common.RoleCommonUser)
				}
			})
			r.GET("/", ListAnimations)
			r.POST("/", PublishAnimation)
			r.GET("/:id", PlayAnimation)
			r.GET("/:id/video", PlayAnimation)
			r.GET("/:id/project", GetAnimationProject)
			r.GET("/:id/info", GetAnimation)
			r.POST("/:id/review/:decision", ReviewAnimation)
			r.DELETE("/:id", UnpublishAnimation)
			r.DELETE("/:id/permanent", DeleteAnimation)
			r.POST("/:id/publish", RepublishAnimation)
			project := `{"prompt":"Original prompt","files":[{"path":"animation.js","code":"// video-spec: {\"width\":960,\"height\":540,\"fps\":24,\"durationSeconds\":5}\nfunction renderFrame(ctx,time,width,height){const sky = 1}"}]}`
			title := "星空"
			send := func(owner, method, path string, data []byte) *httptest.ResponseRecorder {
				var body bytes.Buffer
				form := multipart.NewWriter(&body)
				if data != nil {
					source := string(data)
					if source == "video" {
						source = project
					}
					if title != "" {
						require.NoError(t, form.WriteField("title", title))
					}
					for key, value := range map[string]string{"model": "creative", "group": "alpha", "effort": "high", "user_id": "3", "prompt": "private", "review_status": "approved", "project": source} {
						require.NoError(t, form.WriteField(key, value))
					}
					if string(data) != "invalid" {
						video, err := form.CreateFormFile("video", "old.mp4")
						require.NoError(t, err)
						if string(data) == "video" {
							_, err = video.Write(data)
						} else {
							_, err = video.Write(clip)
						}
						require.NoError(t, err)
					}
					require.NoError(t, form.Close())
				}
				req := httptest.NewRequest(method, path, &body)
				req.Header.Set("Test-Owner", owner)
				req.Header.Set("Content-Type", form.FormDataContentType())
				w := httptest.NewRecorder()
				r.ServeHTTP(w, req)
				return w
			}
			assert.False(t, gjson.GetBytes(send("7", "POST", "/", []byte("invalid")).Body.Bytes(), "success").Bool())
			assert.False(t, gjson.GetBytes(send("7", "POST", "/", []byte("video")).Body.Bytes(), "success").Bool())
			created := send("7", "POST", "/", []byte(project))
			require.True(t, gjson.GetBytes(created.Body.Bytes(), "success").Bool(), created.Body.String())
			id := gjson.GetBytes(created.Body.Bytes(), "data.id").String()
			require.NotEmpty(t, id)
			require.NoError(t, conn.Close())
			require.NoError(t, model.InitDB())
			conn, err = model.DB.DB()
			require.NoError(t, err)
			projectPath := "/" + id + "/project"
			info := "/" + id + "/info"
			assert.Equal(t, http.StatusNotFound, send("3", "GET", info, nil).Code)
			assert.Equal(t, model.AnimationPending, gjson.Get(send("7", "GET", info+"?mine=true", nil).Body.String(), "data.review_status").String())
			approve := "/" + id + "/review/approved"
			reject := "/" + id + "/review/rejected"
			require.True(t, model.DB.Migrator().HasIndex(&model.AnimationPublication{}, "ReviewStatus"))
			var saved model.AnimationPublication
			require.NoError(t, model.DB.First(&saved).Error)
			assert.Equal(t, model.AnimationPending, saved.ReviewStatus)
			saved.ID = 0
			assert.Error(t, model.DB.Create(&saved).Error)
			assert.Equal(t, int64(0), gjson.Get(send("3", "GET", "/", nil).Body.String(), "data.total").Int())
			assert.Equal(t, http.StatusForbidden, send("3", "GET", "/?review=true", nil).Code)
			assert.Equal(t, http.StatusForbidden, send("7", "POST", approve, nil).Code)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+id, nil).Code)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", projectPath, nil).Code)
			assert.Equal(t, http.StatusForbidden, send("3", "GET", projectPath+"?review=true", nil).Code)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", projectPath+"?mine=true", nil).Code)
			assert.Equal(t, "Original prompt", gjson.Get(send("7", "GET", projectPath+"?mine=true", nil).Body.String(), "data.prompt").String())
			assert.Equal(t, id, gjson.Get(send("99", "GET", "/?review=true", nil).Body.String(), "data.items.0.id").String())
			assert.Contains(t, gjson.Get(send("99", "GET", projectPath+"?review=true", nil).Body.String(), "data.files.0.code").String(), "const sky = 1")
			require.True(t, gjson.Get(send("99", "POST", approve, nil).Body.String(), "success").Bool())
			assert.False(t, gjson.Get(send("99", "POST", reject, nil).Body.String(), "success").Bool())
			assert.Equal(t, "Original prompt", gjson.Get(send("3", "GET", projectPath, nil).Body.String(), "data.prompt").String())
			list := send("3", "GET", "/", nil).Body.String()
			assert.Equal(t, model.AnimationApproved, gjson.Get(send("3", "GET", info, nil).Body.String(), "data.review_status").String())
			assert.NotContains(t, list, "Original prompt")
			assert.NotContains(t, list, "const sky")
			assert.Equal(t, "星空", gjson.Get(list, "data.items.0.title").String())
			assert.Equal(t, "alpha", gjson.Get(list, "data.items.0.group").String())
			assert.Equal(t, "creative", gjson.Get(list, "data.items.0.model").String())
			assert.Equal(t, "high", gjson.Get(list, "data.items.0.effort").String())
			assert.False(t, gjson.Get(list, "data.items.0.mine").Bool())
			assert.False(t, gjson.Get(list, "data.items.0.local_render").Bool())
			assert.False(t, gjson.Get(send("3", "GET", info, nil).Body.String(), "data.local_render").Bool())
			display := send("3", "GET", "/"+id+"/video", nil)
			require.Equal(t, http.StatusOK, display.Code)
			assert.Equal(t, "video/webm", display.Header().Get("Content-Type"))
			assert.Equal(t, clip, display.Body.Bytes())
			assert.Equal(t, "nosniff", display.Header().Get("X-Content-Type-Options"))
			hover := send("3", "GET", "/"+id+"/video?preview=true", nil)
			require.Equal(t, http.StatusOK, hover.Code)
			assert.NotContains(t, hover.Body.String(), "mp4a")
			assert.Less(t, hover.Body.Len(), display.Body.Len())
			assert.NotContains(t, list, "private")
			assert.NotContains(t, list, "user_id")
			assert.NotContains(t, list, "filename")
			own := send("7", "GET", "/?mine=true", nil).Body.String()
			assert.True(t, gjson.Get(own, "data.items.0.mine").Bool())
			assert.Equal(t, id, gjson.Get(own, "data.items.0.id").String())
			other := send("3", "GET", "/?mine=true", nil).Body.String()
			require.True(t, gjson.Get(other, "success").Bool())
			assert.Empty(t, gjson.Get(other, "data.items").Array())
			assert.False(t, gjson.Get(send("3", "DELETE", "/"+id, nil).Body.String(), "success").Bool())
			assert.Equal(t, http.StatusNotFound, send("99", "GET", "/"+id+"?review=true", nil).Code)
			assert.True(t, gjson.Get(send("7", "DELETE", "/"+id, nil).Body.String(), "success").Bool())
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+id, nil).Code)
			assert.Empty(t, gjson.Get(send("3", "GET", "/", nil).Body.String(), "data.items").Array())
			files, err := os.ReadDir(directory)
			require.NoError(t, err)
			require.Len(t, files, 3)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+id+"?preview=true", nil).Code)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", projectPath, nil).Code)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+id+"?mine=true", nil).Code)
			assert.Equal(t, http.StatusNotFound, send("7", "GET", "/"+id, nil).Code)
			assert.Equal(t, http.StatusOK, send("7", "GET", "/"+id+"?mine=true", nil).Code)
			hidden := send("7", "GET", "/?mine=true", nil).Body.String()
			assert.Equal(t, id, gjson.Get(hidden, "data.items.0.id").String())
			assert.Positive(t, gjson.Get(hidden, "data.items.0.unpublished_at").Int())
			assert.False(t, gjson.Get(send("3", "POST", "/"+id+"/publish", nil).Body.String(), "success").Bool())
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+id, nil).Code)
			require.True(t, gjson.Get(send("7", "POST", "/"+id+"/publish", nil).Body.String(), "success").Bool())
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+id, nil).Code)
			require.True(t, gjson.Get(send("7", "DELETE", "/"+id, nil).Body.String(), "success").Bool())
			assert.False(t, gjson.Get(send("99", "POST", approve, nil).Body.String(), "success").Bool())
			require.True(t, gjson.Get(send("7", "POST", "/"+id+"/publish", nil).Body.String(), "success").Bool())
			require.True(t, gjson.Get(send("99", "POST", approve, nil).Body.String(), "success").Bool())
			visible := send("3", "GET", "/", nil).Body.String()
			assert.Equal(t, int64(1), gjson.Get(visible, "data.total").Int())
			assert.Equal(t, id, gjson.Get(visible, "data.items.0.id").String())
			assert.Equal(t, http.StatusOK, send("3", "GET", "/"+id, nil).Code)
			title = ""
			second := send("7", "POST", "/", []byte(project))
			otherID := gjson.Get(second.Body.String(), "data.id").String()
			require.NotEmpty(t, otherID)
			otherInfo := send("7", "GET", "/"+otherID+"/info?mine=true", nil).Body.String()
			assert.Equal(t, model.AnimationPending, gjson.Get(otherInfo, "data.review_status").String())
			assert.Equal(t, "", gjson.Get(otherInfo, "data.title").Value())
			require.True(t, gjson.Get(send("99", "POST", "/"+otherID+"/review/rejected", nil).Body.String(), "success").Bool())
			assert.Equal(t, model.AnimationRejected, gjson.Get(send("7", "GET", "/?mine=true", nil).Body.String(), "data.items.0.review_status").String())
			assert.False(t, gjson.Get(send("7", "POST", "/"+otherID+"/publish", nil).Body.String(), "success").Bool())
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+otherID+"/project", nil).Code)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+otherID, nil).Code)
			legacy := model.AnimationPublication{UserID: 8, Filename: "legacy.mp4", ReviewStatus: model.AnimationApproved}
			require.NoError(t, model.DB.Create(&legacy).Error)
			legacyPath := "/" + strconv.Itoa(legacy.ID)
			require.NoError(t, os.WriteFile(filepath.Join(directory, legacy.Filename), []byte("video"), 0600))
			assert.Equal(t, "video", send("3", "GET", legacyPath, nil).Body.String())
			assert.False(t, gjson.Get(send("3", "GET", legacyPath+"/info", nil).Body.String(), "data.local_render").Bool())
			assert.Empty(t, gjson.Get(send("3", "GET", legacyPath+"/project", nil).Body.String(), "data").String())
			require.NoError(t, os.WriteFile(filepath.Join(directory, legacy.Filename+".json"), []byte(project), 0600))
			assert.Equal(t, "Original prompt", gjson.Get(send("3", "GET", legacyPath+"/project", nil).Body.String(), "data.prompt").String())
			adminQuery := "?review=true&status=all"
			assert.Equal(t, http.StatusForbidden, send("3", "GET", "/"+adminQuery, nil).Code)
			assert.Equal(t, http.StatusForbidden, send("3", "GET", "/"+otherID+"/video"+adminQuery, nil).Code)
			assert.Equal(t, http.StatusForbidden, send("3", "GET", "/"+otherID+"/project"+adminQuery, nil).Code)
			assert.Equal(t, http.StatusNotFound, send("3", "DELETE", "/"+id+"/permanent"+adminQuery, nil).Code)
			assert.NotContains(t, visible, "author_id")
			all := send("99", "GET", "/"+adminQuery, nil).Body.String()
			assert.Equal(t, int64(3), gjson.Get(all, "data.total").Int())
			assert.Equal(t, int64(8), gjson.Get(all, "data.items.0.author_id").Int())
			assert.Equal(t, int64(7), gjson.Get(all, "data.items.1.author_id").Int())
			assert.Equal(t, int64(2), gjson.Get(send("99", "GET", "/?review=true&status=approved", nil).Body.String(), "data.total").Int())
			assert.Equal(t, http.StatusBadRequest, send("99", "GET", "/?review=true&status=unknown", nil).Code)
			assert.Equal(t, otherID, gjson.Get(send("99", "GET", "/?review=true&status=rejected", nil).Body.String(), "data.items.0.id").String())
			assert.Equal(t, http.StatusOK, send("99", "GET", "/"+otherID+"/video"+adminQuery, nil).Code)
			require.True(t, gjson.Get(send("99", "DELETE", "/"+id, nil).Body.String(), "success").Bool())
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+id, nil).Code)
			assert.Equal(t, id, gjson.Get(send("99", "GET", "/?review=true&status=hidden", nil).Body.String(), "data.items.0.id").String())
			assert.Equal(t, "Original prompt", gjson.Get(send("99", "GET", projectPath+adminQuery, nil).Body.String(), "data.prompt").String())
			assert.False(t, gjson.Get(send("99", "POST", "/"+id+"/publish", nil).Body.String(), "success").Bool())
			require.True(t, gjson.Get(send("7", "DELETE", "/"+id+"/permanent", nil).Body.String(), "success").Bool())
			assert.Equal(t, http.StatusNotFound, send("7", "GET", info+"?mine=true", nil).Code)
			assert.Equal(t, http.StatusNotFound, send("99", "GET", projectPath+adminQuery, nil).Code)
			assert.Equal(t, http.StatusNotFound, send("7", "DELETE", "/"+id+"/permanent", nil).Code)
			for _, suffix := range []string{"", ".json", ".hover.mp4"} {
				assert.NoFileExists(t, filepath.Join(directory, saved.Filename+suffix))
			}
			require.True(t, gjson.Get(send("99", "DELETE", "/"+otherID+"/permanent", nil).Body.String(), "success").Bool())
			assert.Equal(t, "video", send("3", "GET", legacyPath, nil).Body.String())
			// A failed file move must restore the original and the database record.
			invalidPreview := filepath.Join(directory, legacy.Filename+".hover.mp4")
			require.NoError(t, os.Mkdir(invalidPreview, 0700))
			require.False(t, gjson.Get(send("99", "DELETE", legacyPath+"/permanent", nil).Body.String(), "success").Bool())
			assert.Equal(t, "video", send("3", "GET", legacyPath, nil).Body.String())
			assert.Equal(t, "Original prompt", gjson.Get(send("3", "GET", legacyPath+"/project", nil).Body.String(), "data.prompt").String())
			require.NoError(t, os.Remove(invalidPreview))
			require.True(t, gjson.Get(send("99", "DELETE", legacyPath+"/permanent", nil).Body.String(), "success").Bool())
			pending := model.AnimationPublication{UserID: 8, Filename: "pending.json", ReviewStatus: model.AnimationPending}
			require.NoError(t, model.DB.Create(&pending).Error)
			require.NoError(t, os.WriteFile(filepath.Join(directory, pending.Filename), []byte(project), 0600))
			pendingPath := "/" + strconv.Itoa(pending.ID)
			assert.False(t, gjson.Get(send("99", "DELETE", pendingPath, nil).Body.String(), "success").Bool())
			require.True(t, gjson.Get(send("8", "DELETE", pendingPath+"/permanent", nil).Body.String(), "success").Bool())
			assert.False(t, gjson.Get(send("99", "POST", pendingPath+"/review/approved", nil).Body.String(), "success").Bool())
			files, err = os.ReadDir(directory)
			require.NoError(t, err)
			assert.Empty(t, files)
			assert.Equal(t, int64(0), gjson.Get(send("99", "GET", "/"+adminQuery, nil).Body.String(), "data.total").Int())

			title = strings.Repeat("星", 81)
			assert.False(t, gjson.Get(send("7", "POST", "/", []byte(project)).Body.String(), "success").Bool())
			title = "   "
			untitled := send("7", "POST", "/", []byte(project))
			untitledID := gjson.Get(untitled.Body.String(), "data.id").String()
			require.NotEmpty(t, untitledID)
			require.True(t, gjson.Get(send("99", "POST", "/"+untitledID+"/review/approved", nil).Body.String(), "success").Bool())
			list = send("3", "GET", "/", nil).Body.String()
			assert.Equal(t, untitledID, gjson.Get(list, "data.items.0.id").String())
			assert.Equal(t, "", gjson.Get(list, "data.items.0.title").Value())
			assert.NotContains(t, list, "Original prompt")
		})
	}
}

func TestAnimationProjectValidation(t *testing.T) {
	prompt := strings.Repeat("镜头缓慢推进，保留环境音。", 100) + "最后淡出。"
	data, valid := parseAnimationProject(`{"prompt":"` + prompt + `","files":[{"path":"animation.js","code":"// video-spec: {}"}]}`)
	require.True(t, valid)
	assert.Equal(t, prompt, gjson.GetBytes(data, "prompt").String())

	for _, raw := range []string{
		`{"prompt":"   ","files":[{"path":"animation.js","code":"// video-spec: {}"}]}`,
		`{"prompt":"a","files":[]}`,
		`{"prompt":"a","files":[{"path":"other.js","code":"foo"}]}`,
		`{"prompt":"a","files":[{"path":"main.js","code":"one"},{"path":"main.js","code":"two"}]}`,
		`{"prompt":"a","files":[{"path":"scenes/25.js","code":"extra"}]}`,
	} {
		_, ok := parseAnimationProject(raw)
		assert.False(t, ok)
	}
	_, ok := parseAnimationProject("")
	assert.False(t, ok)
	_, ok = parseAnimationProject(`{"prompt":"a","files":[{"path":"main.js","code":"main"},{"path":"shared.js","code":"shared"},{"path":"project.json","code":"{\"scenes\":[{\"start\":0}],\"audio\":false}"},{"path":"scenes/01.js","code":"scene"}]}`)
	assert.True(t, ok)
}
