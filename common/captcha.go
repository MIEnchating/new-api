package common

import (
	"bytes"
	"cmp"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// AliyunCaptcha contains only the public Web/H5 widget settings.
type AliyunCaptcha struct {
	Region    string `json:"region"`
	Prefix    string `json:"prefix"`
	SceneID   string `json:"scene_id"`
	Encrypted bool   `json:"encrypted,omitempty"`
}

// CaptchaSettingsLocked must be called under OptionMapRWMutex. The legacy
// TurnstileCheckEnabled option remains the master switch for both providers.
func CaptchaSettingsLocked() (string, AliyunCaptcha) {
	return cmp.Or(OptionMap["CaptchaProvider"], "turnstile"), AliyunCaptcha{
		Region:    cmp.Or(OptionMap["AliyunCaptchaRegion"], "cn"),
		Prefix:    OptionMap["AliyunCaptchaPrefix"],
		SceneID:   OptionMap["AliyunCaptchaSceneId"],
		Encrypted: OptionMap["AliyunCaptchaEncryptionEnabled"] == "true",
	}
}

var captchaIdentifier = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)

func (config AliyunCaptcha) Valid() bool {
	return (config.Region == "cn" || config.Region == "sgp") &&
		captchaIdentifier.MatchString(config.Prefix) && captchaIdentifier.MatchString(config.SceneID)
}

const (
	AliyunCaptchaCredentialsOption = "AliyunCaptchaCredentialsSecret"
	AliyunCaptchaEncryptionOption  = "AliyunCaptchaEncryptionSecret"
)

type AliyunCaptchaCredentials struct {
	ID     string `json:"access_key_id"`
	Secret string `json:"access_key_secret"`
}

var captchaKeyMu sync.Mutex

// Keep the encryption key outside the option store. Only an explicit
// credential update may create it, never a read during verification.
func captchaCipher(create bool) (cipher.AEAD, error) {
	const path = "data/aliyun-captcha.key"
	captchaKeyMu.Lock()
	defer captchaKeyMu.Unlock()
	key, err := os.ReadFile(path)
	if create && errors.Is(err, os.ErrNotExist) {
		if err := os.MkdirAll("data", 0700); err != nil {
			return nil, err
		}
		key = make([]byte, 32)
		if _, err := rand.Read(key); err != nil {
			return nil, err
		}
		file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			return nil, err
		}
		_, writeErr := file.Write(key)
		if err := errors.Join(writeErr, file.Sync(), file.Close()); err != nil {
			return nil, err
		}
	} else if err != nil {
		return nil, err
	}
	if len(key) != 32 {
		return nil, errors.New("invalid CAPTCHA encryption key")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func (credentials AliyunCaptchaCredentials) Seal() (string, error) {
	credentials.ID = strings.TrimSpace(credentials.ID)
	credentials.Secret = strings.TrimSpace(credentials.Secret)
	if !captchaIdentifier.MatchString(credentials.ID) || credentials.Secret == "" ||
		len(credentials.Secret) > 256 || strings.ContainsAny(credentials.Secret, " \t\r\n") {
		return "", NewMessage("Enter both the AccessKey ID and AccessKey Secret.")
	}
	payload, err := Marshal(credentials)
	if err != nil {
		return "", err
	}
	return sealCaptchaSecret(AliyunCaptchaCredentialsOption, payload)
}

func sealCaptchaSecret(option string, payload []byte) (string, error) {
	aead, err := captchaCipher(true)
	if err != nil {
		return "", NewMessage("Unable to save CAPTCHA credentials. Check the server data directory.")
	}
	sealed := aead.Seal(nil, nil, payload, []byte(option))
	return base64.StdEncoding.EncodeToString(sealed), nil
}

func openCaptchaSecret(option, encoded string) ([]byte, bool) {
	if encoded == "" || len(encoded) > 4096 {
		return nil, false
	}
	sealed, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, false
	}
	aead, err := captchaCipher(false)
	if err != nil {
		return nil, false
	}
	payload, err := aead.Open(nil, nil, sealed, []byte(option))
	return payload, err == nil
}

func OpenAliyunCaptchaCredentials(encoded string) (AliyunCaptchaCredentials, bool) {
	payload, ok := openCaptchaSecret(AliyunCaptchaCredentialsOption, encoded)
	var credentials AliyunCaptchaCredentials
	if !ok || Unmarshal(payload, &credentials) != nil || credentials.ID == "" || credentials.Secret == "" {
		return AliyunCaptchaCredentials{}, false
	}
	return credentials, true
}

func AliyunCaptchaEKeyConfigured(sealed string) bool {
	key, ok := openCaptchaSecret(AliyunCaptchaEncryptionOption, sealed)
	return ok && len(key) == 32
}

// AliyunCaptchaEncryptionUpdate changes the mode and lifetime together. An
// omitted key keeps the stored one, independently of the RAM credentials.
type AliyunCaptchaEncryptionUpdate struct {
	Enabled    *bool  `json:"enabled"`
	ExpireTime int    `json:"expire_time"`
	EKey       string `json:"ekey"`
}

func (update AliyunCaptchaEncryptionUpdate) Options(previous string) (map[string]string, error) {
	if update.Enabled == nil || update.ExpireTime < 1 || update.ExpireTime > 86400 {
		return nil, NewMessage("Invalid parameters")
	}
	options := map[string]string{
		"AliyunCaptchaEncryptionEnabled": strconv.FormatBool(*update.Enabled),
		"AliyunCaptchaEncryptionTTL":     strconv.Itoa(update.ExpireTime),
	}
	if raw := strings.TrimSpace(update.EKey); raw != "" {
		key, err := base64.StdEncoding.Strict().DecodeString(raw)
		if err != nil || len(key) != 32 || strings.ContainsAny(raw, "\r\n") {
			return nil, NewMessage("Enter a valid Alibaba Cloud CAPTCHA encryption key (ekey).")
		}
		sealed, err := sealCaptchaSecret(AliyunCaptchaEncryptionOption, key)
		if err != nil {
			return nil, err
		}
		options[AliyunCaptchaEncryptionOption] = sealed
	} else if *update.Enabled && !AliyunCaptchaEKeyConfigured(previous) {
		return nil, NewMessage("Enter a valid Alibaba Cloud CAPTCHA encryption key (ekey).")
	}
	return options, nil
}

// EncryptedSceneID implements Alibaba Cloud's Web/H5 V3 wire format.
// https://help.aliyun.com/zh/captcha/captcha2-0/user-guide/encrypted-mode-access-boot
func (config AliyunCaptcha) EncryptedSceneID(sealed string, ttl int) (string, bool) {
	if !config.Encrypted || !config.Valid() || ttl < 1 || ttl > 86400 {
		return "", false
	}
	key, ok := openCaptchaSecret(AliyunCaptchaEncryptionOption, sealed)
	if !ok || len(key) != 32 {
		return "", false
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", false
	}
	data := []byte(config.SceneID + "&" + strconv.FormatInt(time.Now().Unix(), 10) + "&" + strconv.Itoa(ttl))
	padding := aes.BlockSize - len(data)%aes.BlockSize
	data = append(data, bytes.Repeat([]byte{byte(padding)}, padding)...)
	result := make([]byte, aes.BlockSize+len(data))
	iv := result[:aes.BlockSize]
	if _, err := rand.Read(iv); err != nil {
		return "", false
	}
	cipher.NewCBCEncrypter(block, iv).CryptBlocks(result[aes.BlockSize:], data)
	return base64.StdEncoding.EncodeToString(result), true
}
