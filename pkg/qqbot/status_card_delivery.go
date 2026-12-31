package qqbot

import (
	"bytes"
	"fmt"
	"image/png"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/pkg/cachex"
	"github.com/go-redis/redis/v8"
	"github.com/samber/hot"
)

const (
	StatusCardPath     = "/api/qqbot/cards/"
	statusCardFilename = "status.png"
)

var statusCardName = regexp.MustCompile(`^[0-9a-f]{32}\.png$`)

type statusCardStore struct {
	images *cachex.HybridCache[string]
}

func newStatusCardStore(client *redis.Client) *statusCardStore {
	return &statusCardStore{images: cachex.NewHybridCache(cachex.HybridCacheConfig[string]{
		Namespace:  "qqbot:cards:v1",
		Redis:      client,
		RedisCodec: cachex.StringCodec{},
		Memory: func() *hot.HotCache[string, string] {
			return hot.NewHotCache[string, string](hot.LRU, 64).Build()
		},
	})}
}

// QQ fetches Markdown images by HTTPS. Only publish locally rendered public
// status snapshots, never the caption, conversation, or an incoming attachment.
func (store *statusCardStore) markdown(mention string, msg botMessage) string {
	if store == nil || mention == "" || msg.filename != statusCardFilename || len(msg.image) == 0 || len(msg.image) > 1<<20 {
		return ""
	}
	base := siteBaseURL()
	if base == "" || strings.ContainsAny(base, "()<>\\ \t\r\n") {
		return ""
	}
	size, err := png.DecodeConfig(bytes.NewReader(msg.image))
	if err != nil {
		return ""
	}
	key := common.GetUUID() + ".png"
	image := fmt.Sprintf("![%s #%dpx #%dpx](%s%s%s)", botText(i18n.MsgQQBotChannelStatusHeading), size.Width, size.Height, base, StatusCardPath, key)
	lines := []string{mention, image}
	for line := range strings.SplitSeq(msg.caption, "\n") {
		if line == "" {
			continue
		}
		if line != base+"/site-status" {
			line = markdownEscape.Replace(line)
			line = strings.ReplaceAll(strings.ReplaceAll(line, "<", "＜"), ">", "＞")
		}
		lines = append(lines, line)
	}
	content := strings.Join(lines, "\n")
	if utf8.RuneCountInString(content) > qqTextLimit || store.images.SetWithTTL(key, string(msg.image), 2*time.Minute) != nil {
		return ""
	}
	return content
}

func (r *Runtime) ServeStatusCard(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	key, ok := strings.CutPrefix(req.URL.Path, StatusCardPath)
	if !ok || !statusCardName.MatchString(key) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	data, found, err := r.cards.images.Get(key)
	if err != nil || !found {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	if req.Method != http.MethodHead {
		_, _ = io.WriteString(w, data)
	}
}
