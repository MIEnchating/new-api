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
import { afterEach, expect, it, vi } from 'vitest'

import { animationProject } from '../lib/animation-project'
import { VIDEO_SANDBOX_DOCUMENT } from '../lib/sandbox'

// Exercise both sides of the sandbox protocol with fixed test scenes. Only
// the browser graphics and transport APIs are simulated.
async function preview(
  renderer: '2d' | 'webgl2' | 'svg',
  opening: string,
  decodeMs = 0
) {
  vi.useFakeTimers()
  const spec = {
    durationSeconds: 15,
    fps: 60,
    width: 1920,
    height: 1080,
    audio: false,
    renderer,
    scenes: [
      { start: 0, title: 'Pearl' },
      { start: 3, title: 'Wave' },
    ],
  }
  const { worker: code } = animationProject({
    spec,
    files: {
      shared: 'function createShared(){ return {} }',
      scenes: [
        `function renderScene(){ return ${JSON.stringify(opening)} }`,
        'function renderScene(ctx){ ctx.drawWave() }',
      ],
    },
  })
  const frames: string[] = []
  const parent = { postMessage: vi.fn() }
  class Bitmap {
    constructor(readonly pixels: string) {}
    close() {}
  }
  class Canvas {
    pixels = 'black'
    getContext() {
      return {
        drawImage: (bitmap: Bitmap) => frames.push(bitmap.pixels),
        drawWave: () => {
          this.pixels = 'wave'
        },
        isContextLost: () => false,
        clearRect() {},
        beginPath() {},
        save() {},
        restore() {},
      }
    }
    transferToImageBitmap() {
      return new Bitmap(this.pixels)
    }
  }
  class Worker {
    onmessage?: (event: { data: unknown }) => void
    scope = {
      postMessage: (data: unknown) => this.onmessage?.({ data }),
      onmessage: (_event: { data: unknown }) => {},
    }
    constructor(source: string) {
      new Function('self', 'OffscreenCanvas', source)(this.scope, Canvas)
    }
    postMessage(data: unknown) {
      this.scope.onmessage({ data })
    }
    terminate() {}
  }
  const host = new EventTarget()
  const bindings = {
    parent,
    window: Object.assign(host, { setTimeout }),
    document: { getElementById: () => new Canvas() },
    OffscreenCanvas: Canvas,
    Worker,
    Blob: class {
      constructor(readonly parts: string[]) {}
    },
    URL: {
      createObjectURL: (blob: { parts: string[] }) => blob.parts.join(''),
      revokeObjectURL() {},
    },
    Image: class {
      decode() {
        return new Promise<void>((resolve) => setTimeout(resolve, decodeMs))
      }
    },
    ImageBitmap: Bitmap,
    createImageBitmap: async (img: { src: string }) =>
      new Bitmap(decodeURIComponent(img.src)),
    requestAnimationFrame: () => 1,
  }
  const script =
    VIDEO_SANDBOX_DOCUMENT.split('<script>')[1].split('</script>')[0]
  new Function(...Object.keys(bindings), script)(...Object.values(bindings))
  const send = async (message: Record<string, unknown>) => {
    host.dispatchEvent(
      Object.assign(new Event('message'), {
        source: parent,
        ports: [],
        data: { source: 'video-studio', compileId: 1, ...message },
      })
    )
    await vi.advanceTimersByTimeAsync(decodeMs)
  }
  await send({ type: 'compile', code, spec })
  return {
    frames,
    events: parent.postMessage,
    seek: (offset: number) => send({ type: 'preview', playing: false, offset }),
  }
}

afterEach(() => {
  vi.useRealTimers()
})

const pearl =
  '<defs><radialGradient id="gold"/></defs><circle r="12" fill="url(#gold)"/>'

it.each(['webgl2', '2d'] as const)(
  'shows an SVG opening in a %s project and switches back on seek',
  async (renderer) => {
    const player = await preview(renderer, pearl)
    expect(player.frames[0]).toContain(pearl)
    await player.seek(3)
    await player.seek(2)
    expect(player.frames).toEqual([
      expect.stringContaining(pearl),
      'wave',
      expect.stringContaining(pearl),
    ])
  }
)

it('decodes a native SVG scene in image mode', async () => {
  expect((await preview('svg', pearl)).frames[0]).toContain(pearl)
})

it('allows a slow SVG decode after the worker has already returned the frame', async () => {
  const player = await preview('webgl2', pearl, 2000)
  await player.seek(2)
  expect(player.frames).toHaveLength(2)
})

it('reports a timeout if the browser cannot finish decoding the SVG', async () => {
  const player = await preview('webgl2', pearl, 16000)
  expect(player.frames).toHaveLength(0)
  expect(player.events).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'preview-error', reason: 'frame-timeout' }),
    '*'
  )
})

it.each(['webgl2', 'svg'] as const)(
  'rejects forbidden markup in %s without displaying a blank frame',
  async (renderer) => {
    const player = await preview(
      renderer,
      '<image href="https://example.invalid/photo"/>'
    )
    expect(player.frames).toHaveLength(0)
    expect(player.events).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'preview-error',
        reason: 'frame-failed',
        time: 0,
      }),
      '*'
    )
  }
)
