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

import { expect, it } from 'vitest'

import {
  buildMessagesPayload,
  buildResponsesPayload,
} from '../../playground/lib/streaming/stream-utils'
import type { ChatCompletionRequest } from '../../playground/types'
import { FileInterruption } from '../lib/file-recovery'
import { generateProject } from '../lib/generate-project'
import {
  analyzeRhythm,
  readMediaReference,
  type MediaReference,
} from '../lib/media-reference'

it('finds isolated attacks on the second channel and keeps silence silent', () => {
  const channels = [new Float32Array(1000), new Float32Array(1000)]
  const buffer = {
    duration: 1,
    length: 1000,
    numberOfChannels: 2,
    sampleRate: 1000,
    getChannelData: (i: number) => channels[i],
  } as AudioBuffer
  expect(analyzeRhythm(buffer).accents).toEqual([])
  channels[1].fill(0.5, 200, 300)
  channels[1].fill(1, 700, 800)
  const { accents, levels } = analyzeRhythm(buffer)
  expect(accents).toEqual([0.2, 0.7])
  expect(levels[6]).toBe(50)
  expect(levels[22]).toBe(100)
})

it('rejects empty and unsupported media before decoding', async () => {
  await expect(
    readMediaReference(new File([], 'bad.png', { type: 'image/png' }))
  ).rejects.toThrow()
  await expect(
    readMediaReference(new File(['text'], 'bad.html', { type: 'text/html' }))
  ).rejects.toThrow()
})

it.each(['video/mp4', 'video/webm', 'video/quicktime'])(
  'rejects %s references before decoding',
  async (type) => {
    await expect(
      readMediaReference(new File(['clip'], 'clip', { type }))
    ).rejects.toThrow('Unsupported reference')
  }
)

it('keeps reference images through a planner retry and sends only the rhythm guide with later files', async () => {
  const references: MediaReference[] = [
    { kind: 'image', name: 'private.png', url: 'data:image/jpeg;base64,YQ==' },
    { kind: 'image', name: 'private.jpg', url: 'data:image/jpeg;base64,Yg==' },
    {
      kind: 'audio',
      name: 'private.wav',
      duration: 1,
      levels: [0, 100, 10],
      accents: [0.25, 0.75],
    },
  ]
  const calls: ChatCompletionRequest[] = []
  await generateProject(
    {
      model: 'claude-opus-5-5',
      protocol: 'messages',
      stream: true,
      reasoning_effort: 'high',
      instruction: 'Dawn',
      references,
    },
    async (payload, file) => {
      calls.push(payload)
      if (calls.length === 1) throw new FileInterruption('limit', '', true)
      if (!file) {
        return '// video-spec: {"width":960,"height":540,"durationSeconds":6,"fps":24,"audio":true,"scenes":[{"start":0,"title":"Sun"}]}'
      }
      return file.composing
        ? 'function composeAudio(note){}'
        : 'function renderScene(ctx){}'
    },
    undefined,
    undefined,
    () => {}
  )
  expect(calls).toHaveLength(4)
  expect(calls[1].reasoning_effort).toBe('low')
  for (const call of calls.slice(0, 2)) {
    expect(buildResponsesPayload(call).input[0].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'input_image',
          image_url: 'data:image/jpeg;base64,YQ==',
        }),
        expect.objectContaining({
          type: 'input_image',
          image_url: 'data:image/jpeg;base64,Yg==',
        }),
      ])
    )
    expect(buildMessagesPayload(call).messages[0].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'image',
          source: { type: 'base64', media_type: 'image/jpeg', data: 'Yg==' },
        }),
      ])
    )
  }
  for (const call of calls) {
    expect(JSON.stringify(call)).not.toContain('private.')
    expect(JSON.stringify(call)).toContain('Accents in seconds: [0.25,0.75]')
  }
  expect(JSON.stringify(calls.slice(2))).not.toContain('data:image')
})
