package types

import (
	"errors"
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestHideErrorMessagePreservesInternalError(t *testing.T) {
	original := errors.New("dial tcp: connection reset by peer")
	inner := NewError(original, ErrorCodeDoRequestFailed, ErrOptionWithHideErrMsg("upstream error: do request failed"))
	err := NewOpenAIError(fmt.Errorf("do request failed: %w", inner), ErrorCodeDoRequestFailed, http.StatusInternalServerError)

	require.EqualError(t, err, "upstream error: do request failed")
	require.ErrorIs(t, err.InternalError(), original)

	err.ExposeOriginalErrorForResponse()
	require.EqualError(t, err, original.Error())
	require.Equal(t, "Network connection failed or server not responding", err.ToOpenAIError().Message)
	require.Equal(t, "Network connection failed or server not responding", err.ToClaudeError().Message)

	domain := NewError(errors.New("model is unavailable"), ErrorCodeBadResponse, ErrOptionWithHideErrMsg("upstream error"))
	domain.ExposeOriginalErrorForResponse()
	require.Equal(t, "model is unavailable", domain.ToOpenAIError().Message)

	configured := NewError(errors.New("model unavailable at https://provider.example/v1"), ErrorCodeBadResponse)
	configured.DisableResponseMasking()
	require.Equal(t, configured.Error(), configured.ToOpenAIError("https://provider.example").Message)
	require.NotContains(t, configured.MaskSensitiveError("https://provider.example"), "provider.example")
}
