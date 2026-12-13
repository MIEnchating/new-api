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
import { describe, expect, it } from 'vitest'

import { SAMPLE_ANIMATION_CODE } from '../lib/sandbox'
import {
  ANIMATION_CODE_SYSTEM_PROMPT,
  MAX_ANIMATION_CODE_LENGTH,
  parseAnimationCode,
} from '../types'

const validCode = `function renderFrame(ctx, time, width, height) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
}`
const validOutput = `// video-spec: {"durationSeconds":18,"fps":24,"width":1080,"height":1920}
${validCode}`

describe('parseAnimationCode', () => {
  it('accepts prompt-specific video settings and Canvas code in a JavaScript fence', () => {
    expect(
      parseAnimationCode(`\`\`\`javascript\n${validOutput}\n\`\`\``)
    ).toEqual({
      code: validCode,
      spec: {
        durationSeconds: 18,
        fps: 24,
        width: 1080,
        height: 1920,
      },
    })
  })

  it('requires a video specification in the generated response', () => {
    expect(() => parseAnimationCode(validCode)).toThrow(
      'The generated animation must start with a valid video specification.'
    )
  })

  it('accepts fractional durations chosen for the prompt', () => {
    const program = parseAnimationCode(
      validOutput.replace('"durationSeconds":18', '"durationSeconds":7.25')
    )

    expect(program.spec.durationSeconds).toBe(7.25)
  })

  it('rejects a duration outside the supported rendering limit', () => {
    expect(() =>
      parseAnimationCode(
        validOutput.replace('"durationSeconds":18', '"durationSeconds":121')
      )
    ).toThrow('Video duration must be between 1 and 120 seconds.')
  })

  it('rejects dimensions above the supported pixel budget', () => {
    expect(() =>
      parseAnimationCode(
        validOutput.replace(
          '"width":1080,"height":1920',
          '"width":1920,"height":1920'
        )
      )
    ).toThrow('Video dimensions exceed the supported size or pixel count.')
  })

  it('rejects generated code above the renderer size limit', () => {
    const oversizedCode = validOutput.replace(
      'ctx.fillStyle',
      'x'.repeat(MAX_ANIMATION_CODE_LENGTH)
    )

    expect(() => parseAnimationCode(oversizedCode)).toThrow(
      'The generated animation code is too large.'
    )
  })
})

describe('animation artwork defaults', () => {
  it('keeps playback progress UI out of the sample and generated artwork', () => {
    expect(SAMPLE_ANIMATION_CODE).not.toContain('progress')
    expect(SAMPLE_ANIMATION_CODE).not.toContain('height * 0.9')
    expect(ANIMATION_CODE_SYSTEM_PROMPT).toContain(
      'Do not add playback controls, progress bars, or interface chrome to the artwork unless the user requests them.'
    )
  })
})
