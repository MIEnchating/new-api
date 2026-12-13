/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/

export interface VideoSpec {
  durationSeconds: number
  fps: number
  width: number
  height: number
}

export interface AnimationProgram {
  code: string
  spec: VideoSpec
}

export const DEFAULT_VIDEO_SPEC: VideoSpec = {
  durationSeconds: 8,
  fps: 30,
  width: 1280,
  height: 720,
}

export const MIN_VIDEO_DURATION_SECONDS = 1
export const MAX_VIDEO_DURATION_SECONDS = 120
export const MIN_VIDEO_FPS = 12
export const MAX_VIDEO_FPS = 60
export const MIN_VIDEO_DIMENSION = 480
export const MAX_VIDEO_DIMENSION = 1920
export const MAX_VIDEO_PIXEL_COUNT = 1920 * 1080
export const MAX_ANIMATION_CODE_LENGTH = 24_000
export const MAX_VIDEO_BLOB_BYTES = 250 * 1024 * 1024

export const ANIMATION_CODE_SYSTEM_PROMPT = `You are a skilled animation director and creative coder. Turn the user's description into an original animation. Follow the requested subject, visual style, medium, mood, pacing, transitions, orientation, and duration. Do not assume a motion-graphics portfolio style or any other aesthetic unless the user asks for it.

Return only one video specification comment followed by one JavaScript function, with no markdown or explanation. The first line must start with // video-spec: followed by a JSON object with the numeric keys durationSeconds, fps, width, and height.
function renderFrame(ctx, time, width, height) {
  // Draw a complete frame for the supplied time in seconds.
}

Video specification:
- Follow any duration, frame rate, resolution, or orientation requested by the user. If omitted, choose values that suit the idea and its pacing.
- durationSeconds must be from 1 through 120 seconds, with at most two decimal places.
- fps must be a whole number from 12 through 60.
- width and height must each be from 480 through 1920 pixels, with a combined pixel count no greater than 2,073,600. Use portrait, square, or landscape dimensions to match the request.
- The rendered file has no audio. Do not claim to add sound.

Animation function:
- The function is called with time in seconds from 0 up to durationSeconds, and must be synchronous, deterministic for the same time, and redraw the complete frame on every call.
- Use Canvas 2D drawing through ctx. You may use its paths, text, gradients, clipping, shadows, filters, compositing, and other supported Canvas 2D operations. Create visuals procedurally without external assets.
- Match the user's requested aesthetic. Use any suitable visual technique that can be drawn with Canvas 2D, including illustration, typography, diagrams, abstract forms, pixel art, texture, particles, or simulated depth.
- Do not add playback controls, progress bars, or interface chrome to the artwork unless the user requests them.
- Keep loops and memory bounded so frames can render smoothly. Do not use browser globals, network access, timers, storage, external assets, libraries, audio, DOM APIs, eval, Function, imports, or dynamic code loading.
- Do not include copyrighted characters, logos, brand marks, or copied signature artwork. Do not add a watermark or text about being AI-generated.`

const videoSpecHeader = /^\/\/ video-spec:\s*(\{[^\r\n]*\})\r?\n/u
const functionSignature =
  /^function\s+renderFrame\s*\(\s*ctx\s*,\s*time\s*,\s*width\s*,\s*height\s*\)\s*\{/u

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseAnimationCode(content: string): AnimationProgram {
  const trimmed = content.trim()
  const fencedCode = trimmed.match(
    /^```(?:javascript|js)?\s*([\s\S]*?)\s*```$/iu
  )
  const output = (fencedCode?.[1] ?? trimmed).trim()

  if (output.length > MAX_ANIMATION_CODE_LENGTH) {
    throw new Error('The generated animation code is too large.')
  }

  const header = output.match(videoSpecHeader)
  if (!header) {
    throw new Error(
      'The generated animation must start with a valid video specification.'
    )
  }

  let rawSpec: unknown
  try {
    rawSpec = JSON.parse(header[1])
  } catch {
    throw new Error('The generated video specification is invalid.')
  }

  if (!isRecord(rawSpec)) {
    throw new Error('The generated video specification is invalid.')
  }

  const { durationSeconds, fps, width, height } = rawSpec
  if (
    typeof durationSeconds !== 'number' ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds < MIN_VIDEO_DURATION_SECONDS ||
    durationSeconds > MAX_VIDEO_DURATION_SECONDS ||
    !Number.isInteger(durationSeconds * 100)
  ) {
    throw new Error('Video duration must be between 1 and 120 seconds.')
  }
  if (
    !Number.isInteger(fps) ||
    (fps as number) < MIN_VIDEO_FPS ||
    (fps as number) > MAX_VIDEO_FPS
  ) {
    throw new Error('Video frame rate must be between 12 and 60 fps.')
  }
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    (width as number) < MIN_VIDEO_DIMENSION ||
    (height as number) < MIN_VIDEO_DIMENSION ||
    (width as number) > MAX_VIDEO_DIMENSION ||
    (height as number) > MAX_VIDEO_DIMENSION ||
    (width as number) * (height as number) > MAX_VIDEO_PIXEL_COUNT
  ) {
    throw new Error(
      'Video dimensions exceed the supported size or pixel count.'
    )
  }

  const code = output.slice(header[0].length).trim()
  if (!functionSignature.test(code)) {
    throw new Error(
      'The generated animation code must define renderFrame(ctx, time, width, height).'
    )
  }

  return {
    code,
    spec: {
      durationSeconds: durationSeconds as number,
      fps: fps as number,
      width: width as number,
      height: height as number,
    },
  }
}
