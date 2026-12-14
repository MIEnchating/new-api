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

type Note = (
  voice:
    | 'pad'
    | 'bell'
    | 'pluck'
    | 'bass'
    | 'kick'
    | 'noise'
    | 'sweep'
    | 'sine',
  start: number,
  length: number,
  hz: number,
  gain?: number,
  pan?: number,
  endHz?: number
) => void

// Serialized into the isolated drawing worker. Keep it self-contained so no
// model function or generated source ever runs in the page or iframe thread.
export function synthesizeSoundtrack(
  compose: (note: Note, duration: number) => void,
  duration: number
): [Float32Array, Float32Array] {
  const rate = 48000
  const samples = Math.round(duration * rate)
  const left = new Float32Array(samples)
  const right = new Float32Array(samples)
  let remaining = 24 * samples
  let count = 0
  let seed = 42
  const tau = 2 * Math.PI
  const note: Note = (
    voice,
    start,
    length,
    hz,
    gain = 0.25,
    pan = 0,
    endHz = hz
  ) => {
    if (
      ![start, length, hz, gain, pan, endHz].every(Number.isFinite) ||
      start < 0 ||
      length <= 0 ||
      ++count > 4096
    ) {
      throw new Error('Invalid note')
    }
    if (start >= duration) return
    const first = Math.round(rate * start)
    const size = Math.min(samples - first, Math.round(rate * length))
    remaining -= size
    if (remaining < 0) throw new Error('Score too dense')
    gain = Math.max(0, Math.min(gain, 1))
    pan = Math.max(-1, Math.min(pan, 1))
    const l = gain * Math.sqrt((1 - pan) / 2)
    const r = gain * Math.sqrt((1 + pan) / 2)
    hz = Math.max(20, Math.min(hz, 16000))
    endHz = Math.max(20, Math.min(endHz, 16000))
    const attack = voice === 'pad' ? 0.22 : 0.005
    let phase = 0
    let filtered = 0
    for (let i = 0; i < size; i++) {
      const t = i / rate
      const u = i / size
      const pitch = hz + (endHz - hz) * u
      phase += (tau * pitch) / rate
      let wave = Math.sin(phase)
      switch (voice) {
        case 'pad':
          wave =
            (wave +
              0.48 * Math.sin(phase * 1.004) +
              0.28 * Math.sin(phase * 2.002)) *
            0.55 *
            Math.sin(u * Math.PI)
          break
        case 'bell':
          wave =
            (wave +
              0.38 * Math.sin(phase * 2.01) * Math.exp(-5 * t) +
              0.18 * Math.sin(phase * 3.97)) *
            Math.exp(-4 * u)
          break
        case 'pluck':
          wave =
            (wave + 0.4 * Math.sin(phase * 2) + 0.2 * Math.sin(phase * 3)) *
            Math.exp(-7 * u)
          break
        case 'bass':
          wave =
            Math.tanh(1.4 * wave + 0.3 * Math.sin(phase * 2)) *
            Math.exp(-1.6 * u)
          break
        case 'kick':
          wave =
            Math.sin(phase + 18 * (1 - Math.exp(-38 * t))) * Math.exp(-6 * u)
          break
        case 'noise':
        case 'sweep':
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
          filtered +=
            Math.min(1, (tau * pitch) / rate) *
            (seed / 2147483648 - 1 - filtered)
          wave =
            voice === 'noise'
              ? filtered * Math.exp(-5 * u)
              : (filtered + 0.14 * wave) * Math.sin(Math.PI * u) ** 2
          break
        case 'sine':
          break
        default:
          throw new Error('Unknown instrument')
      }
      const envelope = Math.min(1, t / attack, (size - i - 1) / (rate * 0.035))
      left[first + i] += wave * l * envelope
      right[first + i] += wave * r * envelope
    }
  }
  compose(note, duration)
  let peak = 0
  for (let i = 0; i < samples; i++) {
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
  }
  if (!Number.isFinite(peak) || peak < 0.0001) {
    throw new Error('Empty soundtrack')
  }
  const scale = Math.min(3, 0.8 / peak)
  for (let i = 0; i < samples; i++) {
    left[i] *= scale
    right[i] *= scale
  }
  return [left, right]
}
