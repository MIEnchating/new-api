package model

import (
	"errors"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	TeamOwner      = "owner"
	TeamSubaccount = "subaccount"
)

type Team struct {
	ID   int    `json:"id" gorm:"primaryKey"`
	Name string `json:"name" gorm:"size:64;not null"`
}

type TeamMember struct {
	TeamID                   int    `json:"team_id" gorm:"primaryKey;autoIncrement:false"`
	UserID                   int    `json:"user_id" gorm:"primaryKey;autoIncrement:false;index"`
	Role                     string `json:"role" gorm:"size:16;not null"`
	Disabled                 bool   `json:"disabled" gorm:"not null;default:false"`
	InitialPasswordExpiresAt int64  `json:"initial_password_expires_at" gorm:"not null;default:0"`
}

type TeamDetails struct {
	Team
	Quota       int                  `json:"quota"`
	Subaccounts []TeamSubaccountInfo `json:"subaccounts"`
}

type TeamSubaccountInfo struct {
	TeamMember
	Username  string `json:"username"`
	UsedQuota int    `json:"used_quota"`
	Status    int    `json:"status"`
}

var (
	ErrTeamAccess  = common.NewMessage("Access denied")
	ErrTeamName    = common.NewMessage("Team names must contain 1 to 64 characters.")
	subaccountName = regexp.MustCompile(`^[\pL\pN_.-]{1,20}$`)
)

func validTeamName(name string) bool {
	return name != "" && utf8.RuneCountInString(name) <= 64 && strings.IndexFunc(name, unicode.IsControl) == -1
}

func ListMyTeams(userID int) ([]Team, error) {
	teams := []Team{}
	err := DB.Model(&Team{}).Joins("JOIN team_members ON team_members.team_id = teams.id").
		Where("team_members.user_id = ? AND team_members.role = ?", userID, TeamOwner).Order("teams.id DESC").Find(&teams).Error
	return teams, err
}

// All team changes serialize on the team row. A former invited member never
// acquires access to the wallet, even when upgrading an existing team.
func ownedTeam(tx *gorm.DB, teamID, userID int) (Team, error) {
	var team Team
	if err := lockForUpdate(tx).First(&team, teamID).Error; err != nil {
		return team, err
	}
	err := tx.Where("team_id = ? AND user_id = ? AND role = ?", teamID, userID, TeamOwner).Take(&TeamMember{}).Error
	return team, err
}

func GetTeamDetails(teamID, userID int) (TeamDetails, error) {
	var details TeamDetails
	err := DB.Transaction(func(tx *gorm.DB) error {
		team, err := ownedTeam(tx, teamID, userID)
		if err != nil {
			return err
		}
		details.Team = team
		return tx.Model(&User{}).Select("team_members.*, users.username, users.used_quota, users.status").
			Joins("JOIN team_members ON team_members.user_id = users.id AND team_members.team_id = users.team_id").
			Where("team_members.team_id = ? AND team_members.role = ?", team.ID, TeamSubaccount).Order("users.id").Scan(&details.Subaccounts).Error
	})
	if err == nil {
		details.Quota, err = GetUserQuota(userID, false)
	}
	return details, err
}

func CreateTeam(userID int, name string) (Team, error) {
	team := Team{Name: strings.TrimSpace(name)}
	if !validTeamName(team.Name) {
		return Team{}, ErrTeamName
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Select("id").Where("id = ? AND status = ? AND team_id = 0", userID, common.UserStatusEnabled).Take(&User{}).Error; err != nil {
			return err
		}
		if err := tx.Create(&team).Error; err != nil {
			return err
		}
		return tx.Create(&TeamMember{TeamID: team.ID, UserID: userID, Role: TeamOwner}).Error
	})
	return team, err
}

func RenameTeam(teamID, userID int, name string) error {
	name = strings.TrimSpace(name)
	if !validTeamName(name) {
		return ErrTeamName
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		team, err := ownedTeam(tx, teamID, userID)
		if err != nil {
			return err
		}
		return tx.Model(&team).Update("name", name).Error
	})
}

type TeamAction struct {
	TeamID   int    `json:"team_id"`
	Action   string `json:"action"`
	Username string `json:"username,omitempty"`
	UserID   int    `json:"user_id,omitempty"`
}

func (a TeamAction) Valid() bool {
	if a.TeamID <= 0 {
		return false
	}
	switch a.Action {
	case "create":
		return a.UserID == 0 && subaccountName.MatchString(a.Username)
	case "enable", "disable", "reissue":
		return a.UserID > 0 && a.Username == ""
	case "disband":
		return a.UserID == 0 && a.Username == ""
	}
	return false
}

type IssuedSubaccount struct {
	UserID   int    `json:"user_id"`
	Username string `json:"username"`
	Password string `json:"password,omitempty"`
}

func ApplyTeamAction(identity AuthSessionIdentity, action TeamAction) (IssuedSubaccount, error) {
	if !action.Valid() {
		return IssuedSubaccount{}, ErrTeamAccess
	}
	var result IssuedSubaccount
	var hash string
	if action.Action == "create" || action.Action == "reissue" {
		if !common.PasswordLoginEnabled {
			return result, common.NewMessage("Password login has been disabled by administrator")
		}
		password, err := common.GenerateRandomCharsKey(24)
		if err != nil {
			return result, err
		}
		hash, err = common.HashAccountPassword(password)
		if err != nil {
			return result, err
		}
		result.Password = password
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := ValidateAuthSessionWithTx(tx, identity); err != nil {
			return err
		}
		team, err := ownedTeam(tx, action.TeamID, identity.UserID)
		if err != nil {
			return err
		}
		expires := common.GetTimestamp() + 86400
		switch action.Action {
		case "disband":
			return deleteTeam(tx, team.ID)
		case "create":
			var existing int64
			if err := tx.Unscoped().Model(&User{}).Where("username = ?", action.Username).Count(&existing).Error; err != nil {
				return err
			}
			if existing > 0 {
				return common.NewMessage("Username already exists or has been deleted")
			}
			// Never use registration bonuses or copy the owner's administrative role.
			code, err := common.GenerateRandomCharsKey(16)
			if err != nil {
				return err
			}
			child := User{TeamID: team.ID, Username: action.Username, DisplayName: action.Username, Password: hash, Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: code, Group: "default"}
			if err := tx.Create(&child).Error; err != nil {
				return err
			}
			result.UserID, result.Username = child.Id, child.Username
			return tx.Create(&TeamMember{TeamID: team.ID, UserID: child.Id, Role: TeamSubaccount, InitialPasswordExpiresAt: expires}).Error
		}
		var child User
		if err := lockForUpdate(tx).Where("id = ? AND team_id = ?", action.UserID, team.ID).First(&child).Error; err != nil {
			return err
		}
		var member TeamMember
		if err := lockForUpdate(tx).Where("team_id = ? AND user_id = ? AND role = ?", team.ID, child.Id, TeamSubaccount).Take(&member).Error; err != nil {
			return err
		}
		result.UserID, result.Username = child.Id, child.Username
		if action.Action == "reissue" {
			if member.InitialPasswordExpiresAt == 0 || member.Disabled || child.Status != common.UserStatusEnabled {
				return ErrTeamAccess
			}
			if err := tx.Model(&child).Update("password", hash).Error; err != nil {
				return err
			}
			return tx.Model(&member).Update("initial_password_expires_at", expires).Error
		}
		disabled := action.Action == "disable"
		if member.Disabled == disabled {
			return ErrTeamAccess
		}
		if _, err := IncrementUserAuthVersionWithTx(tx, child.Id); err != nil {
			return err
		}
		return tx.Model(&member).Update("disabled", disabled).Error
	})
	if err != nil {
		return IssuedSubaccount{}, err
	}
	if action.Action == "enable" || action.Action == "disable" {
		if err := PublishUserAuthCache(action.UserID); err != nil {
			return IssuedSubaccount{}, err
		}
	}
	return result, nil
}

// Membership and the owner's site status are checked on every authentication,
// including Redis hits. Deleting the membership permanently denies access.
func subaccountAccess(tx *gorm.DB, teamID, userID int) (int, int64, error) {
	var row struct {
		OwnerID                  int
		InitialPasswordExpiresAt int64
	}
	err := tx.Model(&User{}).Select("users.id AS owner_id, child.initial_password_expires_at").
		Joins("JOIN team_members AS parent ON parent.user_id = users.id AND parent.role = ?", TeamOwner).
		Joins("JOIN team_members AS child ON child.team_id = parent.team_id AND child.role = ?", TeamSubaccount).
		Where("child.team_id = ? AND child.user_id = ? AND child.disabled = ? AND users.status = ? AND users.team_id = 0", teamID, userID, false, common.UserStatusEnabled).Take(&row).Error
	return row.OwnerID, row.InitialPasswordExpiresAt, err
}

// ActivateSubaccount consumes a verified initial password only when the
// replacement commits. A concurrent reissue, activation or disable wins safely.
func ActivateSubaccount(user *User, replacement string) (bool, error) {
	_, expires, err := subaccountAccess(DB, user.TeamID, user.Id)
	if err != nil {
		return false, err
	}
	if expires == 0 {
		return false, nil
	}
	if expires <= common.GetTimestamp() {
		return false, ErrInvalidCredentials
	}
	if replacement == "" {
		return true, nil
	}
	if common.ValidatePasswordAndHash(replacement, user.Password) {
		return false, common.ErrAccountPasswordSame
	}
	hash, err := common.HashAccountPassword(replacement)
	if err != nil {
		return false, err
	}
	var version int64
	err = DB.Transaction(func(tx *gorm.DB) error {
		var current User
		if err := lockForUpdate(tx).First(&current, user.Id).Error; err != nil {
			return err
		}
		if current.Password != user.Password || current.AuthVersion != user.AuthVersion || current.Status != common.UserStatusEnabled {
			return ErrInvalidCredentials
		}
		result := tx.Model(&TeamMember{}).Where("team_id = ? AND user_id = ? AND role = ? AND disabled = ? AND initial_password_expires_at > ?", user.TeamID, user.Id, TeamSubaccount, false, common.GetTimestamp()).Update("initial_password_expires_at", 0)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrInvalidCredentials
		}
		version, err = IncrementUserAuthVersionWithTx(tx, user.Id)
		if err != nil {
			return err
		}
		return tx.Model(&current).Update("password", hash).Error
	})
	if err != nil {
		return false, err
	}
	user.AuthVersion, user.Password = version, hash
	return false, PublishUserAuthCache(user.Id)
}

func deleteTeam(tx *gorm.DB, teamID int) error {
	if err := tx.Where("team_id = ?", teamID).Delete(&TeamMember{}).Error; err != nil {
		return err
	}
	return tx.Delete(&Team{}, teamID).Error
}

func deleteUserTeams(tx *gorm.DB, userID int) error {
	var memberships []TeamMember
	if err := tx.Where("user_id = ? AND role = ?", userID, TeamOwner).Order("team_id").Find(&memberships).Error; err != nil {
		return err
	}
	for _, m := range memberships {
		if _, err := ownedTeam(tx, m.TeamID, userID); errors.Is(err, gorm.ErrRecordNotFound) {
			continue
		} else if err != nil {
			return err
		}
		if err := deleteTeam(tx, m.TeamID); err != nil {
			return err
		}
	}
	return tx.Where("user_id = ?", userID).Delete(&TeamMember{}).Error
}
