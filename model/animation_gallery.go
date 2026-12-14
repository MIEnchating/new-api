package model

import (
	"strings"

	"gorm.io/gorm"
)

const (
	AnimationPending  = "pending"
	AnimationApproved = "approved"
	AnimationRejected = "rejected"
)

// AnimationPublication is list metadata. Project source files are stored
// outside the web root and served only through the same visibility query.
type AnimationPublication struct {
	ID            int    `json:"id" gorm:"primaryKey"`
	UserID        int    `json:"-" gorm:"index;not null"`
	Title         string `json:"title" gorm:"size:80;not null"`
	ModelName     string `json:"model" gorm:"size:255;not null"`
	GroupName     string `json:"group" gorm:"size:255;not null"`
	Effort        string `json:"effort" gorm:"size:16;not null"`
	Cover         string `json:"cover" gorm:"type:text;not null"`
	Filename      string `json:"-" gorm:"size:48;not null;uniqueIndex"`
	CreatedAt     int64  `json:"created_at"`
	UnpublishedAt *int64 `json:"unpublished_at"`
	ReviewStatus  string `json:"review_status" gorm:"size:16;not null;default:pending;index"`
	Mine          bool   `json:"mine" gorm:"-"`
	LocalRender   bool   `json:"local_render" gorm:"-"`
	AuthorID      int    `json:"author_id,omitempty" gorm:"-"`
}

// Only projects submitted for local playback may be executed. Legacy video
// sidecars were shared for source viewing only.
func (work *AnimationPublication) SetViewer(scope AnimationCollection) {
	work.Mine = work.UserID == scope.UserID
	if scope.Review {
		work.AuthorID = work.UserID
	}
	work.LocalRender = strings.HasSuffix(work.Filename, ".json")
}

type AnimationCollection struct {
	UserID int
	Mine   bool
	Review bool
	Status string
}

func (a AnimationCollection) Publications() *gorm.DB {
	q := DB.Model(&AnimationPublication{})
	if a.Mine {
		return q.Where("user_id = ?", a.UserID)
	}
	status := AnimationApproved
	if a.Review {
		switch a.Status {
		case "all":
			return q
		case "hidden":
			return q.Where("unpublished_at IS NOT NULL")
		case AnimationApproved, AnimationRejected:
			status = a.Status
		default:
			status = AnimationPending
		}
	}
	return q.Where("unpublished_at IS NULL AND review_status = ?", status)
}

func (a AnimationCollection) List(offset, limit int) ([]AnimationPublication, int64, error) {
	q := a.Publications()
	var count int64
	if err := q.Count(&count).Error; err != nil {
		return nil, 0, err
	}
	var rows []AnimationPublication
	err := q.Order("id DESC").Offset(offset).Limit(limit).Find(&rows).Error
	for i := range rows {
		rows[i].SetViewer(a)
	}
	return rows, count, err
}
