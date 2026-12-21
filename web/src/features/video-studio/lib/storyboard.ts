/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type { VideoSpec } from '../types'

// A timing brief can describe one continuous movement in several distinct
// beats. Only override a merged plan if the intervals cover the whole film.
export function applyStoryboardTiming(spec: VideoSpec, instruction: string) {
  const ranges = instruction.matchAll(
    /(?:(前|最后|最後|first\b|last\b)\s*|(?<![\d.])(\d{1,3}(?:\.\d{1,2})?)\s*(?:(?:秒|s(?:ec(?:onds?)?)?\b)\s*)?(?:[-–—~～至到]|to)\s*)(\d{1,3}(?:\.\d{1,2})?)\s*(?:秒|s(?:ec(?:onds?)?)?\b)/giu
  )
  const scenes: NonNullable<VideoSpec['scenes']> = []
  const duration = Math.round(spec.durationSeconds * 100)
  let cursor = 0
  for (const match of ranges) {
    const [, relative, from, to] = match
    const value = Math.round(Number(to) * 100)
    const final = relative && /^(?:最后|最後|last)$/iu.test(relative)
    const start = final ? duration - value : Math.round(Number(from ?? 0) * 100)
    const end = final ? duration : value
    if (
      start !== cursor ||
      end <= start ||
      end > duration ||
      scenes.length >= 24
    ) {
      return
    }

    const after = match.index + match[0].length
    const caption = instruction
      .slice(after, after + 100)
      .replace(/^[ \t:：、，,\-–—]+/u, '')
      .split(/[，,。.;；!！?？\r\n]/u, 1)[0]
      .trim()
    const title = spec.scenes?.find(
      (scene) => scene.start === start / 100
    )?.title
    scenes.push({
      start: start / 100,
      title:
        title && spec.scenes?.length !== 1
          ? title
          : caption.slice(0, 80) || match[0].trim().slice(0, 80),
    })
    cursor = end
  }
  if (scenes.length > 1 && cursor === duration) spec.scenes = scenes
}
