package qqbot

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/i18n"
	"golang.org/x/image/font"
)

func renderStatusCard(now time.Time, rows []statusGroup) ([]byte, error) {
	faces, err := newCardFaces()
	if err != nil {
		return nil, err
	}
	defer faces.close()
	large, body, small := faces.emphasis, faces.body, faces.small
	const pad, left, right, top, gap = cardPad, cardLeft, cardRight, cardTop, cardGap
	const activeHeight = 178
	var inactive []statusGroup
	for _, row := range rows {
		if !row.stats.HasData {
			inactive = append(inactive, row)
		}
	}
	active := len(rows) - len(inactive)
	height := top + pad - gap + active*(activeHeight+gap)
	if active > 0 {
		height += 76
	}
	if len(inactive) > 0 {
		height += 100 + ((len(inactive)+1)/2)*108 + gap
	}
	summary := botText(i18n.MsgQQBotGroupCount, map[string]any{"Count": len(rows)})
	canvas := newCardCanvas(height, faces, now, botText(i18n.MsgQQBotChannelStatusHeading), summary)
	img := canvas.RGBA
	y := top
	if active > 0 {
		canvas.label(body, left-10, y+33, cardMuted, botText(i18n.MsgQQBotStatusRecent)+"  →", false)
		for _, legend := range []struct {
			x   int
			key string
			ink color.RGBA
		}{
			{575, i18n.MsgQQBotStatusSuccess, cardGreen}, {705, i18n.MsgQQBotStatusSlow, cardGold}, {917, i18n.MsgQQBotStatusFailure, cardRed},
		} {
			roundBar(img, legend.x, y+13, 18, 18, legend.ink)
			canvas.label(small, legend.x+28, y+32, cardMuted, botText(legend.key), false)
		}
		y += 76
	}
	for _, row := range rows {
		if !row.stats.HasData {
			continue
		}
		canvas.panel(image.Rect(pad, y, cardWidth-pad, y+activeHeight))
		rate := row.stats.SuccessRate
		key := i18n.MsgQQBotStatusNormal
		accent := cardGreen
		if rate < 95 {
			key, accent = i18n.MsgQQBotStatusAbnormal, cardRed
		} else if rate < 99 {
			key, accent = i18n.MsgQQBotStatusUnstable, cardGold
		}
		tint, ink := cardAccent(accent)
		name := cardLabel(large, row.name, 580)
		canvas.label(large, left, y+55, cardInk, name, true)
		badgeX := left + font.MeasureString(large, name).Ceil() + 22
		cardPanel(img, image.Rect(badgeX, y+15, badgeX+98, y+66), tint, 24)
		canvas.label(small, badgeX+22, y+50, ink, botText(key), true)
		percent := strconv.FormatFloat(rate, 'f', 1, 64) + "%"
		canvas.label(large, right-font.MeasureString(large, percent).Ceil(), y+55, ink, percent, true)
		requests := botText(i18n.MsgQQBotStatusRequests, map[string]any{"Count": row.stats.RequestCount})
		x := right - font.MeasureString(small, requests).Ceil()
		canvas.label(small, x, y+102, cardMuted, requests, false)
		canvas.label(small, left, y+102, cardMuted, cardLabel(small, row.detail, x-left-20), false)
		drawRequestHistory(img, left, y+127, right-left, 22, row.samples)
		y += activeHeight + gap
	}
	if len(inactive) > 0 {
		canvas.panel(image.Rect(pad, y, cardWidth-pad, height-pad))
		roundBar(img, left, y+42, 18, 18, cardMuted)
		canvas.label(body, left+34, y+62, cardMuted, botText(i18n.MsgQQBotNoChannelSamples), true)
		y += 88
		for i, row := range inactive {
			x, base := left+i%2*486, y+i/2*108
			if i%2 == 0 {
				draw.Draw(img, image.Rect(left, base, right, base+2), image.NewUniform(cardRule), image.Point{}, draw.Src)
			}
			canvas.label(body, x, base+45, cardInk, cardLabel(body, row.name, 450), true)
			canvas.label(small, x, base+84, cardMuted, cardLabel(small, row.detail, 450), false)
		}
	}
	var buf bytes.Buffer
	err = png.Encode(&buf, img)
	return buf.Bytes(), err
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
