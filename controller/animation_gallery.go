package controller

import (
	"errors"
	"fmt"
	"io"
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
	"gorm.io/gorm"
)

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
	var project animationProject
	if len(raw) > maxAnimationProjectBytes || !utf8.ValidString(raw) || common.UnmarshalJsonStr(raw, &project) != nil ||
		strings.TrimSpace(project.Prompt) == "" || len(project.Files) == 0 || len(project.Files) > 28 {
		return nil, false
	}
	seen := make(map[string]bool, len(project.Files))
	var manifest string
	for _, file := range project.Files {
		if !animationSourcePath.MatchString(file.Path) || seen[file.Path] || utf8.RuneCountInString(file.Title) > 80 || strings.TrimSpace(file.Code) == "" || utf8.RuneCountInString(file.Code) > 50000 {
			return nil, false
		}
		seen[file.Path] = true
		if file.Path == "project.json" {
			manifest = file.Code
		}
	}
	if seen["animation.js"] {
		if len(seen) != 1 || !strings.HasPrefix(project.Files[0].Code, "// video-spec:") {
			return nil, false
		}
	} else {
		var spec struct {
			Scenes []struct {
				Start float64 `json:"start"`
			} `json:"scenes"`
			Audio bool `json:"audio"`
		}
		if !seen["main.js"] || !seen["shared.js"] || common.UnmarshalJsonStr(manifest, &spec) != nil ||
			len(spec.Scenes) == 0 || len(spec.Scenes) > 24 || spec.Audio != seen["audio.js"] {
			return nil, false
		}
		expected := 3 + len(spec.Scenes)
		if spec.Audio {
			expected++
		}
		if len(seen) != expected {
			return nil, false
		}
		for i := range spec.Scenes {
			if !seen[fmt.Sprintf("scenes/%02d.js", i+1)] {
				return nil, false
			}
		}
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
	if scope.Review {
		scope.Status = c.Query("status")
		if !slices.Contains([]string{"", "all", "hidden", model.AnimationPending, model.AnimationApproved, model.AnimationRejected}, scope.Status) {
			c.Status(http.StatusBadRequest)
			return scope, false
		}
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

func PublishAnimation(c *gin.Context) {
	select {
	case animationUploads <- struct{}{}:
		defer func() { <-animationUploads }()
	default:
		c.Status(http.StatusTooManyRequests)
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxAnimationVideoBytes+maxAnimationProjectBytes+(1<<20))
	if err := c.Request.ParseMultipartForm(1 << 20); err != nil {
		common.ApiErrorT(c, "Invalid animation upload.")
		return
	}
	form := c.Request.MultipartForm
	defer form.RemoveAll()
	project, ok := parseAnimationProject(c.PostForm("project"))
	if !ok || len(form.File) != 1 || len(form.File["video"]) != 1 ||
		form.File["video"][0].Size == 0 || form.File["video"][0].Size > maxAnimationVideoBytes {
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
	if work.UserID <= 0 || work.ModelName == "" || work.GroupName == "" ||
		!utf8.ValidString(work.Title) || !utf8.ValidString(work.ModelName) || !utf8.ValidString(work.GroupName) ||
		utf8.RuneCountInString(work.Title) > 80 || utf8.RuneCountInString(work.ModelName) > 255 || utf8.RuneCountInString(work.GroupName) > 255 ||
		!slices.Contains([]string{"default", "none", "minimal", "low", "medium", "high", "xhigh", "max"}, work.Effort) {
		common.ApiErrorT(c, "Invalid animation upload.")
		return
	}
	dir, err := filepath.Abs(animationDirectory())
	if err != nil || os.MkdirAll(dir, 0700) != nil {
		common.ApiErrorT(c, "Could not publish the animation.")
		return
	}
	staging, err := os.MkdirTemp(dir, ".upload-")
	if err != nil {
		common.ApiErrorT(c, "Could not publish the animation.")
		return
	}
	defer os.RemoveAll(staging)
	extension, poster, err := prepareAnimationMedia(c.Request.Context(), staging, form.File["video"][0])
	if err != nil {
		common.SysError(common.LogText("failed to prepare gallery animation: %v", err))
		if errors.Is(err, errAnimationMediaUnavailable) {
			common.ApiErrorT(c, "Gallery video processing is unavailable. Keep this tab open and try again later.")
			return
		}
		common.ApiErrorT(c, "Invalid animation upload.")
		return
	}
	work.Cover = poster
	work.Filename = common.GetUUID() + extension
	path := filepath.Join(dir, work.Filename)
	if err = os.Rename(filepath.Join(staging, "input"), path); err == nil {
		err = os.Rename(filepath.Join(staging, "hover.mp4"), path+".hover.mp4")
	}
	if err == nil {
		err = os.WriteFile(path+".json", project, 0600)
	}
	if err != nil || model.DB.Create(&work).Error != nil {
		_ = os.Remove(path)
		_ = os.Remove(path + ".json")
		_ = os.Remove(path + ".hover.mp4")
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
	work.SetViewer(scope)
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
	filename := work.Filename
	if !work.LocalRender {
		filename += ".json"
	}
	file, err := os.OpenInRoot(animationDirectory(), filename)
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
	if work.LocalRender {
		c.Status(http.StatusNotFound)
		return
	}
	filename := work.Filename
	if c.Query("preview") == "true" {
		filename += ".hover.mp4"
	}
	file, err := os.OpenInRoot(animationDirectory(), filename)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	defer file.Close()
	contentType := "video/mp4"
	if strings.HasSuffix(filename, ".webm") {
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
		visible := owner.Publications().Where("review_status <> ?", model.AnimationRejected)
		if c.GetInt("role") >= common.RoleAdminUser {
			visible = model.DB.Model(&model.AnimationPublication{}).Where("review_status = ? OR (user_id = ? AND review_status = ?)", model.AnimationApproved, owner.UserID, model.AnimationPending)
		}
		result := visible.Where("id = ? AND unpublished_at IS NULL", id).Update("unpublished_at", time.Now().Unix())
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

// DeleteAnimation permanently removes one publication. DELETE /:id remains
// reversible for older clients that use it to unpublish or withdraw a work.
func DeleteAnimation(c *gin.Context) {
	userID := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if userID <= 0 || err != nil || id <= 0 {
		c.Status(http.StatusNotFound)
		return
	}
	var work model.AnimationPublication
	q := model.DB.Where("id = ?", id)
	if c.GetInt("role") < common.RoleAdminUser {
		q = q.Where("user_id = ?", userID)
	}
	if err = q.First(&work).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		c.Status(http.StatusNotFound)
		return
	}
	if err != nil || work.Filename == "." || !filepath.IsLocal(work.Filename) || filepath.Base(work.Filename) != work.Filename {
		common.ApiErrorT(c, "Could not delete the animation.")
		return
	}
	files := []string{work.Filename}
	if !strings.HasSuffix(work.Filename, ".json") {
		files = append(files, work.Filename+".json", work.Filename+".hover.mp4")
	}
	root, err := os.OpenRoot(animationDirectory())
	if err != nil && !os.IsNotExist(err) {
		common.ApiErrorT(c, "Could not delete the animation.")
		return
	}
	if root != nil {
		defer root.Close()
	}
	// Stage only the known files. If a move or the database commit fails,
	// put them back so a failed delete leaves the work accessible.
	prefix := ".deleting-" + common.GetUUID() + "-"
	var moved []string
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		result := tx.Where("user_id = ? AND filename = ?", work.UserID, work.Filename).Delete(&work)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return gorm.ErrRecordNotFound
		}
		if root == nil {
			return nil
		}
		for _, name := range files {
			info, err := root.Lstat(name)
			if os.IsNotExist(err) {
				continue
			}
			if err != nil || !info.Mode().IsRegular() {
				return errors.New("invalid animation file")
			}
			if err := root.Rename(name, prefix+name); err != nil {
				return err
			}
			moved = append(moved, name)
		}
		return nil
	})
	for _, name := range moved {
		if err != nil {
			if restoreErr := root.Rename(prefix+name, name); restoreErr != nil {
				common.SysError(common.LogText("failed to restore animation file: %v", restoreErr))
			}
		} else if removeErr := root.Remove(prefix + name); removeErr != nil {
			common.SysError(common.LogText("failed to remove animation file: %v", removeErr))
		}
	}
	if err != nil {
		common.ApiErrorT(c, "Could not delete the animation.")
		return
	}
	common.ApiSuccess(c, nil)
}
