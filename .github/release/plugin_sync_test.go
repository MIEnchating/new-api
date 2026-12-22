// Run from the repository root with a local checkout of new-api-plugins:
// PLUGIN_REPOSITORY=$(cd ../new-api-plugins && pwd) go test -count=1 ./.github/release
package release

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/plugins"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type indexedFile struct {
	Path   string `json:"path"`
	SHA256 string `json:"sha256"`
}

type version struct {
	indexedFile
	Version   string      `json:"version"`
	Changelog indexedFile `json:"changelog"`
}

type entry struct {
	Key      string      `json:"key"`
	Latest   string      `json:"latest"`
	Versions []version   `json:"versions"`
	Icon     indexedFile `json:"iconFile"`
}

func checkIndexedFile(t *testing.T, repo *os.Root, file indexedFile, wantPath string) []byte {
	t.Helper()
	require.Equal(t, wantPath, file.Path, "index.json path")
	data, err := repo.ReadFile(wantPath)
	require.NoError(t, err)
	require.NotEmpty(t, data, "%s is empty", wantPath)
	assert.Equal(t, fmt.Sprintf("%x", sha256.Sum256(data)), file.SHA256, "%s has a stale index.json digest", wantPath)
	return data
}

// The fork retains stricter usage parsing and documents its routing and
// timeout behavior. Pin both sides of each reviewed difference. Changes
// to either side require review, including a return to the vendor source.
var forkSources = map[string]struct{ upstream, local string }{
	"doubao": {
		"8db924578e2b6d9b36e22880d64b59fa74ab6652da65f24a763b6695698edbaf",
		"6bdc77420506a606a08c89e42ba3f8ad8e3a1bfc8aec9cb7c1ba827b583b5a63",
	},
	"kling": {
		"050cb857bea1b03141ab2053e7d963a679217f5b32af5032604f2d3ec6c72097",
		"945789a0fbae13de21edc92ba16851aa58d0a488f3ed40ba6781a50d6c22ae13",
	},
	"sora": {
		"0ffd66fdf389c7eff407dede145da9409b185c248e89e93e686c97ac3ba15c4e",
		"45a6530d3ebc0126eb580399946fc7b83c569ebf04e2f8a00c328770df12a962",
	},
	"vertex-ai": {
		"6efae5949e8f5ab8225c9a900c24d8daae34688c45505290a1d3dae3d7bb9257",
		"f5a347a6b3fbf7afa45f963ea244625bb60f55f74258d3212225355d558b4f44",
	},
	"vidu": {
		"55aedaea747f4da1032fafd8f38d0dfca711f4aae52c83a90f6fddf827f30c28",
		"1911396fb21b79803824f87e687caabb5d3d22133bdcdc66eadab61126f737b9",
	},
	"v1.md": {
		"f6076f2f9ffcca6958e0c152c48bf0be54fabb470305bcd5446d498955f6fb5a",
		"6163ae772a5fd2ed67e47420feb5dd67418d5a27abb8fbb65f1d6fa88abab9ec",
	},
}

func checkPublishedSource(t *testing.T, key string, source, published []byte) {
	t.Helper()
	local := fmt.Sprintf("%x", sha256.Sum256(source))
	remote := fmt.Sprintf("%x", sha256.Sum256(published))
	if pair, ok := forkSources[key]; ok {
		assert.Equal(t, pair.upstream, remote, "marketplace source changed for %s", key)
		assert.Equal(t, pair.local, local, "fork source changed for %s", key)
		return
	}
	assert.Equal(t, local, remote, "sync %s with the marketplace", key)
}

func TestPluginSync(t *testing.T) {
	dir := os.Getenv("PLUGIN_REPOSITORY")
	require.NotEmpty(t, dir, "set PLUGIN_REPOSITORY to the new-api-plugins checkout")
	repo, err := os.OpenRoot(dir)
	require.NoError(t, err)
	defer repo.Close()

	data, err := repo.ReadFile("index.json")
	require.NoError(t, err)
	var index struct {
		IndexVersion int     `json:"indexVersion"`
		Plugins      []entry `json:"plugins"`
	}
	require.NoError(t, common.Unmarshal(data, &index))
	require.Equal(t, 1, index.IndexVersion)
	byKey := make(map[string]entry, len(index.Plugins))
	for _, p := range index.Plugins {
		_, exists := byKey[p.Key]
		require.False(t, exists, "duplicate index key %q", p.Key)
		byKey[p.Key] = p
	}

	// The host compiled and registered the embedded modules at startup. Treat
	// the marketplace as data only. It also contains plugins we don't bundle.
	builtins := jsplugin.DefaultRegistry.Generation().Plugins()
	require.NotEmpty(t, builtins)
	for _, plugin := range builtins {
		key, want := plugin.Meta.Key, plugin.Meta.Version
		t.Run(key+"@"+want, func(t *testing.T) {
			p, ok := byKey[key]
			require.True(t, ok, "missing plugin %s in index.json", key)
			require.Equal(t, want, p.Latest, "marketplace latest must match the built-in version")
			var matches []version
			for _, v := range p.Versions {
				if v.Version == want {
					matches = append(matches, v)
				}
			}
			require.Len(t, matches, 1, "expected exactly one index entry for %s@%s", key, want)
			v := matches[0]
			base := path.Join("plugins/tasks", key)
			published := checkIndexedFile(t, repo, v.indexedFile, path.Join(base, want, "plugin.js"))
			source, err := plugins.Source(key)
			require.NoError(t, err)
			checkPublishedSource(t, key, []byte(source), published)
			checkIndexedFile(t, repo, v.Changelog, path.Join(base, want, "CHANGELOG.md"))

			if mediaType, icon, ok := plugins.Icon(key); ok {
				name := "icon.svg"
				if mediaType == "image/png" {
					name = "icon.png"
				}
				logo := checkIndexedFile(t, repo, p.Icon, path.Join(base, name))
				assert.Equal(t, sha256.Sum256(icon), sha256.Sum256(logo), "%s differs from the built-in icon", p.Icon.Path)
			}
		})
	}

	for _, name := range []string{"v1.md", "v1.d.ts", "v1.schema.json"} {
		t.Run(name, func(t *testing.T) {
			source, err := os.ReadFile(filepath.Join("..", "..", "pluginkit", name))
			require.NoError(t, err)
			published, err := repo.ReadFile(path.Join("docs/plugin-api", name))
			require.NoError(t, err)
			checkPublishedSource(t, name, source, published)
		})
	}
}
