package common

import (
	"cmp"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"os"
	"regexp"
	"strings"
	"sync"
)

// AliyunCaptcha contains only the public Web/H5 widget settings.
type AliyunCaptcha struct {
	Region  string `json:"region"`
	Prefix  string `json:"prefix"`
	SceneID string `json:"scene_id"`
}

// CaptchaSettingsLocked must be called under OptionMapRWMutex. The legacy
// TurnstileCheckEnabled option remains the master switch for both providers.
func CaptchaSettingsLocked() (string, AliyunCaptcha) {
	return cmp.Or(OptionMap["CaptchaProvider"], "turnstile"), AliyunCaptcha{
		Region:  cmp.Or(OptionMap["AliyunCaptchaRegion"], "cn"),
		Prefix:  OptionMap["AliyunCaptchaPrefix"],
		SceneID: OptionMap["AliyunCaptchaSceneId"],
	}
}

var captchaIdentifier = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)

func (config AliyunCaptcha) Valid() bool {
	return (config.Region == "cn" || config.Region == "sgp") &&
		captchaIdentifier.MatchString(config.Prefix) && captchaIdentifier.MatchString(config.SceneID)
}

const AliyunCaptchaCredentialsOption = "AliyunCaptchaCredentialsSecret"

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
	aead, err := captchaCipher(true)
	if err != nil {
		return "", NewMessage("Unable to save CAPTCHA credentials. Check the server data directory.")
	}
	sealed := aead.Seal(nil, nil, payload, []byte(AliyunCaptchaCredentialsOption))
	return base64.StdEncoding.EncodeToString(sealed), nil
}

func OpenAliyunCaptchaCredentials(encoded string) (AliyunCaptchaCredentials, bool) {
	if encoded == "" || len(encoded) > 4096 {
		return AliyunCaptchaCredentials{}, false
	}
	sealed, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return AliyunCaptchaCredentials{}, false
	}
	aead, err := captchaCipher(false)
	if err != nil {
		return AliyunCaptchaCredentials{}, false
	}
	payload, err := aead.Open(nil, nil, sealed, []byte(AliyunCaptchaCredentialsOption))
	var credentials AliyunCaptchaCredentials
	if err != nil || Unmarshal(payload, &credentials) != nil || credentials.ID == "" || credentials.Secret == "" {
		return AliyunCaptchaCredentials{}, false
	}
	return credentials, true
}
