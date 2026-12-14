package controller

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"image/jpeg"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

const maxAnimationVideoBytes = 250 << 20

func animationDirectory() string {
	if dir := os.Getenv("ANIMATION_GALLERY_DIR"); dir != "" {
		return dir
	}
	return filepath.Join("data", "animations")
}

const maxAnimationProjectBytes = 6 << 20

type animationSource struct {
	Path  string `json:"path"`
	Title string `json:"title,omitempty"`
	Code  string `json:"code"`
}

type animationProject struct {
	Prompt string            `json:"prompt"`
	Files  []animationSource `json:"files"`
}

var animationSourcePath = regexp.MustCompile(`^(animation\.js|main\.js|project\.json|shared\.js|audio\.js|scenes/(0[1-9]|1[0-9]|2[0-4])\.js)$`)

func parseAnimationProject(raw string) ([]byte, bool) {
	// Earlier clients offered video-only publication. Never infer consent
	// from unrelated form fields, or expose historical private prompts.
	if raw == "" {
		return nil, true
	}
	var project animationProject
	if len(raw) > maxAnimationProjectBytes || !utf8.ValidString(raw) || common.UnmarshalJsonStr(raw, &project) != nil ||
		strings.TrimSpace(project.Prompt) == "" || utf8.RuneCountInString(project.Prompt) > 1000 || len(project.Files) == 0 || len(project.Files) > 28 {
		return nil, false
	}
	seen := make(map[string]bool, len(project.Files))
	for _, file := range project.Files {
		if !animationSourcePath.MatchString(file.Path) || seen[file.Path] || utf8.RuneCountInString(file.Title) > 80 || strings.TrimSpace(file.Code) == "" || utf8.RuneCountInString(file.Code) > 50000 {
			return nil, false
		}
		seen[file.Path] = true
	}
	data, err := common.Marshal(project)
	return data, err == nil && len(data) <= maxAnimationProjectBytes
}

func animationCollection(c *gin.Context) (model.AnimationCollection, bool) {
	scope := model.AnimationCollection{UserID: c.GetInt("id"), Mine: c.Query("mine") == "true", Review: c.Query("review") == "true"}
	if scope.UserID <= 0 || (scope.Review && (scope.Mine || c.GetInt("role") < common.RoleAdminUser)) {
		c.Status(http.StatusForbidden)
		return scope, false
	}
	return scope, true
}

func ListAnimations(c *gin.Context) {
	scope, ok := animationCollection(c)
	if !ok {
		return
	}
	page := common.GetPageQuery(c)
	page.PageSize = min(page.PageSize, 24)
	items, total, err := scope.List(page.GetStartIdx(), page.PageSize)
	if err != nil {
		common.ApiErrorT(c, "Could not load the animation gallery.")
		return
	}
	page.SetTotal(int(total))
	page.SetItems(items)
	common.ApiSuccess(c, page)
}

// Re-encode the thumbnail so only image data reaches the gallery.
// The base64 data URL must fit in a TEXT column on all supported databases.
func animationCover(header *multipart.FileHeader) string {
	if header.Size > 64<<10 {
		return ""
	}
	cover, err := header.Open()
	if err != nil {
		return ""
	}
	defer cover.Close()
	cfg, err := jpeg.DecodeConfig(cover)
	if err != nil || cfg.Width > 480 || cfg.Height > 480 {
		return ""
	}
	if _, err = cover.Seek(0, io.SeekStart); err != nil {
		return ""
	}
	img, err := jpeg.Decode(cover)
	if err != nil {
		return ""
	}
	var buf bytes.Buffer
	if jpeg.Encode(&buf, img, &jpeg.Options{Quality: 75}) != nil || buf.Len() > 48_000 {
		return ""
	}
	return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
}

func PublishAnimation(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxAnimationVideoBytes+maxAnimationProjectBytes+(256<<10))
	if err := c.Request.ParseMultipartForm(1 << 20); err != nil {
		common.ApiErrorT(c, "Invalid animation upload.")
		return
	}
	form := c.Request.MultipartForm
	defer form.RemoveAll()
	project, ok := parseAnimationProject(c.PostForm("project"))
	if !ok {
		common.ApiErrorT(c, "Invalid animation upload.")
		return
	}
	work := model.AnimationPublication{
		ReviewStatus: model.AnimationPending,
		UserID:       c.GetInt("id"),
		Title:        strings.TrimSpace(c.PostForm("title")),
		ModelName:    strings.TrimSpace(c.PostForm("model")),
		GroupName:    strings.TrimSpace(c.PostForm("group")),
		Effort:       c.PostForm("effort"),
	}
	if work.UserID <= 0 || work.Title == "" || work.ModelName == "" || work.GroupName == "" ||
		!utf8.ValidString(work.Title) || !utf8.ValidString(work.ModelName) || !utf8.ValidString(work.GroupName) ||
		utf8.RuneCountInString(work.Title) > 80 || utf8.RuneCountInString(work.ModelName) > 255 || utf8.RuneCountInString(work.GroupName) > 255 ||
		!slices.Contains([]string{"default", "none", "minimal", "low", "medium", "high", "xhigh", "max"}, work.Effort) ||
		len(form.File["video"]) != 1 || len(form.File["cover"]) != 1 || form.File["video"][0].Size > maxAnimationVideoBytes {
		common.ApiErrorT(c, "Invalid animation upload.")
		return
	}
	work.Cover = animationCover(form.File["cover"][0])
	if work.Cover == "" {
		common.ApiErrorT(c, "Invalid animation upload.")
		return
	}

	video, err := form.File["video"][0].Open()
	if err != nil {
		common.ApiErrorT(c, "Invalid animation upload.")
		return
	}
	defer video.Close()
	reader := bufio.NewReader(video)
	header, _ := reader.Peek(512)
	switch {
	case http.DetectContentType(header) == "video/mp4":
		work.Filename = common.GetUUID() + ".mp4"
	case bytes.HasPrefix(header, []byte{0x1a, 0x45, 0xdf, 0xa3}) && bytes.Contains(header, []byte("webm")):
		work.Filename = common.GetUUID() + ".webm"
	default:
		common.ApiErrorT(c, "Invalid animation upload.")
		return
	}
	dir := animationDirectory()
	if os.MkdirAll(dir, 0700) != nil {
		common.ApiErrorT(c, "Could not publish the animation.")
		return
	}
	path := filepath.Join(dir, work.Filename)
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		common.ApiErrorT(c, "Could not publish the animation.")
		return
	}
	_, writeErr := io.Copy(file, reader)
	closeErr := file.Close()
	if writeErr == nil && closeErr == nil && project != nil {
		writeErr = os.WriteFile(path+".json", project, 0600)
	}
	if writeErr != nil || closeErr != nil || model.DB.Create(&work).Error != nil {
		if project != nil {
			_ = os.Remove(path + ".json")
		}
		_ = os.Remove(path)
		common.ApiErrorT(c, "Could not publish the animation.")
		return
	}
	common.ApiSuccess(c, gin.H{"id": work.ID, "review_status": work.ReviewStatus})
}

func findAnimation(c *gin.Context, columns ...string) (*model.AnimationPublication, bool) {
	scope, ok := animationCollection(c)
	if !ok {
		return nil, false
	}
	q := scope.Publications()
	if len(columns) > 0 {
		q = q.Select(columns)
	}
	id, err := strconv.Atoi(c.Param("id"))
	var work model.AnimationPublication
	if err != nil || id <= 0 || q.First(&work, id).Error != nil {
		c.Status(http.StatusNotFound)
		return nil, false
	}
	work.Mine = work.UserID == scope.UserID
	return &work, true
}

func GetAnimation(c *gin.Context) {
	if work, ok := findAnimation(c); ok {
		common.ApiSuccess(c, work)
	}
}

func GetAnimationProject(c *gin.Context) {
	work, ok := findAnimation(c, "filename")
	if !ok {
		return
	}
	file, err := os.OpenInRoot(animationDirectory(), work.Filename+".json")
	if os.IsNotExist(err) {
		common.ApiSuccess(c, nil)
		return
	}
	if err != nil {
		common.ApiErrorT(c, "Could not load the animation gallery.")
		return
	}
	defer file.Close()
	var project animationProject
	if common.DecodeJson(io.LimitReader(file, maxAnimationProjectBytes), &project) != nil {
		common.ApiErrorT(c, "Could not load the animation gallery.")
		return
	}
	common.ApiSuccess(c, project)
}

func PlayAnimation(c *gin.Context) {
	work, ok := findAnimation(c, "filename")
	if !ok {
		return
	}
	file, err := os.OpenInRoot(animationDirectory(), work.Filename)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	defer file.Close()
	contentType := "video/mp4"
	if strings.HasSuffix(work.Filename, ".webm") {
		contentType = "video/webm"
	}
	c.Header("Content-Type", contentType)
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Security-Policy", "default-src 'none'; sandbox")
	http.ServeContent(c.Writer, c.Request, "", time.Time{}, file)
}

func ReviewAnimation(c *gin.Context) {
	if c.GetInt("role") < common.RoleAdminUser {
		c.Status(http.StatusForbidden)
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	decision := c.Param("decision")
	if err == nil && id > 0 && (decision == model.AnimationApproved || decision == model.AnimationRejected) {
		pending := model.AnimationCollection{Review: true}
		result := pending.Publications().Where("id = ?", id).Update("review_status", decision)
		if result.Error == nil && result.RowsAffected == 1 {
			common.ApiSuccess(c, nil)
			return
		}
	}
	common.ApiErrorT(c, "Could not review the animation.")
}

func UnpublishAnimation(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	owner := model.AnimationCollection{UserID: c.GetInt("id"), Mine: true}
	if err == nil && id > 0 && owner.UserID > 0 {
		result := owner.Publications().Where("id = ? AND unpublished_at IS NULL AND review_status <> ?", id, model.AnimationRejected).Update("unpublished_at", time.Now().Unix())
		if result.Error == nil && result.RowsAffected == 1 {
			common.ApiSuccess(c, nil)
			return
		}
	}
	common.ApiErrorT(c, "Could not unpublish the animation.")
}

func RepublishAnimation(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	owner := model.AnimationCollection{UserID: c.GetInt("id"), Mine: true}
	if err == nil && id > 0 && owner.UserID > 0 {
		result := owner.Publications().Where("id = ? AND unpublished_at IS NOT NULL", id).Updates(map[string]any{"unpublished_at": nil, "review_status": model.AnimationPending})
		if result.Error == nil && result.RowsAffected == 1 {
			common.ApiSuccess(c, nil)
			return
		}
	}
	common.ApiErrorT(c, "Could not publish the animation.")
}
