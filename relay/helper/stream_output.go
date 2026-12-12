package helper

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

// Only generated content starts TTFT. The scanner still forwards every event.
func HasClaudeOutput(data string) bool {
	var event dto.ClaudeResponse
	if common.UnmarshalJsonStr(data, &event) != nil {
		return false
	}
	block := event.ContentBlock
	if event.Type == "content_block_delta" {
		block = event.Delta
	}
	if block == nil {
		return event.Completion != ""
	}
	return (block.Text != nil && *block.Text != "") ||
		(block.Thinking != nil && *block.Thinking != "") ||
		(block.PartialJson != nil && *block.PartialJson != "") ||
		block.Name != "" || block.Data != ""
}

func HasGeminiOutput(data string) bool {
	var event dto.GeminiChatResponse
	if common.UnmarshalJsonStr(data, &event) != nil {
		return false
	}
	for _, candidate := range event.Candidates {
		for _, part := range candidate.Content.Parts {
			if part.Text != "" || (part.FunctionCall != nil && part.FunctionCall.FunctionName != "") ||
				(part.InlineData != nil && part.InlineData.Data != "") || part.ExecutableCode != nil {
				return true
			}
		}
	}
	return false
}

func HasResponsesOutput(data string) bool {
	var event dto.ResponsesStreamResponse
	return common.UnmarshalJsonStr(data, &event) == nil && ResponsesEventHasOutput(&event)
}

func ResponsesEventHasOutput(event *dto.ResponsesStreamResponse) bool {
	if strings.HasSuffix(event.Type, ".delta") && event.Delta != "" {
		return true
	}
	if event.Type == "response.output_text.done" && event.Text != nil && *event.Text != "" {
		return true
	}
	return event.Item != nil && (event.Item.Name != "" || event.Item.Result != "")
}
