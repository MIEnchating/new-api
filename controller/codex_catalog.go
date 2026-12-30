package controller

import (
	"net/http"
	"regexp"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

var imageGeneratorID = regexp.MustCompile(`(?i)(^|[/:._-])(chatgpt-image|imagen|flux|seedream|stable-diffusion|stable-image|sdxl|nano-banana|recraft|ideogram|midjourney|grok-imagine-image|gemini-[\w.-]*image)($|[/:._-])`)
var nonChatID = regexp.MustCompile(`(?i)(^|[/:._-])(embedding[s]?|rerank(er)?|whisper|tts|sora|seedance|veo|transcribe|realtime)($|[/:._-])`)

// CC Switch uses the first endpoint as the primary type. Keep name-based
// detection for older servers and channels without endpoint metadata.
func importModelKind(id string, endpoints []constant.EndpointType) string {
	if len(endpoints) > 0 {
		switch endpoints[0] {
		case constant.EndpointTypeImageGeneration:
			return "image"
		case constant.EndpointTypeEmbeddings, constant.EndpointTypeJinaRerank, constant.EndpointTypeOpenAIVideo,
			constant.EndpointTypeDeepSeekToolsSearch, constant.EndpointTypeDeepSeekToolsFetch, constant.EndpointTypeOpenAIAlphaSearch:
			return "other"
		case constant.EndpointTypeOpenAIResponse, constant.EndpointTypeOpenAI, constant.EndpointTypeAnthropic, constant.EndpointTypeGemini:
			return "chat"
		}
	}
	if common.IsImageGenerationModel(id) || imageGeneratorID.MatchString(id) {
		return "image"
	}
	if nonChatID.MatchString(id) {
		return "other"
	}
	return "chat"
}

// Known capabilities from openai/codex models-manager/models.json (24f95b8).
// Model availability always comes from the key, never from this table.
type codexProfile struct {
	name            string
	window, maximum int
	effort          string
	levels          int
	hidden          bool
}

var codexProfiles = map[string]codexProfile{
	"gpt-6.3-astra":            {"GPT-6.3-Astra", 272000, 872000, "low", 7, false},
	"gpt-6.2-sol":              {"GPT-6.2-Sol", 500000, 872000, "low", 6, false},
	"gpt-6.2-astra":            {"GPT-6.2-Astra", 272000, 872000, "low", 6, false},
	"gpt-6-astra":              {"GPT-6-Astra", 272000, 872000, "low", 6, false},
	"gpt-6.1-sol":              {"GPT-6.1-Sol", 500000, 872000, "low", 6, false},
	"gpt-6.1-terra":            {"GPT-6.1 Terra", 500000, 872000, "low", 6, false},
	"gpt-6-sol":                {"GPT-6-Sol", 272000, 872000, "medium", 6, false},
	"gpt-6-luna":               {"GPT-6-Luna", 272000, 872000, "medium", 5, false},
	"gpt-5.6-sol":              {"GPT-5.6-Sol", 272000, 872000, "low", 6, false},
	"gpt-5.6-terra":            {"GPT-5.6-Terra", 272000, 872000, "medium", 6, false},
	"gpt-5.6-luna":             {"GPT-5.6-Luna", 272000, 872000, "medium", 5, false},
	"gpt-daybreak-blue-latest": {"Daybreak Blue", 272000, 872000, "low", 6, true},
	"gpt-daybreak-red-latest":  {"Daybreak Red", 372000, 372000, "medium", 6, true},
	"gpt-5.5":                  {"GPT-5.5", 272000, 272000, "medium", 4, false},
	"codex-auto-review":        {"Codex Auto Review", 272000, 872000, "medium", 5, true},
}

func codexCatalogEntry(id string, priority int) gin.H {
	entry := gin.H{
		"slug": id, "display_name": id, "visibility": "list", "priority": priority,
		"supported_in_api": true, "shell_type": "shell_command", "support_verbosity": false,
		"base_instructions":            "You are Codex, a coding assistant. Work with the user in the shared workspace.",
		"truncation_policy":            gin.H{"mode": "tokens", "limit": 10000},
		"experimental_supported_tools": []string{}, "input_modalities": []string{"text"},
		"supported_reasoning_levels": []gin.H{}, "supports_reasoning_summaries": false,
		"supports_parallel_tool_calls": true, "prefer_websockets": false,
	}
	name := strings.ToLower(id)
	if index := strings.LastIndexByte(name, '/'); index >= 0 {
		name = name[index+1:]
	}
	profile, known := codexProfiles[name]
	if !known {
		// Older GPT models have no current catalog record. Avoid inventing a
		// context window for aliases and third-party models.
		if strings.HasPrefix(name, "gpt-5") {
			profile = codexProfile{name: id, effort: "medium", levels: 3}
		} else {
			if strings.HasPrefix(name, "gpt-4o") || strings.HasPrefix(name, "gpt-4.1") || strings.Contains(name, "vision") {
				entry["input_modalities"] = []string{"text", "image"}
			}
			return entry
		}
	}
	if name == id {
		entry["display_name"] = profile.name
	}
	if profile.hidden {
		entry["visibility"] = "hide"
	}
	if profile.window > 0 {
		entry["context_window"] = profile.window
		entry["max_context_window"] = profile.maximum
	}
	entry["input_modalities"] = []string{"text", "image"}
	entry["default_reasoning_level"] = profile.effort
	entry["supports_reasoning_summaries"] = true
	entry["apply_patch_tool_type"] = "freeform"
	levels := make([]gin.H, 0, profile.levels)
	for _, effort := range []string{"low", "medium", "high", "xhigh", "max", "ultra", "persistent"}[:profile.levels] {
		levels = append(levels, gin.H{"effort": effort, "description": effort})
	}
	entry["supported_reasoning_levels"] = levels
	return entry
}

func ListCodexModels(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	names, _, err := visibleModelNames(c)
	if err != nil {
		message := "get user group failed"
		if err == errModelPricing {
			message = err.Error()
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"message": message, "type": "server_error"}})
		return
	}
	// Preferences are optional hints for already authorized IDs. They never
	// add models or alter server-side routing, permissions or billing.
	preferences := make(map[string]map[string]bool)
	for _, key := range []string{"fast", "lite", "direct", "code"} {
		preferences[key] = make(map[string]bool)
		for _, id := range c.QueryArray(key) {
			preferences[key][id] = true
		}
	}
	slices.Sort(names)
	items := make([]gin.H, 0, len(names))
	for _, id := range names {
		if strings.TrimSpace(id) == "" || importModelKind(id, model.GetModelSupportEndpointTypes(id)) != "chat" {
			continue
		}
		entry := codexCatalogEntry(id, len(items))
		if preferences["fast"][id] {
			entry["additional_speed_tiers"] = []string{"fast"}
			entry["service_tiers"] = []gin.H{{"id": "priority", "name": "Fast", "description": "Priority processing"}}
		}
		if preferences["lite"][id] {
			entry["use_responses_lite"] = true
		}
		if preferences["direct"][id] {
			entry["tool_mode"] = "direct"
		} else if preferences["code"][id] {
			entry["tool_mode"] = "code_mode_only"
		}
		items = append(items, entry)
	}
	c.JSON(http.StatusOK, gin.H{"models": items})
}
