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

export const MAX_REFERENCES = 4
export const REFERENCE_TYPES =
  'image/jpeg,image/png,image/webp,image/avif,image/gif,audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/webm,audio/ogg,audio/flac,audio/aac'

export type MediaReference = { name: string } & (
  | { kind: 'image'; url: string }
  | { kind: 'audio'; duration: number; levels: number[]; accents: number[] }
)

// A compact amplitude envelope plus isolated attacks. These are observed
// accents, not a guessed tempo or a transcript.
export function analyzeRhythm(buffer: AudioBuffer) {
  const step = Math.max(1, Math.round(buffer.sampleRate * 0.02))
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i)
  )
  const levels = Array<number>(32).fill(0)
  const attacks: { time: number; strength: number }[] = []
  let previous = 0
  for (let start = 0; start < buffer.length; start += step) {
    const end = Math.min(start + step, buffer.length)
    let sum = 0
    for (const channel of channels) {
      for (let i = start; i < end; i++) sum += channel[i] ** 2
    }
    const rms = Math.sqrt(sum / ((end - start) * channels.length))
    const bin = Math.floor((start * levels.length) / buffer.length)
    levels[bin] = Math.max(levels[bin], rms)
    if (rms > previous * 1.4 && rms > 0.001) {
      attacks.push({
        time: start / buffer.sampleRate,
        strength: rms - previous,
      })
    }
    previous = rms
  }
  const peak = Math.max(0.001, ...levels)
  const accents: number[] = []
  for (const attack of attacks.sort((a, b) => b.strength - a.strength)) {
    if (attack.strength < peak * 0.08 || accents.length >= 32) break
    if (accents.every((time) => Math.abs(time - attack.time) >= 0.16)) {
      accents.push(Number(attack.time.toFixed(2)))
    }
  }
  return {
    duration: Number(buffer.duration.toFixed(2)),
    levels: levels.map((value) => Math.round((100 * value) / peak)),
    accents: accents.sort((a, b) => a - b),
  }
}

function waitForAudioMetadata(media: HTMLAudioElement) {
  return new Promise<void>((resolve, reject) => {
    const listeners = new AbortController()
    const finish = (ok: boolean) => {
      clearTimeout(timer)
      listeners.abort()
      if (ok) resolve()
      else reject(new Error('Media unavailable'))
    }
    const timer = window.setTimeout(() => finish(false), 10000)
    media.addEventListener('loadedmetadata', () => finish(true), {
      signal: listeners.signal,
    })
    media.addEventListener('error', () => finish(false), {
      signal: listeners.signal,
    })
  })
}

export async function readMediaReference(file: File): Promise<MediaReference> {
  const { name, type, size } = file
  if (!size || size > 100 * 1024 * 1024) {
    throw new Error('Invalid reference size')
  }
  if (!REFERENCE_TYPES.split(',').includes(type)) {
    throw new Error('Unsupported reference')
  }
  if (type.startsWith('image/')) {
    const bitmap = await createImageBitmap(file)
    try {
      const scale = Math.min(1, 896 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable')
      ctx.fillStyle = '#eee'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(bitmap, 0, 0, ctx.canvas.width, ctx.canvas.height)
      return {
        name,
        kind: 'image',
        url: ctx.canvas.toDataURL('image/jpeg', 0.82),
      }
    } finally {
      bitmap.close()
    }
  }

  const media = document.createElement('audio')
  const url = URL.createObjectURL(file)
  try {
    media.muted = true
    media.preload = 'metadata'
    const ready = waitForAudioMetadata(media)
    media.src = url
    await ready
    const duration = media.duration
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error('Invalid duration')
    }
    if (duration > 600) throw new RangeError('Audio too long')
    const decoder = new OfflineAudioContext(1, 1, 12000)
    const buffer = await decoder.decodeAudioData(await file.arrayBuffer())
    return { name, kind: 'audio', ...analyzeRhythm(buffer) }
  } finally {
    media.removeAttribute('src')
    media.load()
    URL.revokeObjectURL(url)
  }
}
