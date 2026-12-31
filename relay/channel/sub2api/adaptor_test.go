package sub2api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relay/channel/baidu"
	"github.com/QuantumNous/new-api/relay/channel/cloudflare"
	"github.com/QuantumNous/new-api/relay/channel/gemini"
	"github.com/QuantumNous/new-api/relay/channel/newapi"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	"github.com/QuantumNous/new-api/relay/channel/replicate"
	"github.com/QuantumNous/new-api/relay/channel/vertex"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChatReasoningEffortLog(t *testing.T) {
	gin.SetMode(gin.TestMode)
	settings := model_setting.GetGlobalSettings()
	original := settings.PassThroughRequestEnabled
	t.Cleanup(func() { settings.PassThroughRequestEnabled = original })
	settings.PassThroughRequestEnabled = false

	for _, effort := range []string{"high", "none", ""} {
		t.Run("effort="+effort, func(t *testing.T) {
			var request dto.GeneralOpenAIRequest
			require.NoError(t, common.UnmarshalJsonStr(`{"model":"deepseek-v4.1-flash","messages":[{"role":"user","content":"Hello"}],"reasoning_effort":"high","stream":false}`, &request))
			request.ReasoningEffort = effort
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			common.SetContextKey(c, constant.ContextKeyOriginalModel, request.Model)
			common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeSub2API)
			common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{})
			info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, &request, nil)
			require.NoError(t, err)

			// A previous attempt's converted effort must not leak into this log.
			info.SetReasoningEffort("low")
			info.ReasoningConversion = &dto.ReasoningConversionState{Effort: "low"}
			info.InitChannelMeta(c)
			assert.Nil(t, info.ReasoningConversion)
			adaptor := &Adaptor{}
			adaptor.Init(info)
			converted, err := adaptor.ConvertOpenAIRequest(c, info, &request)
			require.NoError(t, err)
			encoded, err := common.Marshal(converted)
			require.NoError(t, err)
			var outbound dto.GeneralOpenAIRequest
			require.NoError(t, common.Unmarshal(encoded, &outbound))
			assert.Equal(t, effort, outbound.ReasoningEffort)

			other := service.GenerateTextOtherInfo(c, info, 1, 1, 1, 0, 0, 0, 1)
			var stored map[string]any
			require.NoError(t, common.UnmarshalJsonStr(other.JSONString(), &stored))
			if effort == "" {
				assert.NotContains(t, stored, "reasoning_effort")
			} else {
				assert.Equal(t, effort, stored["reasoning_effort"])
			}
			assert.Equal(t, effort, request.ReasoningEffort)
		})
	}
}

func TestSetupRequestHeaderPropagatesNewAPIRequestID(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	c.Set(common.RequestIdKey, "new-api-request-id")
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ApiKey: "secret"}}
	header := make(http.Header)

	require.NoError(t, (&Adaptor{}).SetupRequestHeader(c, &header, info))
	assert.Equal(t, "new-api-request-id", header.Get("X-Request-ID"))
}

func TestGetRequestURLAlphaSearch(t *testing.T) {
	adaptor := &Adaptor{}
	info := &relaycommon.RelayInfo{
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:    constant.ChannelTypeSub2API,
			ChannelBaseUrl: "https://sub2api.example",
		},
		RequestURLPath: "/v1/alpha/search",
		RelayMode:      relayconstant.RelayModeAlphaSearch,
	}

	url, err := adaptor.GetRequestURL(info)
	require.NoError(t, err)
	assert.Equal(t, "https://sub2api.example/v1/alpha/search", url)
}

func TestAdaptorInheritsNewAPIResponsesCompactSupport(t *testing.T) {
	adaptor := &Adaptor{}
	info := &relaycommon.RelayInfo{
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:    constant.ChannelTypeSub2API,
			ChannelBaseUrl: "https://sub2api.example",
		},
		RequestURLPath: "/v1/responses/compact",
		RelayMode:      relayconstant.RelayModeResponsesCompact,
	}

	url, err := adaptor.GetRequestURL(info)

	require.NoError(t, err)
	assert.Equal(t, "https://sub2api.example/v1/responses/compact", url)
	assert.Equal(t, "sub2api", adaptor.GetChannelName())
	assert.Empty(t, adaptor.GetModelList())
}

func TestAdaptorAppliesResponsesMessageFilterConfiguredForChannel(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 3
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	info := &relaycommon.RelayInfo{
		RelayMode: relayconstant.RelayModeResponses, RelayFormat: types.RelayFormatOpenAIResponses,
		IsStream: true, StartTime: time.Now(),
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:          constant.ChannelTypeSub2API,
			UpstreamModelName:    "gpt-6.2-sol",
			ChannelOtherSettings: dto.ChannelOtherSettings{FilterBlankResponsesMessages: true},
		},
	}
	adaptor := &Adaptor{}
	adaptor.Init(info)
	sse := `data: {"type":"response.output_item.added","output_index":0,"item":{"type":"message","role":"assistant","id":"msg_ack_ack_1","content":[]}}

data: {"type":"response.output_item.done","output_index":0,"item":{"type":"message","role":"assistant","id":"msg_ack_ack_1","status":"completed","content":[{"type":"output_text","text":" "}]}}

data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}}

`
	usage, apiErr := adaptor.DoResponse(c, &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(sse))}, info)
	require.Nil(t, apiErr)
	require.Equal(t, 3, usage.(*dto.Usage).TotalTokens)
	require.NotContains(t, recorder.Body.String(), "msg_ack_ack_1")
	require.NotContains(t, recorder.Body.String(), "event: keepalive")
	require.Contains(t, recorder.Body.String(), "event: response.completed")
}

func TestConvertClaudeRequestPreservesAdaptiveThinkingForCompatibleModel(t *testing.T) {
	adaptor := &Adaptor{}
	maxTokens := uint(8192)
	temperature := 0.2
	topP := 0.99
	request := &dto.ClaudeRequest{
		Model:        "gpt-5.6-sol",
		MaxTokens:    &maxTokens,
		Temperature:  &temperature,
		TopP:         &topP,
		Thinking:     &dto.Thinking{Type: "adaptive", Display: "summarized"},
		OutputConfig: json.RawMessage(`{"effort":"xhigh","provider_option":true}`),
		Messages: []dto.ClaudeMessage{
			{Role: "user", Content: "hello"},
		},
	}
	info := &relaycommon.RelayInfo{
		OriginModelName: "gpt-5.6-sol",
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType: constant.ChannelTypeSub2API,
		},
	}

	converted, err := adaptor.ConvertClaudeRequest(nil, info, request)

	require.NoError(t, err)
	assert.Same(t, request, converted)
	require.NotNil(t, request.Thinking)
	assert.Equal(t, "adaptive", request.Thinking.Type)
	assert.Equal(t, "summarized", request.Thinking.Display)
	assert.JSONEq(t, `{"effort":"xhigh","provider_option":true}`, string(request.OutputConfig))
	assert.Same(t, &temperature, request.Temperature)
	assert.Same(t, &topP, request.TopP)
	assert.Equal(t, "xhigh", info.ReasoningEffort)
	assert.Equal(t, "gpt-5.6-sol", info.UpstreamModelName)
}

func TestGeminiGetRequestURLRebuildsCanonicalPath(t *testing.T) {
	tests := []struct {
		name    string
		info    *relaycommon.RelayInfo
		wantURL string
		wantErr bool
	}{
		{
			name: "rebuilds generateContent with mapped upstream model and drops traversal and key query",
			info: &relaycommon.RelayInfo{
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:       constant.ChannelTypeNewAPI,
					ChannelBaseUrl:    "https://upstream.example",
					UpstreamModelName: "gemini-2.5-flash-mapped",
				},
				OriginModelName: "gemini-2.5-flash",
				RelayFormat:     types.RelayFormatGemini,
				RelayMode:       relayconstant.RelayModeGemini,
				RequestURLPath:  "/v1beta/models/gemini-2.5-flash:generateContent/../gemini-2.5-pro:generateContent?key=sk-client-secret",
			},
			wantURL: "https://upstream.example/v1beta/models/gemini-2.5-flash-mapped:generateContent",
		},
		{
			name: "rebuilds canonical URL for slash-namespaced vendor/model mapping",
			info: &relaycommon.RelayInfo{
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:       constant.ChannelTypeNewAPI,
					ChannelBaseUrl:    "https://upstream.example",
					UpstreamModelName: "google/gemini-2.5-flash-mapped",
				},
				OriginModelName: "google/gemini-2.5-flash",
				RelayFormat:     types.RelayFormatGemini,
				RelayMode:       relayconstant.RelayModeGemini,
				RequestURLPath:  "/v1beta/models/google/gemini-2.5-flash:generateContent?key=sk-client-secret",
			},
			wantURL: "https://upstream.example/v1beta/models/google/gemini-2.5-flash-mapped:generateContent",
		},
		{
			name: "preserves v1 version and adds alt=sse for streaming",
			info: &relaycommon.RelayInfo{
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:       constant.ChannelTypeSub2API,
					ChannelBaseUrl:    "https://sub2api.example",
					UpstreamModelName: "gemini-2.5-pro",
				},
				RelayFormat:    types.RelayFormatGemini,
				RelayMode:      relayconstant.RelayModeGemini,
				IsStream:       true,
				RequestURLPath: "/v1/models/gemini-2.5-pro:streamGenerateContent?key=sk-client-secret",
			},
			wantURL: "https://sub2api.example/v1/models/gemini-2.5-pro:streamGenerateContent?alt=sse",
		},
		{
			name: "preserves decoded v1 version when fixed prefix contains percent-encoded characters",
			info: &relaycommon.RelayInfo{
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:       constant.ChannelTypeSub2API,
					ChannelBaseUrl:    "https://sub2api.example",
					UpstreamModelName: "gemini-2.5-pro",
				},
				RelayFormat:    types.RelayFormatGemini,
				RelayMode:      relayconstant.RelayModeGemini,
				IsStream:       true,
				RequestURLPath: "/%761/models/gemini-2.5-pro:streamGenerateContent?key=sk-client-secret",
			},
			wantURL: "https://sub2api.example/v1/models/gemini-2.5-pro:streamGenerateContent?alt=sse",
		},
		{
			name: "rebuilds embedContent from validated embedding request",
			info: &relaycommon.RelayInfo{
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:       constant.ChannelTypeNewAPI,
					ChannelBaseUrl:    "https://upstream.example",
					UpstreamModelName: "gemini-embedding-001",
				},
				RelayFormat:    types.RelayFormatGemini,
				RelayMode:      relayconstant.RelayModeGemini,
				Request:        &dto.GeminiEmbeddingRequest{},
				RequestURLPath: "/v1beta/models/alias:embedContent?key=sk-secret",
			},
			wantURL: "https://upstream.example/v1beta/models/gemini-embedding-001:embedContent",
		},
		{
			name: "rebuilds batchEmbedContents from validated batch embedding request",
			info: &relaycommon.RelayInfo{
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:       constant.ChannelTypeSub2API,
					ChannelBaseUrl:    "https://sub2api.example",
					UpstreamModelName: "text-embedding-004",
				},
				RelayFormat:            types.RelayFormatGemini,
				RelayMode:              relayconstant.RelayModeGemini,
				Request:                &dto.GeminiBatchEmbeddingRequest{},
				IsGeminiBatchEmbedding: true,
				RequestURLPath:         "/v1beta/models/alias:batchEmbedContents",
			},
			wantURL: "https://sub2api.example/v1beta/models/text-embedding-004:batchEmbedContents",
		},
		{
			name: "rejects traversal in upstream model name",
			info: &relaycommon.RelayInfo{
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:       constant.ChannelTypeNewAPI,
					ChannelBaseUrl:    "https://upstream.example",
					UpstreamModelName: "../expensive-model",
				},
				RelayFormat:    types.RelayFormatGemini,
				RelayMode:      relayconstant.RelayModeGemini,
				RequestURLPath: "/v1beta/models/gemini-2.5-flash:generateContent",
			},
			wantErr: true,
		},
		{
			name: "rejects wildcard fragment traversal in upstream model name",
			info: &relaycommon.RelayInfo{
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:       constant.ChannelTypeNewAPI,
					ChannelBaseUrl:    "https://upstream.example",
					UpstreamModelName: "gpt-4-gizmo-/../gemini-2.5-pro:generateContent#",
				},
				RelayFormat:    types.RelayFormatGemini,
				RelayMode:      relayconstant.RelayModeGemini,
				RequestURLPath: "/v1beta/models/gemini-2.5-flash:generateContent",
			},
			wantErr: true,
		},
	}

	adaptors := []struct {
		name string
		get  func(*relaycommon.RelayInfo) (string, error)
	}{
		{name: "newapi", get: (&newapi.Adaptor{}).GetRequestURL},
		{name: "sub2api", get: (&Adaptor{}).GetRequestURL},
	}

	for _, adaptor := range adaptors {
		for _, tt := range tests {
			t.Run(adaptor.name+"/"+tt.name, func(t *testing.T) {
				got, err := adaptor.get(tt.info)
				if tt.wantErr {
					require.Error(t, err)
					return
				}
				require.NoError(t, err)
				assert.Equal(t, tt.wantURL, got)
			})
		}
	}
}

func TestAdaptorsValidateUpstreamModelPathAndSanitizeToString(t *testing.T) {
	const badModel = "gpt-4-gizmo-/../gemini-2.5-pro:generateContent#"

	t.Run("gemini", func(t *testing.T) {
		got, err := (&gemini.Adaptor{}).GetRequestURL(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelBaseUrl:    "https://generativelanguage.googleapis.com",
				UpstreamModelName: "google/gemini-2.5-flash",
			},
			RelayMode: relayconstant.RelayModeGemini,
		})
		require.NoError(t, err)
		assert.Equal(t, "https://generativelanguage.googleapis.com/v1beta/models/google/gemini-2.5-flash:generateContent", got)

		_, err = (&gemini.Adaptor{}).GetRequestURL(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelBaseUrl:    "https://generativelanguage.googleapis.com",
				UpstreamModelName: badModel,
			},
			RelayMode: relayconstant.RelayModeGemini,
		})
		require.Error(t, err)
	})

	t.Run("vertex", func(t *testing.T) {
		va := &vertex.Adaptor{RequestMode: vertex.RequestModeGemini}
		_, err := va.GetRequestURL(&relaycommon.RelayInfo{
			OriginModelName: "gemini-2.5-flash",
			ChannelMeta: &relaycommon.ChannelMeta{
				ApiVersion:        `{"default":"global"}`,
				ApiKey:            "k",
				UpstreamModelName: badModel,
				ChannelOtherSettings: dto.ChannelOtherSettings{
					VertexKeyType: dto.VertexKeyTypeAPIKey,
				},
			},
		})
		require.Error(t, err)
	})

	t.Run("cloudflare", func(t *testing.T) {
		got, err := (&cloudflare.Adaptor{}).GetRequestURL(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelBaseUrl:    "https://api.cloudflare.com",
				ApiVersion:        "acct",
				UpstreamModelName: "@cf/meta/llama-3.1-8b-instruct",
			},
			RelayMode: relayconstant.RelayModeCompletions,
		})
		require.NoError(t, err)
		assert.Equal(t, "https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/meta/llama-3.1-8b-instruct", got)

		_, err = (&cloudflare.Adaptor{}).GetRequestURL(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelBaseUrl:    "https://api.cloudflare.com",
				ApiVersion:        "acct",
				UpstreamModelName: badModel,
			},
			RelayMode: relayconstant.RelayModeCompletions,
		})
		require.Error(t, err)
	})

	t.Run("replicate", func(t *testing.T) {
		gin.SetMode(gin.TestMode)
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)

		okInfo := &relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "black-forest-labs/flux-1.1-pro"},
		}
		_, err := (&replicate.Adaptor{}).ConvertImageRequest(c, okInfo, dto.ImageRequest{Prompt: "hi"})
		require.NoError(t, err)
		assert.Equal(t, "/v1/models/black-forest-labs/flux-1.1-pro/predictions", okInfo.RequestURLPath)

		badInfo := &relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: badModel},
		}
		_, err = (&replicate.Adaptor{}).ConvertImageRequest(c, badInfo, dto.ImageRequest{Prompt: "hi"})
		require.Error(t, err)
	})

	t.Run("baidu", func(t *testing.T) {
		_, err := (&baidu.Adaptor{}).GetRequestURL(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelBaseUrl:    "https://aip.baidubce.com",
				UpstreamModelName: badModel,
			},
		})
		require.Error(t, err)
	})

	t.Run("azure", func(t *testing.T) {
		got, err := (&openai.Adaptor{}).GetRequestURL(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelType:       constant.ChannelTypeAzure,
				ChannelBaseUrl:    "https://az.example",
				UpstreamModelName: "gpt-4o",
				ChannelCreateTime: constant.AzureNoRemoveDotTime + 1,
			},
			RequestURLPath: "/v1/chat/completions",
		})
		require.NoError(t, err)
		assert.Contains(t, got, "/openai/deployments/gpt-4o/chat/completions")

		_, err = (&openai.Adaptor{}).GetRequestURL(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelType:       constant.ChannelTypeAzure,
				ChannelBaseUrl:    "https://az.example",
				UpstreamModelName: badModel,
				ChannelCreateTime: constant.AzureNoRemoveDotTime + 1,
			},
			RequestURLPath: "/v1/chat/completions",
		})
		require.Error(t, err)
	})

	t.Run("relay_info_to_string_sanitizes_key_query", func(t *testing.T) {
		info := &relaycommon.RelayInfo{
			RequestURLPath: "/v1/chat/completions?key=sk-secret&alt=sse",
		}
		got := info.ToString()
		assert.NotContains(t, got, "sk-secret")
		assert.Contains(t, got, "masked")
	})
}
