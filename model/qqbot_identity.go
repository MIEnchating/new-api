package model

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	QQBotIdentityProvider = "qq_bot"
	qqBotGroupProvider    = "qqbotg-"
	qqBotWebChallenge     = "qq_bot_web_challenge"
	qqBotWebReceipt       = "qq_bot_web_receipt"
)

type qqBotWebLink struct {
	UserVersion    int64
	SessionVersion int64
	GroupID        string
	AppID          string
}

// All dashboard writes lock the account before touching its flows or claims.
// SQLite needs a write first so simultaneous readers don't upgrade to writers.
func withQQBotSession(identity AuthSessionIdentity, action func(*gorm.DB) error) error {
	if _, pat := ParseAccessTokenSessionID(identity.SessionID); pat || identity.UserID <= 0 || identity.SessionID == "" {
		return ErrAuthFlowInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
			if err := tx.Model(&UserSession{}).Where("sid = ? AND user_id = ?", identity.SessionID, identity.UserID).
				UpdateColumn("version", gorm.Expr("version")).Error; err != nil {
				return err
			}
		}
		if err := ValidateAuthSessionWithTx(tx, identity); err != nil {
			return err
		}
		return action(tx)
	})
}

// The caller holds the user lock. Select candidate IDs without locking a
// secondary index range: InnoDB gap locks on an empty range can otherwise
// deadlock concurrent inserts for unrelated accounts.
func revokeQQBotFlows(tx, pending *gorm.DB, now time.Time) error {
	var ids []int64
	if err := pending.Model(&AuthFlow{}).Where("consumed_at IS NULL AND expires_at > ?", now).
		Order("id").Pluck("id", &ids).Error; err != nil {
		return err
	}
	if len(ids) == 0 {
		return nil
	}
	return tx.Model(&AuthFlow{}).Where("id IN ? AND consumed_at IS NULL", ids).Update("consumed_at", now).Error
}

// StartQQBotGroupLink issues a public challenge, never a binding credential.
// Replacing it also retires any pending receipt from this dashboard session.
func StartQQBotGroupLink(appID string, identity AuthSessionIdentity) (string, error) {
	if appID == "" {
		return "", ErrAuthFlowInvalid
	}
	payload, err := common.Marshal(qqBotWebLink{UserVersion: identity.UserAuthVersion, SessionVersion: identity.SessionVersion})
	if err != nil {
		return "", err
	}
	var token string
	err = withQQBotSession(identity, func(tx *gorm.DB) error {
		now := time.Now()
		pending := tx.Where("user_id = ? AND session_id = ? AND purpose IN ?",
			identity.UserID, identity.SessionID, []string{qqBotWebChallenge, qqBotWebReceipt})
		if err := revokeQQBotFlows(tx, pending, now); err != nil {
			return err
		}
		var err error
		token, _, err = createAuthFlowWithTx(tx, AuthFlowCreate{
			Purpose: qqBotWebChallenge, Provider: qqBotIdentitySubject(appID, ""), Intent: AuthFlowIntentBind,
			UserId: identity.UserID, SessionId: identity.SessionID, Payload: string(payload), ExpiresAt: now.Add(5 * time.Minute),
		})
		return err
	})
	return token, err
}

// Only a signed QQ group event supplies the sender. A second sender cannot
// replace that identity or obtain another receipt for the same challenge.
func ReceiveQQBotGroupLink(token, appID, groupID, memberID string) (string, error) {
	if appID == "" || groupID == "" || memberID == "" {
		return "", ErrAuthFlowInvalid
	}
	match := AuthFlowMatch{
		Purpose: qqBotWebChallenge, Provider: qqBotIdentitySubject(appID, ""), Intent: AuthFlowIntentBind,
	}
	flow, err := GetAuthFlow(token, match)
	if err != nil {
		return "", err
	}
	var link qqBotWebLink
	if common.UnmarshalJsonStr(flow.Payload, &link) != nil || flow.UserId <= 0 || flow.SessionId == "" {
		return "", ErrAuthFlowInvalid
	}
	link.GroupID = groupID
	link.AppID = appID
	// Key the receipt by the app- and group-scoped member so unlinking
	// can revoke outstanding receipts even if issued to another account.
	subject := qqBotIdentitySubject(appID, groupID+"\x00"+memberID)
	payload, err := common.Marshal(link)
	if err != nil {
		return "", err
	}
	var random [AuthFlowTokenBytes]byte
	if _, err := rand.Read(random[:]); err != nil {
		return "", err
	}
	receipt := base64.RawURLEncoding.EncodeToString(random[:])
	// Rotate the token in place. Regeneration and unbinding invalidate this
	// same row even when they race with the signed group event.
	result := applyAuthFlowMatch(DB.Model(&AuthFlow{}), token, match).
		Where("id = ? AND consumed_at IS NULL AND expires_at > ?", flow.Id, time.Now()).
		Updates(map[string]any{"token_hash": authFlowTokenHash(receipt), "purpose": qqBotWebReceipt, "payload": string(payload), "provider": subject})
	if result.Error != nil {
		return "", result.Error
	}
	if result.RowsAffected != 1 {
		return "", ErrAuthFlowInvalid
	}
	return receipt, nil
}

func ConfirmQQBotGroupLink(receipt, appID string, identity AuthSessionIdentity, groups map[string]struct{}) error {
	if appID == "" || identity.UserID <= 0 || identity.SessionID == "" {
		return ErrAuthFlowInvalid
	}
	match := AuthFlowMatch{
		Purpose: qqBotWebReceipt, Intent: AuthFlowIntentBind,
		UserId: identity.UserID, SessionId: identity.SessionID,
	}
	flow, err := GetAuthFlow(receipt, match)
	if err != nil {
		return err
	}
	var link qqBotWebLink
	if flow.SessionId != identity.SessionID || common.UnmarshalJsonStr(flow.Payload, &link) != nil || link.AppID != appID || flow.Provider == "" ||
		link.SessionVersion != identity.SessionVersion || link.UserVersion != identity.UserAuthVersion {
		return ErrAuthFlowInvalid
	}
	if _, ok := groups[link.GroupID]; !ok {
		return ErrAuthFlowInvalid
	}
	match.Provider = flow.Provider
	var conflict error
	err = withQQBotSession(identity, func(tx *gorm.DB) error {
		now := time.Now()
		result := applyAuthFlowMatch(tx.Model(&AuthFlow{}), receipt, match).
			Where("id = ? AND consumed_at IS NULL AND expires_at > ?", flow.Id, now).
			Update("consumed_at", now)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAuthFlowInvalid
		}
		err := ClaimExternalIdentityWithTx(tx, qqBotGroupIdentityProvider(appID, link.GroupID), flow.Provider, identity.UserID)
		// A losing receipt must not become usable after the winner unlinks.
		if errors.Is(err, ErrExternalIdentityAlreadyClaimed) {
			conflict = err
			return nil
		}
		return err
	})
	if err != nil {
		return err
	}
	return conflict
}

type QQBotAdmission struct {
	Username string
	Email    string
	ID       int
}

// Admission never claims an identity. An ID must be corroborated and every
// supplied field must match the same active account.
func QQBotAdmissionEligible(ctx context.Context, answer QQBotAdmission) (bool, error) {
	if answer.Username == "" && (answer.ID <= 0 || answer.Email == "") {
		return false, nil
	}
	query := DB.WithContext(ctx).Select("id", "username", "email").Where("status = ?", common.UserStatusEnabled)
	if answer.ID > 0 {
		query = query.Where("id = ?", answer.ID)
	} else {
		query = query.Where("username = ?", answer.Username)
	}
	var user User
	result := query.Limit(1).Find(&user)
	if result.Error != nil || result.RowsAffected != 1 {
		return false, result.Error
	}
	return (answer.Username == "" || user.Username == answer.Username) &&
		(answer.Email == "" || NormalizeEmail(user.Email) == answer.Email), nil
}

func qqBotIdentitySubject(appID, openID string) string {
	digest := sha256.Sum256([]byte(appID + "\x00" + openID))
	return hex.EncodeToString(digest[:])
}

func qqBotGroupIdentityProvider(appID, groupID string) string {
	return qqBotGroupProvider + qqBotIdentitySubject(appID, groupID)[:25]
}

// Group labels are public, non-authorizing references. Never expose QQ OpenIDs,
// member subjects or administrator-only group remarks in the dashboard.
func QQBotGroupLabel(appID, groupID string) string {
	return strings.ToUpper(qqBotIdentitySubject(appID, groupID)[:12])
}

type QQBotAccountLink struct {
	ID    int64  `json:"id,string"`
	Group string `json:"group"`
}

func QQBotAccountLinks(userID int) ([]QQBotAccountLink, error) {
	var claims []ExternalIdentityClaim
	if err := DB.Select("id", "provider").Where("user_id = ? AND (provider = ? OR provider LIKE ?)",
		userID, QQBotIdentityProvider, qqBotGroupProvider+"%").Order("id").Find(&claims).Error; err != nil {
		return nil, err
	}
	links := make([]QQBotAccountLink, 0, len(claims))
	for _, claim := range claims {
		link := QQBotAccountLink{ID: claim.Id}
		if hash, ok := strings.CutPrefix(claim.Provider, qqBotGroupProvider); ok && len(hash) >= 12 {
			link.Group = strings.ToUpper(hash[:12])
		}
		links = append(links, link)
	}
	return links, nil
}

func UnbindQQBotIdentity(identity AuthSessionIdentity, bindingID int64) error {
	if bindingID <= 0 {
		return ErrAuthFlowInvalid
	}
	return withQQBotSession(identity, func(tx *gorm.DB) error {
		var claim ExternalIdentityClaim
		err := tx.Select("id", "provider", "subject").Where("id = ? AND user_id = ? AND (provider = ? OR provider LIKE ?)",
			bindingID, identity.UserID, QQBotIdentityProvider, qqBotGroupProvider+"%").Take(&claim).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAuthFlowInvalid
		}
		if err != nil {
			return err
		}
		if claim.Provider != QQBotIdentityProvider {
			pending := tx.Where("(user_id = ? AND purpose IN ?) OR (purpose = ? AND provider = ?)",
				identity.UserID, []string{qqBotWebChallenge, qqBotWebReceipt}, qqBotWebReceipt, claim.Subject)
			if err := revokeQQBotFlows(tx, pending, time.Now()); err != nil {
				return err
			}
		}
		result := tx.Where("id = ? AND user_id = ? AND provider = ? AND subject = ?",
			bindingID, identity.UserID, claim.Provider, claim.Subject).Delete(&ExternalIdentityClaim{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrAuthFlowInvalid
		}
		return nil
	})
}

func GetQQBotGroupUser(appID, groupID, memberID string) (*User, error) {
	provider := qqBotGroupIdentityProvider(appID, groupID)
	subject := qqBotIdentitySubject(appID, groupID+"\x00"+memberID)
	var claim ExternalIdentityClaim
	if err := DB.Select("user_id").Where("provider = ? AND subject = ?", provider, subject).Take(&claim).Error; err != nil {
		return nil, err
	}
	return GetSelfUserById(claim.UserId)
}

// ClaimQQBotAccountAction permits a signed QQ message to change account state
// once, including when Redis is disabled or the bot restarts.
func ClaimQQBotAccountAction(appID, openID, messageID string) error {
	now := time.Now()
	return DB.Create(&AuthFlow{
		TokenHash: authFlowTokenHash("qq_bot_action:" + qqBotIdentitySubject(appID, openID) + ":" + messageID),
		Purpose:   "qq_bot_action", ExpiresAt: now.Add(24 * time.Hour), ConsumedAt: &now,
	}).Error
}
