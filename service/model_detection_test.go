package service

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestModelDetectionCLIOnlineUpdate(t *testing.T) {
	for _, tc := range []struct {
		name    string
		install string
		version string
		report  string
		wantErr error
	}{
		{name: "activate verified release", version: "0.0.2"},
		{name: "failed installation preserves active release", install: "exit 1", wantErr: ErrModelDetectionUpdate},
		{name: "unexpected installed version preserves active release", version: "0.0.3", wantErr: ErrModelDetectionUpdate},
		{name: "incompatible JSON preserves active release", version: "0.0.2", report: `{}`, wantErr: ErrModelDetectionUpdate},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			t.Setenv("MODEL_DETECTION_UPDATE_DIR", root)
			old := filepath.Join(root, "release-old", "node_modules", "lmfpd", "bin", "fpd.js")
			require.NoError(t, os.MkdirAll(filepath.Dir(old), 0700))
			require.NoError(t, os.WriteFile(old, []byte("#!/bin/sh\nexit 0\n"), 0700))
			require.NoError(t, os.MkdirAll(filepath.Join(root, "release-old", "node_modules", ".bin"), 0700))
			require.NoError(t, os.Symlink(old, filepath.Join(root, "release-old", "node_modules", ".bin", "fpd")))
			require.NoError(t, os.WriteFile(filepath.Join(root, "current"), []byte("release-old"), 0600))
			bin := t.TempDir()
			t.Setenv("PATH", bin)
			t.Setenv("GATEWAY_SECRET", "must-not-reach-npm")
			require.NoError(t, os.WriteFile(filepath.Join(bin, "node"), []byte("#!/bin/sh\nexit 0\n"), 0700))
			report := tc.report
			if report == "" {
				report = `{"schema":"fpd-detection-v1","rounds":[{"challenges":[{"id":"one","prompt":"First","expected_count":3},{"id":"two","prompt":"Second","expected_count":3},{"id":"three","prompt":"Third","expected_count":3}],"samples":[],"analysis":null}],"tokenizer":null}`
			}
			installer := fmt.Sprintf(`#!/bin/sh
set -eu
test -z "${GATEWAY_SECRET:-}"
test "$1" = install
test "$4" = --registry
test "$6" = --ignore-scripts
test "${12}" = lmfpd@0.0.2
%s
/bin/mkdir -p "$3/node_modules/lmfpd/bin" "$3/node_modules/.bin"
/bin/cat > "$3/node_modules/lmfpd/package.json" <<'PACKAGE'
{"name":"lmfpd","version":"%s"}
PACKAGE
/bin/cat > "$3/node_modules/lmfpd/bin/fpd.js" <<'CLI'
#!/bin/sh
/bin/cat <<'REPORT'
%s
REPORT
CLI
/bin/chmod 700 "$3/node_modules/lmfpd/bin/fpd.js"
/bin/ln -s ../lmfpd/bin/fpd.js "$3/node_modules/.bin/fpd"
`, tc.install, tc.version, report)
			require.NoError(t, os.WriteFile(filepath.Join(bin, "npm"), []byte(installer), 0700))
			registry := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, "/lmfpd/latest", r.URL.Path)
				_, _ = io.WriteString(w, `{"name":"lmfpd","version":"0.0.2"}`)
			}))
			defer registry.Close()
			updater := modelDetectionUpdater{client: registry.Client(), registry: registry.URL}
			err := updater.update(t.Context(), "0.0.2")
			if tc.wantErr != nil {
				require.ErrorIs(t, err, tc.wantErr)
				active, pathErr := managedModelDetectionCLIPath()
				require.NoError(t, pathErr)
				resolved, pathErr := filepath.EvalSymlinks(active)
				require.NoError(t, pathErr)
				assert.Equal(t, old, resolved)
				entries, readErr := os.ReadDir(root)
				require.NoError(t, readErr)
				assert.Len(t, entries, 2, "failed updates must remove their staging files")
				return
			}
			require.NoError(t, err)
			// An explicit bundled fallback stays untouched and the persisted marker
			// selects the verified release on subsequent calls and process restarts.
			t.Setenv("MODEL_DETECTION_CLI_PATH", old)
			active, err := modelDetectionCLIPath()
			require.NoError(t, err)
			assert.Equal(t, "0.0.2", modelDetectionPackageVersion(active))
			assert.FileExists(t, old)
		})
	}
}

func TestModelDetectionCLIUpdateRejectsInvalidRegistryAndRequests(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		status     int
	}{
		{name: "registry failure", status: http.StatusServiceUnavailable},
		{name: "wrong package", status: http.StatusOK, body: `{"name":"other","version":"1.0.0"}`},
		{name: "invalid version", status: http.StatusOK, body: `{"name":"lmfpd","version":"--prefix=/tmp"}`},
		{name: "oversized response", status: http.StatusOK, body: strings.Repeat(" ", (1<<20)+1)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			registry := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer registry.Close()
			updater := modelDetectionUpdater{client: registry.Client(), registry: registry.URL}
			_, err := updater.latest(t.Context())
			require.ErrorIs(t, err, ErrModelDetectionVersionCheck)
		})
	}
	updater := newModelDetectionUpdater()
	for _, version := range []string{"", "--ignore-scripts=false", "../escape", "1.0.0;id", "https://example.com/pkg.tgz"} {
		assert.ErrorIs(t, updater.update(t.Context(), version), ErrModelDetectionInput)
	}
	modelDetectionUpdateMu.Lock()
	err := updater.update(t.Context(), "1.0.0")
	modelDetectionUpdateMu.Unlock()
	assert.ErrorIs(t, err, ErrModelDetectionBusy)
}

func TestModelDetectionCLIUpdateVerificationPolicy(t *testing.T) {
	for _, tc := range []struct {
		name   string
		state  model.UserVerificationState
		method string
	}{
		{name: "password without enrolled MFA", state: model.UserVerificationState{HasPassword: true}, method: VerificationMethodPassword},
		{name: "MFA cannot fall back to password", state: model.UserVerificationState{HasPassword: true, HasTwoFA: true}, method: VerificationMethodTwoFA},
		{name: "linked identity without password", state: model.UserVerificationState{}, method: VerificationMethodOAuth},
	} {
		t.Run(tc.name, func(t *testing.T) {
			methods, err := securityVerificationPolicy(VerificationScopeModelDetectionUpdate, tc.state)
			require.NoError(t, err)
			require.Len(t, methods, 1)
			assert.Equal(t, tc.method, methods[0].Method)
		})
	}
	for _, body := range []string{`{}`, `{"version":"--bad"}`, `{"version":"1.0.0","extra":true}`} {
		_, err := BindVerificationOperation(VerificationOperation{Scope: VerificationScopeModelDetectionUpdate, Context: []byte(body)})
		assert.ErrorIs(t, err, ErrVerificationContextInvalid)
	}
}

func TestModelDetectionCLIProofAuthorization(t *testing.T) {
	for _, tc := range []struct {
		name    string
		change  string
		wantErr error
	}{
		{name: "single use authorization"},
		{name: "different version", change: "version", wantErr: ErrProofContext},
		{name: "different session", change: "session", wantErr: ErrAuthTokenInvalid},
		{name: "expired authorization", change: "expired", wantErr: ErrAuthTokenExpired},
		{name: "wrong scope", change: "scope", wantErr: ErrProofScope},
	} {
		t.Run(tc.name, func(t *testing.T) {
			user := setupAuthSessionTestDB(t)
			useTestSessionSecret(t)
			require.NoError(t, model.DB.AutoMigrate(&model.TwoFA{}, &model.PasskeyCredential{}))
			previous := common.PasswordLoginEnabled
			common.PasswordLoginEnabled = true
			t.Cleanup(func() { common.PasswordLoginEnabled = previous })
			require.NoError(t, model.DB.Model(user).Update("role", common.RoleRootUser).Error)
			bundle, err := CreateLoginSession(user.Id, "password", "127.0.0.1", "cli-update-test")
			require.NoError(t, err)
			identity, err := ParseAccessToken(bundle.AccessToken)
			require.NoError(t, err)
			operation := VerificationOperation{Scope: VerificationScopeModelDetectionUpdate, Context: []byte(`{"version":"0.0.2"}`)}
			binding, err := BindVerificationOperation(operation)
			require.NoError(t, err)
			proof, err := CompleteSecurityVerification(identity, binding, VerificationMethodPassword)
			require.NoError(t, err)
			switch tc.change {
			case "version":
				operation.Context = []byte(`{"version":"0.0.3"}`)
			case "session":
				identity.SessionID = "another-session"
			case "expired":
				require.NoError(t, model.DB.Model(&model.AuthFlow{}).Where("user_id = ?", user.Id).Update("expires_at", time.Now().Add(-time.Minute)).Error)
			case "scope":
				operation = VerificationOperation{Scope: VerificationScopePasswordChange}
			}
			_, err = ConsumeOperationProof(proof.ProofToken, identity, operation)
			if tc.wantErr != nil {
				require.ErrorIs(t, err, tc.wantErr)
				return
			}
			require.NoError(t, err)
			_, err = ConsumeOperationProof(proof.ProofToken, identity, operation)
			require.ErrorIs(t, err, ErrProofConsumed)
		})
	}
}

func TestModelDetectionCLIOnlineUpdateWithNPM(t *testing.T) {
	version := os.Getenv("MODEL_DETECTION_TEST_UPDATE_VERSION")
	if version == "" {
		t.Skip("set MODEL_DETECTION_TEST_UPDATE_VERSION to verify an isolated real npm installation")
	}
	t.Setenv("MODEL_DETECTION_UPDATE_DIR", t.TempDir())
	require.NoError(t, UpdateModelDetectionCLI(t.Context(), version))
	executable, err := modelDetectionCLIPath()
	require.NoError(t, err)
	assert.Equal(t, version, modelDetectionPackageVersion(executable))
	challenges, err := PrepareModelDetectionChallenges(t.Context())
	require.NoError(t, err)
	assert.Len(t, challenges, 3)
}

func TestModelDetectionSettingsRequireSupportedProtocols(t *testing.T) {
	input := ModelDetectionRequest{
		Endpoint: ModelDetectionChatEndpoint, Group: "default", Model: "fixture", Mode: "detect",
	}
	require.NoError(t, input.Validate())
	for _, endpoint := range []string{"https://external.example/v1/messages", "/v1/models", "/v1/responses?key=value"} {
		invalid := input
		invalid.Endpoint = endpoint
		require.ErrorIs(t, invalid.Validate(), ErrModelDetectionInput)
	}
	input.Effort = "medium"
	require.NoError(t, input.Validate())
	input.Effort = "unbounded"
	require.ErrorIs(t, input.Validate(), ErrModelDetectionInput)
	input.Effort, input.ServiceTier = "medium", "priority"
	require.ErrorIs(t, input.Validate(), ErrModelDetectionInput)
	input.ServiceTier = "fast"
	require.NoError(t, input.Validate())
	input.APIURL = "https://detector.example"
	require.ErrorIs(t, input.Validate(), ErrModelDetectionInput)
}

func TestModelDetectionCustomAddress(t *testing.T) {
	fetch := system_setting.GetFetchSetting()
	previous := *fetch
	t.Cleanup(func() { *fetch = previous })
	fetch.EnableSSRFProtection = false
	input := ModelDetectionRequest{Mode: "detect", Model: "external-only", APIURL: "https://api.example.com", Endpoint: ModelDetectionChatEndpoint}
	require.ErrorIs(t, input.Validate(), ErrModelDetectionInput)
	input.APIKey = "provider-key"
	require.NoError(t, input.Validate())
	for _, address := range []string{
		"http://api.example.com", "https://127.0.0.1", "https://[::1]", "https://localhost",
		"https://10.1.2.3", "https://api.example.com:22", "https://user@api.example.com",
		"https://api.example.com?secret=1", "https://api.example.com/#fragment", "https://api.example.com/../",
	} {
		input.APIURL = address
		_, err := ModelDetectionAddressRelay(input)
		assert.ErrorIs(t, err, ErrModelDetectionInput, address)
	}
	fetch.EnableSSRFProtection = true
	fetch.AllowPrivateIp = true
	fetch.ApplyIPFilterForDomain = false
	input.APIURL = "https://127.0.0.1"
	_, err := ModelDetectionAddressRelay(input)
	require.ErrorIs(t, err, ErrModelDetectionInput)
	for _, tc := range []struct{ base, endpoint, path, auth, apiKey string }{
		{"", ModelDetectionChatEndpoint, "/v1/chat/completions", "Bearer provider-key", ""},
		{"/gateway/v1/messages/", ModelDetectionResponsesEndpoint, "/gateway/v1/responses", "Bearer provider-key", ""},
		{"/v1", ModelDetectionMessagesEndpoint, "/v1/messages", "", "provider-key"},
	} {
		input.APIURL, input.Endpoint = "https://api.example.com"+tc.base, tc.endpoint
		relay, err := ModelDetectionAddressRelay(input)
		require.NoError(t, err)
		request := httptest.NewRequest(http.MethodPost, "http://localhost"+tc.endpoint, nil)
		proxy := &httputil.ProxyRequest{In: request, Out: request.Clone(t.Context())}
		relay.Rewrite(proxy)
		assert.Equal(t, "https://api.example.com"+tc.path, proxy.Out.URL.String())
		assert.Equal(t, tc.auth, proxy.Out.Header.Get("Authorization"))
		assert.Equal(t, tc.apiKey, proxy.Out.Header.Get("X-Api-Key"))
	}
}

func TestModelDetectionMissingCLI(t *testing.T) {
	t.Setenv("MODEL_DETECTION_CLI_PATH", t.TempDir()+"/fpd")
	_, err := RunModelDetection(t.Context(), ModelDetectionRequest{
		Endpoint: ModelDetectionResponsesEndpoint, Group: "default", Mode: "detect", Model: "fixture",
	}, nil, http.NotFoundHandler())
	require.ErrorIs(t, err, ErrModelDetectionUnavailable)
}

func TestModelDetectionCLIPath(t *testing.T) {
	for _, tc := range []struct {
		name       string
		configured bool
		onPath     bool
		local      bool
		wantError  bool
	}{
		{name: "project installation", local: true},
		{name: "PATH installation", onPath: true, local: true},
		{name: "configured installation", configured: true, onPath: true, local: true},
		{name: "invalid explicit path is not overridden", configured: true, local: true, wantError: true},
		{name: "missing installation", wantError: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			t.Chdir(root)
			bin := filepath.Join(root, "bin")
			require.NoError(t, os.MkdirAll(bin, 0755))
			t.Setenv("PATH", bin)
			t.Setenv("MODEL_DETECTION_CLI_PATH", "")
			expected := ""
			if tc.local {
				expected = filepath.Join(root, "scripts", "model-detection", "node_modules", ".bin", "fpd")
				require.NoError(t, os.MkdirAll(filepath.Dir(expected), 0755))
				require.NoError(t, os.WriteFile(expected, []byte("#!/bin/sh\nexit 0\n"), 0755))
			}
			if tc.onPath {
				expected = filepath.Join(bin, "fpd")
				require.NoError(t, os.WriteFile(expected, []byte("#!/bin/sh\nexit 0\n"), 0755))
			}
			if tc.configured {
				configured := filepath.Join(root, "configured-fpd")
				t.Setenv("MODEL_DETECTION_CLI_PATH", configured)
				if !tc.wantError {
					require.NoError(t, os.WriteFile(configured, []byte("#!/bin/sh\nexit 0\n"), 0755))
					expected = configured
				}
			}
			executable, err := modelDetectionCLIPath()
			if tc.wantError {
				require.ErrorIs(t, err, ErrModelDetectionUnavailable)
				assert.Empty(t, executable)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, expected, executable)
		})
	}
}

func TestModelDetectionCLI(t *testing.T) {
	executable := os.Getenv("MODEL_DETECTION_TEST_CLI_PATH")
	if executable == "" {
		t.Skip("set MODEL_DETECTION_TEST_CLI_PATH to the pinned fpd executable")
	}
	t.Run("project installation works without CLI environment configuration", func(t *testing.T) {
		root, err := filepath.Abs("..")
		require.NoError(t, err)
		localCLI := filepath.Join(root, "scripts", "model-detection", "node_modules", ".bin", "fpd")
		if _, err := os.Stat(localCLI); err != nil {
			t.Skip("install the pinned CLI in scripts/model-detection to exercise discovery")
		}
		node, err := exec.LookPath("node")
		require.NoError(t, err)
		bin := t.TempDir()
		require.NoError(t, os.Symlink(node, filepath.Join(bin, "node")))
		t.Setenv("PATH", bin)
		t.Setenv("MODEL_DETECTION_CLI_PATH", "")
		t.Chdir(root)
		challenges, err := PrepareModelDetectionChallenges(t.Context())
		require.NoError(t, err)
		assert.Len(t, challenges, 3)
	})
	t.Setenv("MODEL_DETECTION_CLI_PATH", executable)
	challenges, err := PrepareModelDetectionChallenges(t.Context())
	require.NoError(t, err)
	require.Len(t, challenges, 3)
	for _, challenge := range challenges {
		assert.NotEmpty(t, challenge.ID)
		assert.NotEmpty(t, challenge.Prompt)
		assert.Positive(t, challenge.ExpectedCount)
	}

	sample := make([]string, 335)
	for i := range sample {
		sample[i] = strconv.Itoa(1 + (i/2*37)%155 + i%2*190)
	}
	text := strings.Join(sample, ", ")
	input := ModelDetectionRequest{
		Endpoint: ModelDetectionChatEndpoint, Group: "default",
		Model: "fixture-model", Effort: "low", Stream: common.GetPointer(false),
	}

	t.Run("probes a custom HTTPS address with the selected protocol and service tier", func(t *testing.T) {
		const key = "sk-detection-fixture"
		var requests atomic.Int32
		var redirect atomic.Bool
		address := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
			requests.Add(1)
			assert.Equal(t, "/gateway/v1/chat/completions", request.URL.Path)
			assert.Equal(t, "Bearer "+key, request.Header.Get("Authorization"))
			assert.Empty(t, request.Header.Get("Cookie"))
			var body struct {
				Model       string `json:"model"`
				ServiceTier string `json:"service_tier"`
			}
			assert.NoError(t, common.DecodeJson(request.Body, &body))
			assert.Equal(t, input.Model, body.Model)
			assert.Equal(t, "fast", body.ServiceTier)
			if redirect.Load() {
				http.Redirect(w, request, "https://"+request.Host+"/other", http.StatusTemporaryRedirect)
				return
			}
			payload, err := common.Marshal(map[string]any{
				"id": "fixture", "model": input.Model,
				"choices": []any{map[string]any{
					"message": map[string]string{"content": text}, "finish_reason": "stop",
				}},
			})
			assert.NoError(t, err)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(payload)
		}))
		t.Cleanup(address.Close)
		input := input
		input.Mode, input.ServiceTier, input.Parallel = "detect", "fast", common.GetPointer(false)
		input.Group, input.APIURL, input.APIKey = "", "https://example.com/gateway/v1/", key
		relay, err := ModelDetectionAddressRelay(input)
		require.NoError(t, err)
		// Use the fixture certificate and connection without enabling private targets in production.
		transport := address.Client().Transport.(*http.Transport).Clone()
		transport.DialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, address.Listener.Addr().String())
		}
		relay.Transport = transport
		result, err := RunModelDetection(t.Context(), input, challenges, relay)
		require.NoError(t, err)
		assert.Zero(t, result.UpstreamStatus)
		require.Len(t, result.Rounds, 1)
		require.Len(t, result.Rounds[0].Samples, 3)
		assert.NotEmpty(t, result.Rounds[0].Samples[0].Text)
		assert.Nil(t, result.Rounds[0].Samples[0].Throughput, "non-streamed samples have no first-token rate")
		assert.EqualValues(t, 3, requests.Load())

		redirect.Store(true)
		result, err = RunModelDetection(t.Context(), input, challenges, relay)
		require.NoError(t, err)
		assert.Equal(t, http.StatusBadGateway, result.UpstreamStatus)
		assert.EqualValues(t, 6, requests.Load())
	})

	t.Run("image mode uses the prepared prompts and tokenizer still sends text probes", func(t *testing.T) {
		input := input
		input.Mode, input.Image, input.Tokenizer = "detect", true, true
		var imageCalls, textCalls atomic.Int32
		relay := http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
			assert.Equal(t, input.Endpoint, request.URL.Path)
			assert.Empty(t, request.Header.Get("Authorization"))
			assert.Empty(t, request.Header.Get("Cookie"))
			var body struct {
				Model    string                  `json:"model"`
				Effort   string                  `json:"reasoning_effort"`
				Stream   bool                    `json:"stream"`
				Messages []struct{ Content any } `json:"messages"`
			}
			if err := common.DecodeJson(request.Body, &body); err != nil || len(body.Messages) == 0 {
				t.Errorf("invalid CLI body: %v", err)
				http.Error(w, "invalid fixture body", http.StatusBadRequest)
				return
			}
			assert.Equal(t, input.Model, body.Model)
			assert.Equal(t, "low", body.Effort)
			assert.False(t, body.Stream)
			switch value := body.Messages[0].Content.(type) {
			case []any:
				imageCalls.Add(1)
				encoded, err := common.Marshal(value)
				assert.NoError(t, err)
				assert.Contains(t, string(encoded), "data:image/png;base64,iVBORw0KGgo")
			case string:
				textCalls.Add(1)
			default:
				t.Errorf("unexpected prompt content type %T", value)
			}
			payload, err := common.Marshal(map[string]any{
				"id": "fixture", "model": input.Model,
				"choices": []any{map[string]any{
					"message": map[string]string{"content": text}, "finish_reason": "stop",
				}},
				"usage": map[string]int{"prompt_tokens": 15, "completion_tokens": 335, "total_tokens": 350},
			})
			assert.NoError(t, err)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(payload)
		})

		result, err := RunModelDetection(t.Context(), input, challenges, relay)
		require.NoError(t, err)
		require.Len(t, result.Rounds, 1)
		assert.Equal(t, challenges, result.Rounds[0].Challenges)
		require.Len(t, result.Rounds[0].Samples, 3)
		assert.NotEmpty(t, result.Rounds[0].Samples[0].Text)
		require.NotNil(t, result.Rounds[0].Analysis)
		assert.NotEmpty(t, result.Rounds[0].Analysis.Results)
		require.NotNil(t, result.Tokenizer)
		require.NotNil(t, result.Tokenizer.Verdict)
		assert.NotEmpty(t, result.Tokenizer.Verdict.Top.Series)
		require.NotNil(t, result.Tokenizer.Bank)
		assert.Positive(t, result.Tokenizer.Bank.Classes)
		require.NotEmpty(t, result.Tokenizer.Classes)
		assert.NotEmpty(t, result.Tokenizer.Classes[0].LabName)
		assert.True(t, slices.ContainsFunc(result.Tokenizer.Steps, func(step modelDetectionTokenizerStep) bool {
			return step.Probe != nil && step.Text != "" && step.Category != "" &&
				step.Tokens != nil && *step.Tokens == 15 && step.ResponseModel == input.Model
		}))
		assert.EqualValues(t, 3, imageCalls.Load())
		assert.GreaterOrEqual(t, textCalls.Load(), int32(6))
	})

	t.Run("default detection reads streamed samples", func(t *testing.T) {
		input := input
		input.Mode, input.Stream = "detect", nil
		content, err := common.Marshal(map[string]any{
			"id": "fixture", "model": input.Model,
			"choices": []any{map[string]any{"delta": map[string]string{"content": text}}},
		})
		require.NoError(t, err)
		relay := http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
			var body struct {
				Stream bool `json:"stream"`
			}
			assert.NoError(t, common.DecodeJson(request.Body, &body))
			assert.True(t, body.Stream)
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = fmt.Fprintf(w, "data: %s\n\n", content)
			assert.NoError(t, http.NewResponseController(w).Flush())
			_, _ = fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
		})
		result, err := RunModelDetection(t.Context(), input, challenges, relay)
		require.NoError(t, err)
		require.Len(t, result.Rounds, 1)
		require.NotNil(t, result.Rounds[0].Analysis)
		assert.NotEmpty(t, result.Rounds[0].Analysis.Results)
		require.Len(t, result.Rounds[0].Samples, 3)
		for _, sample := range result.Rounds[0].Samples {
			require.NotNil(t, sample.StartedAt)
			require.NotNil(t, sample.FinishedAt)
			assert.GreaterOrEqual(t, *sample.FinishedAt, *sample.StartedAt)
			require.NotNil(t, sample.Throughput, "the stream included visible text")
			assert.Nil(t, sample.Throughput.TokensPerSecond, "one text event cannot measure the generation rate")
		}
	})

	t.Run("standalone probe preserves statuses and stops redirects", func(t *testing.T) {
		input := input
		input.Mode, input.Endpoint = "tokenizer", ModelDetectionMessagesEndpoint
		var calls atomic.Int32
		relay := http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
			calls.Add(1)
			assert.Equal(t, input.Endpoint, request.URL.Path)
			assert.Empty(t, request.Header.Get("X-Api-Key"))
			assert.Equal(t, "2023-06-01", request.Header.Get("Anthropic-Version"))
			http.Redirect(w, request, "https://unrelated.example", http.StatusTemporaryRedirect)
		})
		result, err := RunModelDetection(t.Context(), input, nil, relay)
		require.NoError(t, err)
		require.NotNil(t, result.Tokenizer)
		assert.Empty(t, result.Rounds)
		assert.Equal(t, http.StatusTemporaryRedirect, result.UpstreamStatus)
		assert.Positive(t, calls.Load())
		require.NotNil(t, result.Tokenizer.DurationMS)
		require.NotEmpty(t, result.Tokenizer.Steps)
		assert.Equal(t, "failed", result.Tokenizer.Steps[0].State)
		wire, err := common.Marshal(result)
		require.NoError(t, err)
		assert.NotContains(t, string(wire), "unrelated.example")
	})

	t.Run("cancellation stops the CLI before an API request", func(t *testing.T) {
		input := input
		input.Mode = "detect"
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		result, err := RunModelDetection(ctx, input, challenges, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			t.Error("cancelled detector contacted the upstream")
		}))
		require.ErrorIs(t, err, context.Canceled)
		assert.Nil(t, result)
	})
}
