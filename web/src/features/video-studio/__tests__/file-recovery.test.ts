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
import { expect, it, vi } from 'vitest'

import { AnimationFileStream } from '../lib/animation-file-stream'
import { animationOutputLimit, FileInterruption } from '../lib/file-recovery'
import { generateProject } from '../lib/generate-project'

const plan =
  '// video-spec: {"width":960,"height":540,"durationSeconds":6,"fps":24,"audio":true,"scenes":[{"start":0,"title":"Sun"}]}'
const request = { model: 'gpt-6.3-astra', stream: true, instruction: 'Sunrise' }

it.each([
  ['gpt-6.3-astra', 'responses', 32768],
  ['anthropic/claude-opus-5-6', 'messages', 32000],
  ['custom-model', 'responses', 8192],
  ['gpt-4o', 'chat', 8192],
])('respects the file output budget for %s on %s', (model, protocol, limit) => {
  expect(animationOutputLimit(model, protocol)).toBe(limit)
})

it.each([
  [
    'function renderScene(ctx){\n  ctx.fillSty',
    'ctx.fillStyle = "red";\n}',
    'function renderScene(ctx){\n  ctx.fillStyle = "red";\n}',
  ],
  [
    'function renderScene(ctx){\n  ctx.fillSty',
    'le = "red";\n}',
    'function renderScene(ctx){\n  ctx.fillStyle = "red";\n}',
  ],
  [
    'function renderScene(ctx){\n  ctx.fillSty',
    'function renderScene(ctx){ctx.fill()}',
    'function renderScene(ctx){ctx.fill()}',
  ],
  [
    `${plan}\nfunction createSha`,
    'function createShared(){return {}}',
    `${plan}\nfunction createShared(){return {}}`,
  ],
  [
    'function renderScene(ctx){\n  const',
    ' x = 1;\n}',
    'function renderScene(ctx){\n  const x = 1;\n}',
  ],
])(
  'preserves file boundaries after a truncated line followed by %s and %s',
  (prefix, next, expected) => {
    const stream = new AnimationFileStream(prefix)
    stream.append('reasoning', 'hidden')
    stream.append('content', next)
    expect(stream.source).toBe(expected)
  }
)

it('rebuilds an invalid continuation once and shares the retry budget across files', async () => {
  const progress = vi.fn()
  const calls: string[] = []
  const run = generateProject(
    request,
    async (payload, file) => {
      calls.push(file?.filename ?? 'shared.js')
      if (!file) return plan
      if (file.composing) {
        throw new FileInterruption('audio interrupted', '', true)
      }
      if (calls.length === 2) {
        throw new FileInterruption('cut', 'function renderScene(ctx){', true)
      }
      if (calls.length === 3) return 'function renderScene(ctx){ @ }'
      expect(payload.messages.at(-1)?.content).toMatch(/^Write scenes\/01.js/)
      return 'function renderScene(ctx){ ctx.fill() }'
    },
    { scenes: [] },
    new AbortController().signal,
    progress
  )
  await expect(run).rejects.toThrow('audio interrupted')
  expect(calls).toEqual([
    'shared.js',
    'scenes/01.js',
    'scenes/01.js',
    'scenes/01.js',
    'audio.js',
  ])
  expect(progress.mock.calls.map(([item]) => item.resuming)).toEqual([
    true,
    false,
  ])
})

it('does not send an extra paid request for an explicit one-shot scene repair', async () => {
  const write = vi.fn().mockRejectedValue(new FileInterruption('cut', '', true))
  const previous = await generateProject(request, async (_, file) => {
    if (!file) return plan
    return file.composing
      ? 'function composeAudio(){}'
      : 'function renderScene(){}'
  })
  await expect(
    generateProject(
      {
        ...request,
        repairScene: { index: 0, errorType: 'ReferenceError', time: 0 },
        previous: {
          program: previous,
          prompt: 'Sunrise',
          group: 'default',
          effort: 'high',
          model: request.model,
        },
      },
      write,
      { scenes: [] },
      new AbortController().signal,
      vi.fn()
    )
  ).rejects.toThrow('cut')
  expect(write).toHaveBeenCalledOnce()
})
