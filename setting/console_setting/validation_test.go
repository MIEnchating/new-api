package console_setting

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/QuantumNous/new-api/common"
)

func TestAnnouncementMetadata(t *testing.T) {
	legacy := map[string]any{"content": "Existing", "publishDate": "2026-06-13T09:47:47Z", "type": "warning"}
	uncategorized := map[string]any{"content": "Update", "publishDate": "2026-06-25T04:06:52Z", "category": ""}
	item := map[string]any{"content": "**New**", "publishDate": "2026-12-11T09:47:47Z", "title": "News", "category": "测试", "pinned": true, "autoPopup": true}
	data, err := common.Marshal([]map[string]any{legacy, uncategorized, item})
	require.NoError(t, err)
	require.NoError(t, ValidateConsoleSettings(string(data), "Announcements"))
	settings := GetConsoleSetting()
	previous := settings.Announcements
	t.Cleanup(func() { settings.Announcements = previous })
	settings.Announcements = string(data)
	assert.Equal(t, []map[string]any{item, uncategorized, legacy}, GetAnnouncements())

	for _, tt := range []struct {
		key   string
		value any
	}{
		{"category", strings.Repeat("a", 51)}, {"category", 42}, {"autoPopup", "false"}, {"pinned", "true"}, {"title", false}, {"title", strings.Repeat("a", 101)},
	} {
		legacy[tt.key] = tt.value
		data, err := common.Marshal([]map[string]any{legacy})
		require.NoError(t, err)
		assert.Error(t, ValidateConsoleSettings(string(data), "Announcements"), "invalid %s: %v", tt.key, tt.value)
		delete(legacy, tt.key)
	}
}
