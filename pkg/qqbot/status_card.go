package qqbot

import (
	"bytes"
	_ "embed"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"strconv"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/i18n"
	"golang.org/x/image/font"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
)

// Noto Sans SC, ASCII and common Chinese characters (SIL OFL, see fonts/OFL.txt).
//
//go:embed fonts/NotoSansSC-subset.ttf
var cardFontBytes []byte

var cardFont = sync.OnceValues(func() (*opentype.Font, error) {
	return opentype.Parse(cardFontBytes)
})

var (
	cardInk   = color.RGBA{25, 53, 50, 255}
	cardMuted = color.RGBA{102, 122, 125, 255}
	cardLine  = color.RGBA{226, 233, 231, 255}
	cardGreen = color.RGBA{36, 163, 144, 255}
	cardGold  = color.RGBA{246, 187, 64, 255}
	cardRed   = color.RGBA{218, 100, 84, 255}
)

func renderStatusCard(now time.Time, rows []statusGroup) ([]byte, error) {
	f, err := cardFont()
	if err != nil {
		return nil, err
	}
	// Faces hold mutable glyph buffers and must not be shared between jobs.
	var faces [3]font.Face
	for i, size := range []float64{36, 28, 20} {
		face, err := opentype.NewFace(f, &opentype.FaceOptions{Size: size, DPI: 72})
		if err != nil {
			return nil, err
		}
		defer face.Close()
		faces[i] = face
	}
	title, body, small := faces[0], faces[1], faces[2]

	const width, padding, rowHeight = 1280, 52, 112
	active := 0
	for _, row := range rows {
		if row.stats.HasData {
			active++
		}
	}
	height := 134 + active*rowHeight + 28
	if inactive := len(rows) - active; inactive > 0 {
		height += 66 + ((inactive+1)/2)*86
	}
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{255, 253, 248, 255}), image.Point{}, draw.Src)
	text := func(face font.Face, x, y int, ink color.RGBA, s string) {
		d := font.Drawer{Dst: img, Src: image.NewUniform(ink), Face: face, Dot: fixed.P(x, y)}
		d.DrawString(s)
	}
	right := func(face font.Face, x, y int, ink color.RGBA, s string) {
		text(face, x-font.MeasureString(face, s).Ceil(), y, ink, s)
	}
	text(title, padding, 68, cardInk, botText(i18n.MsgQQBotChannelStatusHeading))
	right(small, width-padding, 57, cardMuted, now.In(time.FixedZone("CST", 8*3600)).Format("2006-01-02 15:04:05")+"  UTC+8")
	if active > 0 {
		text(small, padding, 110, cardMuted, botText(i18n.MsgQQBotStatusRecent)+"  →")
		for _, legend := range []struct {
			x     int
			label string
			ink   color.RGBA
		}{
			{875, i18n.MsgQQBotStatusSuccess, cardGreen}, {980, i18n.MsgQQBotStatusSlow, cardGold}, {1155, i18n.MsgQQBotStatusFailure, cardRed},
		} {
			roundBar(img, legend.x, 91, 10, 20, legend.ink)
			text(small, legend.x+18, 109, cardMuted, botText(legend.label))
		}
	}
	draw.Draw(img, image.Rect(padding, 133, width-padding, 135), image.NewUniform(cardLine), image.Point{}, draw.Src)
	y := 135
	for _, row := range rows {
		if !row.stats.HasData {
			continue
		}
		text(body, padding, y+50, cardInk, cardLabel(body, row.name, 342))
		text(small, padding, y+84, cardMuted, cardLabel(small, row.detail, 342))
		drawRequestHistory(img, 420, y+41, 548, 32, row.samples)
		rate := row.stats.SuccessRate
		right(body, 1100, y+50, cardInk, strconv.FormatFloat(rate, 'f', 1, 64)+"%")
		right(small, 1100, y+84, cardMuted, botText(i18n.MsgQQBotStatusRequests, map[string]any{"Count": row.stats.RequestCount}))
		label, ink := i18n.MsgQQBotStatusNormal, cardGreen
		if rate < 95 {
			label, ink = i18n.MsgQQBotStatusAbnormal, cardRed
		} else if rate < 99 {
			label, ink = i18n.MsgQQBotStatusUnstable, cardGold
		}
		roundBar(img, 1145, y+50, 14, 14, ink)
		text(small, 1172, y+65, cardInk, botText(label))
		y += rowHeight
	}
	if active < len(rows) {
		if active > 0 {
			draw.Draw(img, image.Rect(padding, y, width-padding, y+2), image.NewUniform(cardLine), image.Point{}, draw.Src)
		}
		roundBar(img, padding, y+29, 14, 14, cardMuted)
		text(body, padding+26, y+46, cardMuted, botText(i18n.MsgQQBotNoChannelSamples))
		y += 66
		i := 0
		for _, row := range rows {
			if row.stats.HasData {
				continue
			}
			x, top := padding+i%2*604, y+i/2*86
			text(body, x, top+31, cardInk, cardLabel(body, row.name, 555))
			text(small, x, top+62, cardMuted, cardLabel(small, row.detail, 555))
			i++
		}
	}
	var buf bytes.Buffer
	err = png.Encode(&buf, img)
	return buf.Bytes(), err
}

func cardLabel(face font.Face, s string, width int) string {
	if font.MeasureString(face, s).Ceil() <= width {
		return s
	}
	left := fixed.I(width) - font.MeasureString(face, "…")
	for i, r := range s {
		advance, _ := face.GlyphAdvance(r)
		left -= advance
		if left < 0 {
			return s[:i] + "…"
		}
	}
	return s
}

func roundBar(img *image.RGBA, x, y, w, h int, ink color.RGBA) {
	r := min(w, h) / 2
	fill := image.NewUniform(ink)
	for i := range h {
		d := max(0, r-min(i, h-1-i))
		inset := r - int(math.Round(math.Sqrt(float64(r*r)-math.Pow(float64(d)-0.5, 2))))
		draw.Draw(img, image.Rect(x+inset, y+i, x+w-inset, y+i+1), fill, image.Point{}, draw.Src)
	}
}

func drawRequestHistory(img *image.RGBA, x, y, w, h int, samples []statusSample) {
	roundBar(img, x, y, w, h, cardLine)
	if len(samples) == 0 {
		return
	}
	// The public monitor returns one entry per request, oldest first.
	for i, s := range samples {
		ink := cardGreen
		if s.Status == 0 {
			ink = cardRed
		} else if s.Ping >= 10000 {
			ink = cardGold
		}
		start, end := x+i*w/len(samples), x+(i+1)*w/len(samples)
		for col := start; col < end; col++ {
			for row := y; row < y+h; row++ {
				if img.RGBAAt(col, row) == cardLine {
					img.SetRGBA(col, row, ink)
				}
			}
		}
	}
}
