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
import type { ChatCompletionRequest } from '../../playground/types'
import {
  parseAnimationCode,
  parseAnimationModule,
  projectHeader,
  sceneFilename,
  type AnimationProgram,
  type AnimationWork,
} from '../types'
import { scenePrompt } from './animation-prompts'
import type { generateProject } from './generate-project'
import { captureKeyframes } from './keyframes'

export async function reviewScene(
  work: AnimationWork,
  index: number,
  options: Omit<ChatCompletionRequest, 'messages'>,
  writeFile: Parameters<typeof generateProject>[1],
  signal: AbortSignal
) {
  let candidate: AnimationProgram = work.program
  const { spec } = candidate
  const scene = spec.scenes?.[index]
  const filename = candidate.files ? sceneFilename(index) : 'animation.js'
  if (candidate.files && !scene) {
    throw new Error('The generated video specification is invalid.')
  }
  // Always run the last candidate as well. A broken revision never replaces
  // the original work. A KEEP response ends the loop without another call.
  for (let pass = 0; pass <= 2; pass++) {
    const frames = await captureKeyframes(candidate, index, signal)
    signal.throwIfAborted()
    if (pass === 2) break
    const source: string = candidate.files
      ? candidate.files.scenes[index]
      : candidate.code
    const context = projectHeader(spec, candidate.files?.shared ?? '')
    const response = await writeFile(
      {
        ...options,
        messages: [
          { role: 'system', content: scenePrompt(spec, true) },
          { role: 'user', content: work.prompt },
          {
            role: 'assistant',
            content: `${context}\n// ${filename}\n${source}`,
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Review ${filename}. Frames at film seconds ${frames.map((frame) => frame.time.toFixed(3)).join(', ')} in order. Return KEEP or the corrected file.`,
              },
              ...frames.map((frame) => ({
                type: 'image_url' as const,
                image_url: { url: frame.url },
              })),
            ],
          },
        ],
      },
      {
        spec,
        scene,
        filename,
        code: '',
        composing: false,
        reviewPass: pass + 1,
      }
    )
    signal.throwIfAborted()
    if (response.trim() === 'KEEP' || response.trim() === source.trim()) break
    if (candidate.files) {
      const scenes: string[] = [...candidate.files.scenes]
      scenes[index] = parseAnimationModule(response, 'renderScene')
      candidate = {
        spec: candidate.spec,
        files: { ...candidate.files, scenes },
      }
    } else {
      const replacement = parseAnimationCode(projectHeader(spec, response))
      if (!replacement.code) {
        throw new Error('The generated video specification is invalid.')
      }
      candidate = { spec, code: replacement.code }
    }
  }
  return candidate
}
