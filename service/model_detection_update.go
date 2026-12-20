package service

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	versionpkg "github.com/hashicorp/go-version"
)

var (
	ErrModelDetectionUpdate       = errors.New("model detection CLI update failed")
	ErrModelDetectionVersionCheck = errors.New("model detection CLI version check failed")
	modelDetectionUpdateMu        sync.Mutex
)

type ModelDetectionCLIVersion struct {
	CurrentVersion  string `json:"current_version"`
	LatestVersion   string `json:"latest_version"`
	UpdateAvailable bool   `json:"update_available"`
	CanUpdate       bool   `json:"can_update"`
}

// Updates live outside the bundled installation and survive application restarts.
// Keep previous releases so an in-flight Node process can still load its modules.
func modelDetectionUpdateDirectory() string {
	return common.GetEnvOrDefaultString("MODEL_DETECTION_UPDATE_DIR", filepath.Join("data", "model-detection"))
}

func validModelDetectionVersion(version string) bool {
	if len(version) == 0 || len(version) > 100 || version[0] < '0' || version[0] > '9' {
		return false
	}
	parsed, err := versionpkg.NewSemver(version)
	return err == nil && parsed.String() == version
}

func modelDetectionPackageVersion(executable string) string {
	resolved, err := filepath.EvalSymlinks(executable)
	if err != nil {
		return ""
	}
	// npm's executable is lmfpd/bin/fpd.js. Avoid executing an unverified CLI
	// merely to discover its version (fpd does not implement --version).
	data, err := os.ReadFile(filepath.Join(filepath.Dir(filepath.Dir(resolved)), "package.json"))
	var metadata struct {
		Name    string `json:"name"`
		Version string `json:"version"`
	}
	if err != nil || common.Unmarshal(data, &metadata) != nil || metadata.Name != "lmfpd" || !validModelDetectionVersion(metadata.Version) {
		return ""
	}
	return metadata.Version
}

func managedModelDetectionCLIPath() (string, error) {
	directory, err := filepath.Abs(modelDetectionUpdateDirectory())
	if err != nil {
		return "", err
	}
	active, err := os.ReadFile(filepath.Join(directory, "current"))
	if err != nil {
		return "", err
	}
	name := string(active)
	if !strings.HasPrefix(name, "release-") || filepath.Base(name) != name || strings.ContainsAny(name, "/\\\x00\r\n") {
		return "", ErrModelDetectionUpdate
	}
	return exec.LookPath(filepath.Join(directory, name, "node_modules", ".bin", "fpd"))
}

// Only this fixed public registry and package are used. Registry responses and
// browser input never become an executable, shell command, or installation path.
type modelDetectionUpdater struct {
	client   *http.Client
	registry string
}

func newModelDetectionUpdater() modelDetectionUpdater {
	return modelDetectionUpdater{
		client: &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		}},
		registry: "https://registry.npmjs.org",
	}
}

func (updater modelDetectionUpdater) latest(ctx context.Context) (string, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, updater.registry+"/lmfpd/latest", nil)
	if err != nil {
		return "", ErrModelDetectionVersionCheck
	}
	response, err := updater.client.Do(request)
	if err != nil {
		return "", ErrModelDetectionVersionCheck
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, (1<<20)+1))
	var metadata struct {
		Name    string `json:"name"`
		Version string `json:"version"`
	}
	if response.StatusCode != http.StatusOK || err != nil || len(data) > 1<<20 ||
		common.Unmarshal(data, &metadata) != nil || metadata.Name != "lmfpd" || !validModelDetectionVersion(metadata.Version) {
		return "", ErrModelDetectionVersionCheck
	}
	return metadata.Version, nil
}

func GetModelDetectionCLIVersion(ctx context.Context) (*ModelDetectionCLIVersion, error) {
	latest, err := newModelDetectionUpdater().latest(ctx)
	if err != nil {
		return nil, err
	}
	executable, _ := modelDetectionCLIPath()
	current := modelDetectionPackageVersion(executable)
	currentVersion, _ := versionpkg.NewSemver(current)
	latestVersion, _ := versionpkg.NewSemver(latest)
	_, npmErr := exec.LookPath("npm")
	_, nodeErr := exec.LookPath("node")
	return &ModelDetectionCLIVersion{
		CurrentVersion: current, LatestVersion: latest,
		UpdateAvailable: current == "" || latestVersion.GreaterThan(currentVersion),
		CanUpdate:       npmErr == nil && nodeErr == nil,
	}, nil
}

func UpdateModelDetectionCLI(ctx context.Context, version string) error {
	return newModelDetectionUpdater().update(ctx, version)
}

func (updater modelDetectionUpdater) update(ctx context.Context, version string) error {
	if !validModelDetectionVersion(version) {
		return ErrModelDetectionInput
	}
	if !modelDetectionUpdateMu.TryLock() {
		return ErrModelDetectionBusy
	}
	defer modelDetectionUpdateMu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	latest, err := updater.latest(ctx)
	if err != nil {
		return err
	}
	if latest != version {
		return ErrModelDetectionInput
	}
	npm, err := exec.LookPath("npm")
	if err != nil {
		return ErrModelDetectionUnavailable
	}
	if _, err := exec.LookPath("node"); err != nil {
		return ErrModelDetectionUnavailable
	}
	directory, err := filepath.Abs(modelDetectionUpdateDirectory())
	if err != nil || os.MkdirAll(directory, 0700) != nil {
		return ErrModelDetectionUpdate
	}
	release, err := os.MkdirTemp(directory, "release-")
	if err != nil {
		return ErrModelDetectionUpdate
	}
	activated := false
	defer func() {
		if !activated {
			_ = os.RemoveAll(release)
		}
	}()
	command := exec.CommandContext(ctx, npm, "install", "--prefix", release,
		"--registry", updater.registry, "--ignore-scripts", "--no-audit", "--no-fund",
		"--omit=dev", "--package-lock=false", "--save-exact", "lmfpd@"+version)
	command.Dir = release
	// Do not expose the gateway's credentials or load its npm configuration.
	command.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + release,
		"NPM_CONFIG_USERCONFIG=" + filepath.Join(release, "user.npmrc"),
		"NPM_CONFIG_GLOBALCONFIG=" + filepath.Join(release, "global.npmrc")}
	command.WaitDelay = time.Second
	if err := command.Run(); err != nil {
		return ErrModelDetectionUpdate
	}
	executable := filepath.Join(release, "node_modules", ".bin", "fpd")
	if modelDetectionPackageVersion(executable) != version {
		return ErrModelDetectionUpdate
	}
	// Validate the host's JSON contract and challenge generation entirely locally.
	probeCtx, probeCancel := context.WithTimeout(ctx, 20*time.Second)
	defer probeCancel()
	result, err := runModelDetectionCommand(probeCtx, executable, ModelDetectionRequest{
		Endpoint: ModelDetectionChatEndpoint, Group: "local", Model: "model-detection-preview",
		Mode: "detect", Stream: common.GetPointer(false),
	}, nil, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "challenge preview", http.StatusBadRequest)
	}))
	if err != nil || len(result.Rounds) != 1 || len(result.Rounds[0].Challenges) != 3 {
		return ErrModelDetectionUpdate
	}
	// Browser runs supply the signed sample set through --challenges. Verify
	// that path as well before replacing a working installation.
	_, err = runModelDetectionCommand(probeCtx, executable, ModelDetectionRequest{
		Endpoint: ModelDetectionChatEndpoint, Group: "local", Model: "model-detection-preview",
		Mode: "detect", Stream: common.GetPointer(false),
	}, result.Rounds[0].Challenges, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "challenge preview", http.StatusBadRequest)
	}))
	if err != nil {
		return ErrModelDetectionUpdate
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	marker, err := os.CreateTemp(directory, ".current-")
	if err != nil {
		return ErrModelDetectionUpdate
	}
	defer os.Remove(marker.Name())
	_, writeErr := marker.WriteString(filepath.Base(release))
	syncErr := marker.Sync()
	closeErr := marker.Close()
	if writeErr != nil || syncErr != nil || closeErr != nil || os.Rename(marker.Name(), filepath.Join(directory, "current")) != nil {
		return ErrModelDetectionUpdate
	}
	activated = true
	return nil
}
