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
  type AnimationDraft,
  type AnimationFiles,
  type AnimationProgram,
  type AnimationSpec,
  type AnimationWork,
} from '../types'
import {
  ANIMATION_CODE_SYSTEM_PROMPT,
  SCENE_SYSTEM_PROMPT,
  SCORE_SYSTEM_PROMPT,
} from './animation-prompts'
import { applyStoryboardTiming } from './storyboard'

export interface ProjectRequest extends Omit<
  ChatCompletionRequest,
  'messages'
> {
  instruction: string
  previous?: AnimationWork
  repairScene?: { index: number; time: number; errorType: string }
}

// Only syntactically complete files are reusable. The current stream can
// still fail after delivering a partial (or even apparently complete) file.
export interface ProjectCheckpoint {
  plan?: { spec: AnimationSpec; shared: string }
  scenes: string[]
}

export async function generateProject(
  request: ProjectRequest,
  writeFile: (
    payload: ChatCompletionRequest,
    draft?: AnimationDraft
  ) => Promise<string>,
  checkpoint: ProjectCheckpoint = { scenes: [] }
): Promise<AnimationProgram> {
  const { instruction, previous, repairScene, ...options } = request
  const old = previous?.program
  if (repairScene) {
    if (!old?.files || !old.spec.scenes[repairScene.index]) {
      throw new Error('The generated video specification is invalid.')
    }
    checkpoint.plan = { spec: old.spec, shared: old.files.shared }
  }
  const messages: ChatCompletionRequest['messages'] = [
    { role: 'system', content: ANIMATION_CODE_SYSTEM_PROMPT },
  ]
  if (previous && old) {
    messages.push(
      { role: 'user', content: previous.prompt },
      {
        role: 'assistant',
        content: projectHeader(
          old.spec,
          old.files ? old.files.shared : old.code
        ),
      }
    )
  }
  messages.push({ role: 'user', content: instruction })
  if (!checkpoint.plan) {
    const plan = parseAnimationCode(await writeFile({ ...options, messages }))
    applyStoryboardTiming(plan.spec, instruction)
    if (plan.code !== undefined) return plan
    checkpoint.plan = plan
  }
  const { spec, shared } = checkpoint.plan
  const files: AnimationFiles = { shared, scenes: checkpoint.scenes }
  const brief = previous
    ? `Original brief: ${previous.prompt}\nRevision: ${instruction}`
    : instruction
  const context = projectHeader(spec, shared)
  // Each call receives the same plan, and at most one previous scene. Never
  // grow the conversation with the completed files of the current project.
  const writeModule = async (
    filename: string,
    target: string,
    index?: number
  ) => {
    const composing = index === undefined
    const prior = composing ? old?.files?.audio : old?.files?.scenes[index]
    const revision = prior ? `\nPrevious version of this file:\n${prior}` : ''
    const repair = repairScene
      ? `\nThe previous version failed with ${repairScene.errorType} at film time ${repairScene.time}s. Return the complete corrected scene file only. Preserve the visual design and timing. Check variable scope: if using an index inside a for-of loop, declare it with for (const [i, item] of items.entries()). Use only defined shared helpers and deterministic values instead of Math.random().`
      : ''
    const content = await writeFile(
      {
        ...options,
        messages: [
          {
            role: 'system',
            content: composing ? SCORE_SYSTEM_PROMPT : SCENE_SYSTEM_PROMPT,
          },
          { role: 'user', content: brief },
          { role: 'assistant', content: context },
          {
            role: 'user',
            content: `Write ${filename} for ${target}.${revision}${repair}`,
          },
        ],
      },
      {
        spec,
        scene: composing ? undefined : spec.scenes[index],
        filename,
        composing,
        code: '',
      }
    )
    return parseAnimationModule(
      content,
      composing ? 'composeAudio' : 'renderScene'
    )
  }

  if (repairScene && old?.files) {
    const { index } = repairScene
    const scenes = [...old.files.scenes]
    scenes[index] = await writeModule(
      sceneFilename(index),
      spec.scenes[index].title,
      index
    )
    return { spec, files: { ...old.files, scenes } }
  }
  for (let index = files.scenes.length; index < spec.scenes.length; index++) {
    const scene = spec.scenes[index]
    const end = spec.scenes[index + 1]?.start ?? spec.durationSeconds
    const target = `scene ${index + 1} from ${scene.start}s to ${end}s`
    files.scenes.push(await writeModule(sceneFilename(index), target, index))
  }
  if (spec.audio) files.audio = await writeModule('audio.js', 'the full score')
  return { spec, files }
}
