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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { createStore, useStore } from 'zustand'

import { handleServerError } from '@/lib/handle-server-error'

import { createChatStream } from '../../playground/hooks/use-stream-request'
import { AnimationFileStream } from '../lib/animation-file-stream'
import {
  generateProject,
  type ProjectCheckpoint,
  type ProjectRequest,
} from '../lib/generate-project'
import { applyStoryboardTiming } from '../lib/storyboard'
import {
  MAX_ANIMATION_CODE_LENGTH,
  readAnimationDraft,
  type AnimationDraft,
  type ReasoningLevel,
  type StudioDraft,
} from '../types'

const ANIMATION_CODE_ERROR_MESSAGES = new Set([
  'Upstream connection timed out',
  'Upstream stream timed out while waiting for data',
  'Generation was interrupted',
  'Upstream reported a stream error',
  'The selected model returned an empty response.',
  'The generated animation code is too large.',
  'The model omitted the soundtrack. Try again or request a silent video.',
  'The generated animation must start with a valid video specification.',
  'The generated video specification is invalid.',
  'Video duration must be between 1 and 120 seconds.',
  'Video frame rate must be between 12 and 60 fps.',
  'Video dimensions exceed the supported size or pixel count.',
  'The animation code is incomplete or invalid. Try generating it again.',
  'The model did not provide a usable renderFrame function. Try generating the animation again.',
  'The rendered video exceeds the file size limit. Try a shorter duration or a smaller frame size.',
])

interface StudioState extends StudioDraft {
  editorOpen: boolean
  draft: AnimationDraft | null
  received: AnimationFileStream['received']
  cancelGeneration: (() => void) | null
  runningModel: string
  failure: {
    message: string
    request: GenerationRequest
    checkpoint: ProjectCheckpoint
    filename: string
    status?: string
    requestId?: string
  } | null
}

type GenerationRequest = ProjectRequest & {
  group: string
  reasoning_effort: ReasoningLevel
}

const idle = {
  draft: null,
  cancelGeneration: null,
  runningModel: '',
  received: { reasoning: 0, content: 0 },
}

function createStudioWorkspace() {
  return createStore<StudioState>(() => ({
    ...idle,
    prompt: '',
    selectedGroup: '',
    selectedModel: '',
    effort: 'none',
    work: null,
    revision: null,
    editorOpen: true,
    failure: null,
  }))
}

export function useAnimationGeneration(userId: number) {
  const client = useQueryClient()
  const { t } = useTranslation()
  // One in-memory workspace per signed-in user. Removing the session cache
  // cancels an active job even while the studio route is unmounted.
  const { data: store } = useQuery({
    queryKey: ['video-studio-draft', userId],
    queryFn: createStudioWorkspace,
    enabled: false,
    gcTime: Infinity,
    initialData: createStudioWorkspace,
  })
  const state = useStore(store)
  const update = store.setState
  const generate = async (
    request: GenerationRequest,
    checkpoint: ProjectCheckpoint = { scenes: [] }
  ) => {
    if (store.getState().cancelGeneration) return
    const { sendStreamRequest, stopStream } = createChatStream(() => {})
    const controller = new AbortController()
    const { signal } = controller
    const cancelGeneration = () => {
      if (signal.aborted) return
      controller.abort()
      stopStream()
      update({ ...idle, editorOpen: true })
    }
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.type === 'removed' && event.query.state.data === store) {
        cancelGeneration()
      }
    })
    update({
      ...idle,
      cancelGeneration,
      editorOpen: false,
      failure: null,
      runningModel: request.model,
    })
    let filename = 'shared.js'
    let status: string | undefined
    let requestId: string | undefined
    let stream = new AnimationFileStream()
    try {
      const program = await generateProject(
        request,
        async (payload, file) => {
          signal.throwIfAborted()
          filename = file?.filename ?? 'shared.js'
          if (file) {
            stream = new AnimationFileStream()
            update({ draft: file, received: stream.received })
          }
          let timer: number | undefined
          // SSE setup finishes before the file. Advance only on [DONE].
          let abort: () => void
          const promise = new Promise<string>((resolve, reject) => {
            abort = () => reject(signal.reason)
            signal.addEventListener('abort', abort, { once: true })
            void sendStreamRequest(
              payload,
              (type, chunk) => {
                if (signal.aborted) return
                stream.append(type, chunk)
                if (stream.source.length > MAX_ANIMATION_CODE_LENGTH + 64) {
                  reject(
                    new Error('The generated animation code is too large.')
                  )
                  return
                }
                if (timer !== undefined) return
                timer = window.setTimeout(() => {
                  timer = undefined
                  if (!signal.aborted) {
                    const draft = file
                      ? { ...file, code: stream.source }
                      : readAnimationDraft(stream.source)
                    if (draft && !file) {
                      applyStoryboardTiming(draft.spec, request.instruction)
                    }
                    update({ received: stream.received, draft })
                  }
                }, 100)
              },
              () => {
                if (stream.source.trim()) {
                  resolve(stream.source)
                } else {
                  reject(
                    new Error('The selected model returned an empty response.')
                  )
                }
              },
              (message, code, id) => {
                requestId = id
                status =
                  /^(504|524)$/u.exec(code ?? '')?.[1] ??
                  /\b(?:HTTP|status code)\s*:?\s*(504|524)\b/iu.exec(
                    message
                  )?.[1]
                const { reasoning, content } = stream.received
                if (status || /timeout|timed out/iu.test(message)) {
                  reject(
                    new Error(
                      reasoning || content
                        ? 'Upstream stream timed out while waiting for data'
                        : 'Upstream connection timed out'
                    )
                  )
                } else if (message === 'Connection closed') {
                  reject(new Error('Generation was interrupted'))
                } else if (code) {
                  reject(new Error('Upstream reported a stream error'))
                } else {
                  reject(new Error(message))
                }
              }
            )?.catch(reject)
          })
          return promise.finally(() => {
            signal.removeEventListener('abort', abort)
            window.clearTimeout(timer)
          })
        },
        checkpoint
      )
      if (signal.aborted) return
      update({
        ...idle,
        revision: null,
        work: {
          model: request.model,
          group: request.group,
          effort: request.reasoning_effort,
          prompt: request.previous?.prompt ?? request.instruction,
          program,
        },
      })
    } catch (error) {
      if (signal.aborted) return
      controller.abort()
      stopStream()
      const message = error instanceof Error ? error.message : ''
      const known = ANIMATION_CODE_ERROR_MESSAGES.has(message)
      if (!known) {
        handleServerError(error, t('Animation code generation failed.'))
      }
      update({
        ...idle,
        editorOpen: true,
        received: stream.received,
        failure: {
          requestId,
          message: known ? message : 'Animation code generation failed.',
          request,
          checkpoint,
          filename,
          status,
        },
      })
    } finally {
      unsubscribe()
    }
  }
  return { state, update, generate }
}
