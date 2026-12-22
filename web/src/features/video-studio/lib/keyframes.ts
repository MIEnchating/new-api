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
import { outputSpec, type AnimationProgram } from '../types'
import { animationLibraries } from './animation-libraries'
import { animationProject } from './animation-project'
import { readFrame } from './read-frame'
import { VIDEO_SANDBOX_DOCUMENT } from './sandbox'

// Use the same opaque-origin worker and single-frame backpressure as download.
// Only locally re-encoded JPEG pixels ever enter the multimodal request.
export async function captureKeyframes(
  program: AnimationProgram,
  index: number,
  signal: AbortSignal
) {
  const spec = { ...outputSpec(program.spec, '720p'), audio: false }
  const code = animationProject(program).worker
  const libraries = await animationLibraries(code)
  signal.throwIfAborted()
  const first = Math.ceil((spec.scenes?.[index]?.start ?? 0) * spec.fps)
  const end = Math.min(
    Math.round(spec.durationSeconds * spec.fps),
    Math.ceil(
      (spec.scenes?.[index + 1]?.start ?? spec.durationSeconds) * spec.fps
    )
  )
  const indices = new Set(
    [0.1, 0.5, 0.9].map(
      (fraction) => first + Math.floor((end - first) * fraction)
    )
  )
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.sandbox.add('allow-scripts')
  frame.referrerPolicy = 'no-referrer'
  const { port1, port2 } = new MessageChannel()
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal.addEventListener('abort', cancel, { once: true })
  let started = false
  const onMessage = (event: MessageEvent) => {
    if (
      event.source !== frame.contentWindow ||
      event.origin !== 'null' ||
      event.data?.source !== 'video-studio-sandbox'
    ) {
      return
    }
    if (event.data.type === 'ready' && !started) {
      started = true
      frame.contentWindow?.postMessage(
        {
          source: 'video-studio',
          type: 'compile',
          compileId: 1,
          code,
          spec,
          libraries,
        },
        '*',
        [port2]
      )
    } else if (
      ['preview-error', 'render-error', 'unsupported'].includes(event.data.type)
    ) {
      cancel()
    }
  }
  window.addEventListener('message', onMessage)
  try {
    if (first >= end) throw new Error()
    frame.srcdoc = VIDEO_SANDBOX_DOCUMENT
    document.body.append(frame)
    port1.start()
    const canvas = document.createElement('canvas')
    const scale = 480 / Math.max(spec.width, spec.height)
    canvas.width = Math.round(spec.width * scale)
    canvas.height = Math.round(spec.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error()
    const samples = []
    for (const frameIndex of indices) {
      const { bitmap } = await readFrame(port1, controller.signal, frameIndex)
      try {
        if (bitmap.width !== spec.width || bitmap.height !== spec.height) {
          throw new Error()
        }
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const url = canvas.toDataURL('image/jpeg', 0.78)
        if (!url.startsWith('data:image/jpeg;base64,')) throw new Error()
        samples.push({ time: frameIndex / spec.fps, url })
      } finally {
        bitmap.close()
      }
    }
    return samples
  } catch {
    throw new Error(
      'Could not render the keyframes. The original animation was kept.'
    )
  } finally {
    signal.removeEventListener('abort', cancel)
    window.removeEventListener('message', onMessage)
    port1.close()
    port2.close()
    frame.remove()
  }
}
