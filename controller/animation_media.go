package controller

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image/jpeg"
	"io"
	"math"
	"mime/multipart"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

const maxAnimationVideoBytes = 250 << 20

// Limit concurrent multipart spools and transcodes independently of per-user limits.
var animationUploads = make(chan struct{}, 2)

var errAnimationMediaUnavailable = errors.New("gallery media processing unavailable")

// Both launchers isolate untrusted media. The image uses Landlock and seccomp
// because the container cannot create bubblewrap's nested namespaces.
func animationMediaTool(ctx context.Context, dir, tool string, args ...string) *exec.Cmd {
	limits := []string{"--as=2147483648", "--cpu=180", "--fsize=4194304", "--nproc=256", "--nofile=128", "--"}
	var sandbox []string
	if launcher := os.Getenv("ANIMATION_MEDIA_SANDBOX"); launcher != "" {
		sandbox = []string{launcher, tool}
	} else {
		sandbox = bubblewrapAnimationTool(dir, tool)
	}
	command := append(limits, sandbox...)
	command = append(command, "-v", "error", "-max_streams", "2")
	cmd := exec.CommandContext(ctx, "prlimit", append(command, args...)...)
	cmd.Dir = dir
	cmd.Env = []string{"PATH=/usr/bin:/bin", "OPENBLAS_NUM_THREADS=1"}
	return cmd
}

func bubblewrapAnimationTool(dir, tool string) []string {
	sandbox := []string{"bwrap",
		"--unshare-all", "--die-with-parent", "--new-session", "--cap-drop", "ALL",
		"--ro-bind", "/usr/lib", "/usr/lib", "--ro-bind-try", "/usr/lib64", "/usr/lib64",
		"--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--ro-bind-try", "/etc/alternatives", "/etc/alternatives",
		"--ro-bind", "/usr/bin/" + tool, "/tool", "--dev", "/dev", "--dir", "/job",
		"--chdir", "/job", "--ro-bind", filepath.Join(dir, "input"), "/job/input"}
	if tool == "ffmpeg" {
		for _, name := range []string{"hover.mp4", "cover.jpg"} {
			sandbox = append(sandbox, "--bind", filepath.Join(dir, name), "/job/"+name)
		}
	}
	return append(sandbox, "--", "/tool")
}

func runAnimationMediaTool(ctx context.Context, dir, tool string, args ...string) ([]byte, error) {
	out, err := animationMediaTool(ctx, dir, tool, args...).Output()
	if err == nil {
		return out, nil
	}
	// Output captures a bounded stderr excerpt. Never log arbitrary decoder
	// diagnostics, which can include bytes from the uploaded file.
	exit, ok := errors.AsType[*exec.ExitError](err)
	if !ok || exit.ExitCode() < 0 || exit.ExitCode() >= 125 ||
		bytes.HasPrefix(exit.Stderr, []byte("bwrap:")) || bytes.HasPrefix(exit.Stderr, []byte("prlimit:")) {
		return nil, fmt.Errorf("%w: %s: %w", errAnimationMediaUnavailable, tool, err)
	}
	return nil, err
}

type animationTrack struct {
	Codec      string `json:"codec_name"`
	Type       string `json:"codec_type"`
	Width      int    `json:"width"`
	Height     int    `json:"height"`
	Rate       string `json:"avg_frame_rate"`
	Channels   int    `json:"channels"`
	SampleRate string `json:"sample_rate"`
}

type animationMediaInfo struct {
	Video    animationTrack
	HasAudio bool
	Format   string
}

func probeAnimation(ctx context.Context, dir string) (animationMediaInfo, error) {
	var info animationMediaInfo
	var parsed struct {
		Streams []animationTrack `json:"streams"`
		Format  struct {
			Duration string `json:"duration"`
			Name     string `json:"format_name"`
		} `json:"format"`
	}
	data, err := runAnimationMediaTool(ctx, dir, "ffprobe", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm", "-show_entries", "stream=codec_type,codec_name,width,height,avg_frame_rate,channels,sample_rate:format=duration,format_name", "-of", "json", "input")
	if err != nil {
		return info, fmt.Errorf("probe input: %w", err)
	}
	if err = common.Unmarshal(data, &parsed); err != nil {
		return info, err
	}
	duration, err := strconv.ParseFloat(parsed.Format.Duration, 64)
	// Streaming WebM from MediaRecorder can omit the segment duration.
	// Scan only video timestamps, bounded by the 120 s / 60 fps limit.
	if parsed.Format.Duration == "" && parsed.Format.Name == "matroska,webm" {
		packets, probeErr := runAnimationMediaTool(ctx, dir, "ffprobe", "-protocol_whitelist", "file", "-format_whitelist", "matroska,webm",
			"-select_streams", "v:0", "-read_intervals", "%+#7300", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", "input")
		if probeErr != nil {
			return info, probeErr
		}
		err = nil
		for line := range strings.Lines(string(packets)) {
			start, length, ok := strings.Cut(strings.TrimSpace(line), ",")
			timestamp, parseErr := strconv.ParseFloat(start, 64)
			if !ok || parseErr != nil {
				return info, errors.New("invalid timestamp")
			}
			seconds, _ := strconv.ParseFloat(length, 64)
			duration = max(duration, timestamp+seconds)
		}
	}
	if err != nil || math.IsNaN(duration) || duration < 0.9 || duration > 120.5 {
		return info, errors.New("invalid duration")
	}
	info.Format = parsed.Format.Name
	for _, track := range parsed.Streams {
		switch track.Type {
		case "video":
			if info.Video.Type != "" || track.Width < 480 || track.Height < 480 || track.Width > 3840 || track.Height > 3840 || track.Width*track.Height > 3840*2160 ||
				(track.Codec != "h264" && track.Codec != "vp9" && track.Codec != "vp8" && track.Codec != "av1") {
				return info, errors.New("invalid video")
			}
			if track.Rate != "" && track.Rate != "0/0" {
				numeratorText, denominatorText, ok := strings.Cut(track.Rate, "/")
				numerator, numeratorErr := strconv.ParseInt(numeratorText, 10, 64)
				denominator, denominatorErr := strconv.ParseInt(denominatorText, 10, 64)
				if !ok || numeratorErr != nil || denominatorErr != nil || numerator < 1 || denominator < 1 || float64(numerator)/float64(denominator) > 60.5 {
					return info, errors.New("invalid frame rate")
				}
			}
			info.Video = track
		case "audio":
			sampleRate := int64(0)
			if track.SampleRate != "" {
				sampleRate, err = strconv.ParseInt(track.SampleRate, 10, 64)
			}
			if info.HasAudio || (track.Codec != "opus" && track.Codec != "aac" && track.Codec != "vorbis") ||
				track.Channels > 2 || err != nil || sampleRate != 0 && (sampleRate < 8000 || sampleRate > 96000) {
				return info, errors.New("invalid audio")
			}
			info.HasAudio = true
		default:
			return info, errors.New("unexpected track")
		}
	}
	if info.Video.Type == "" {
		return info, errors.New("missing video")
	}
	return info, nil
}

func prepareAnimationMedia(parent context.Context, dir string, upload *multipart.FileHeader) (string, string, error) {
	ctx, cancel := context.WithTimeout(parent, 3*time.Minute)
	defer cancel()
	src, err := upload.Open()
	if err != nil {
		return "", "", err
	}
	defer src.Close()
	input := filepath.Join(dir, "input")
	dst, err := os.OpenFile(input, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if err != nil {
		return "", "", err
	}
	_, err = io.Copy(dst, src)
	closeErr := dst.Close()
	if err != nil {
		return "", "", err
	}
	if closeErr != nil {
		return "", "", closeErr
	}
	media, err := probeAnimation(ctx, dir)
	if err != nil {
		return "", "", err
	}
	w, h := media.Video.Width, media.Video.Height
	extension := ""
	switch media.Format {
	case "mov,mp4,m4a,3gp,3g2,mj2":
		extension = ".mp4"
	case "matroska,webm":
		extension = ".webm"
	default:
		return "", "", errors.New("unsupported container")
	}
	// Preserve the uploaded display file byte-for-byte. Re-encode only the
	// short, silent card preview and a still from the beginning of the work.
	for _, name := range []string{"hover.mp4", "cover.jpg"} {
		if err := os.WriteFile(filepath.Join(dir, name), nil, 0600); err != nil {
			return "", "", err
		}
	}
	scale := min(1.0, 854/float64(max(w, h)), 480/float64(min(w, h)))
	width := 2 * int(math.Round(float64(w)*scale/2))
	height := 2 * int(math.Round(float64(h)*scale/2))
	_, err = runAnimationMediaTool(ctx, dir, "ffmpeg", "-nostdin", "-y", "-xerror", "-threads", "2", "-filter_threads", "1",
		"-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm", "-i", "input", "-ss", "0.5",
		"-map", "0:v:0", "-an", "-t", "4", "-vf", fmt.Sprintf("scale=%d:%d:flags=lanczos,setsar=1", width, height),
		"-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-maxrate", "2400k", "-bufsize", "3000k", "-fpsmax", "30", "-threads", "1", "-movflags", "+faststart", "hover.mp4",
		"-ss", "0.5", "-map", "0:v:0", "-an", "-frames:v", "1", "-vf", "scale=480:480:force_original_aspect_ratio=decrease:flags=lanczos", "-q:v", "2", "-threads", "1", "-update", "1", "-f", "image2", "cover.jpg")
	if err != nil {
		return "", "", fmt.Errorf("%w: encode preview: %w", errAnimationMediaUnavailable, err)
	}
	if stat, err := os.Stat(filepath.Join(dir, "hover.mp4")); err != nil || stat.Size() == 0 || stat.Size() > 4<<20 {
		return "", "", errors.New("invalid preview")
	}
	poster, err := os.Open(filepath.Join(dir, "cover.jpg"))
	if err != nil {
		return "", "", err
	}
	defer poster.Close()
	config, err := jpeg.DecodeConfig(poster)
	if err != nil || config.Width > 480 || config.Height > 480 {
		return "", "", errors.New("invalid cover")
	}
	if _, err = poster.Seek(0, io.SeekStart); err != nil {
		return "", "", err
	}
	image, err := jpeg.Decode(poster)
	if err != nil {
		return "", "", err
	}
	var encoded bytes.Buffer
	for _, quality := range []int{90, 80, 65, 45, 25} {
		encoded.Reset()
		if err = jpeg.Encode(&encoded, image, &jpeg.Options{Quality: quality}); err != nil {
			return "", "", err
		}
		if encoded.Len() <= 48000 {
			return extension, "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(encoded.Bytes()), nil
		}
	}
	return "", "", errors.New("cover too large")
}
