package controller

import (
	"bytes"
	"image"
	"image/jpeg"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/internal/testdb"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestAnimationGalleryDatabaseMatrix(t *testing.T) {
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
			r.GET("/:id/project", GetAnimationProject)
			r.GET("/:id/info", GetAnimation)
			r.POST("/:id/review/:decision", ReviewAnimation)
			r.DELETE("/:id", UnpublishAnimation)
			r.POST("/:id/publish", RepublishAnimation)
			send := func(owner, method, path string, media []byte) *httptest.ResponseRecorder {
				var body bytes.Buffer
				form := multipart.NewWriter(&body)
				if media != nil {
					for key, value := range map[string]string{"title": "星空", "model": "creative", "group": "alpha", "effort": "high", "user_id": "3", "prompt": "private", "review_status": "approved", "project": `{"prompt":"Original prompt","files":[{"path":"scenes/01.js","code":"const sky = 1"}]}`} {
						require.NoError(t, form.WriteField(key, value))
					}
					poster, err := form.CreateFormFile("cover", "cover.jpg")
					require.NoError(t, err)
					require.NoError(t, jpeg.Encode(poster, image.NewRGBA(image.Rect(0, 0, 16, 16)), nil))
					video, err := form.CreateFormFile("video", "test.mp4")
					require.NoError(t, err)
					_, err = video.Write(media)
					require.NoError(t, err)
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
			media := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isommp42\x00\x00\x00\x08mdat")
			created := send("7", "POST", "/", media)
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
			assert.Equal(t, media, send("99", "GET", "/"+id+"?review=true", nil).Body.Bytes())
			assert.Equal(t, "const sky = 1", gjson.Get(send("99", "GET", projectPath+"?review=true", nil).Body.String(), "data.files.0.code").String())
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
			playback := send("3", "GET", "/"+id, nil)
			assert.Equal(t, "video/mp4", playback.Header().Get("Content-Type"))
			assert.Equal(t, media, playback.Body.Bytes())
			assert.True(t, gjson.Get(send("7", "DELETE", "/"+id, nil).Body.String(), "success").Bool())
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+id, nil).Code)
			assert.Empty(t, gjson.Get(send("3", "GET", "/", nil).Body.String(), "data.items").Array())
			files, err := os.ReadDir(directory)
			require.NoError(t, err)
			require.Len(t, files, 2)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", projectPath, nil).Code)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+id+"?mine=true", nil).Code)
			assert.Equal(t, http.StatusNotFound, send("7", "GET", "/"+id, nil).Code)
			assert.Equal(t, media, send("7", "GET", "/"+id+"?mine=true", nil).Body.Bytes())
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
			assert.Equal(t, media, send("3", "GET", "/"+id, nil).Body.Bytes())
			second := send("7", "POST", "/", media)
			otherID := gjson.Get(second.Body.String(), "data.id").String()
			require.NotEmpty(t, otherID)
			require.True(t, gjson.Get(send("99", "POST", "/"+otherID+"/review/rejected", nil).Body.String(), "success").Bool())
			assert.Equal(t, model.AnimationRejected, gjson.Get(send("7", "GET", "/?mine=true", nil).Body.String(), "data.items.0.review_status").String())
			assert.False(t, gjson.Get(send("7", "POST", "/"+otherID+"/publish", nil).Body.String(), "success").Bool())
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+otherID+"/project", nil).Code)
			assert.Equal(t, http.StatusNotFound, send("3", "GET", "/"+otherID, nil).Code)
		})
	}
}

func TestAnimationProjectValidation(t *testing.T) {
	for _, raw := range []string{
		`{"prompt":"a","files":[]}`,
		`{"prompt":"a","files":[{"path":"other.js","code":"foo"}]}`,
		`{"prompt":"a","files":[{"path":"main.js","code":"one"},{"path":"main.js","code":"two"}]}`,
		`{"prompt":"a","files":[{"path":"scenes/25.js","code":"extra"}]}`,
	} {
		_, ok := parseAnimationProject(raw)
		assert.False(t, ok)
	}
	data, ok := parseAnimationProject("")
	require.True(t, ok)
	assert.Nil(t, data)
}
