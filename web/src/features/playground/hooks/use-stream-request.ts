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
import { useEffect, useState } from 'react'
import { SSE } from 'sse.js'

import { getFreshAuthHeaders } from '@/lib/api'

import { API_ENDPOINTS, ERROR_MESSAGES } from '../constants'
import {
  getStreamReadyStateError,
  isStreamClosedReadyState,
  isStreamDoneMessage,
  parseStreamErrorDetails,
  parseStreamMessageUpdates,
} from '../lib'
import type { ChatCompletionRequest } from '../types'

interface StreamEventSource {
  readyState?: number
  addEventListener: (
    type: string,
    listener: (
      event: Event & {
        data?: string
        readyState?: number
        responseCode?: number
        headers?: Record<string, string[]>
      }
    ) => void
  ) => void
  close: () => void
  stream: () => void
}

interface StreamRequestCallbacks {
  onUpdate: (type: 'reasoning' | 'content', chunk: string) => void
  onComplete: () => void
  onError: (error: string, errorCode?: string, requestId?: string) => void
}

interface StreamRequestControllerRuntime {
  getHeaders: () => Promise<Record<string, string>>
  createSource: (
    payload: ChatCompletionRequest,
    headers: Record<string, string>
  ) => StreamEventSource
  setStreaming: (streaming: boolean) => void
}

export function createStreamRequestController(
  runtime: StreamRequestControllerRuntime
) {
  let source: StreamEventSource | null = null
  let generation = 0

  const closeActiveSource = (target: StreamEventSource) => {
    target.close()
    if (source === target) {
      source = null
      runtime.setStreaming(false)
    }
  }

  const send = async (
    payload: ChatCompletionRequest,
    callbacks: StreamRequestCallbacks
  ) => {
    const requestGeneration = generation + 1
    generation = requestGeneration
    const previousSource = source
    source = null
    previousSource?.close()
    runtime.setStreaming(false)

    let headers: Record<string, string>
    try {
      headers = await runtime.getHeaders()
    } catch (error: unknown) {
      if (generation !== requestGeneration) return
      callbacks.onError(
        error instanceof Error
          ? error.message
          : ERROR_MESSAGES.STREAM_START_ERROR
      )
      return
    }
    if (generation !== requestGeneration) return

    const nextSource = runtime.createSource(payload, headers)
    source = nextSource
    runtime.setStreaming(true)
    let completed = false
    let requestId: string | undefined

    const isCurrent = () =>
      generation === requestGeneration && source === nextSource

    const handleError = (errorMessage: string, errorCode?: string) => {
      if (!isCurrent() || completed) return
      completed = true
      callbacks.onError(errorMessage, errorCode, requestId)
      closeActiveSource(nextSource)
    }

    nextSource.addEventListener('open', (event) => {
      if (!isCurrent() || completed) return
      const id = event.headers?.['x-oneapi-request-id']?.[0]
      if (id && /^[A-Za-z0-9_-]{1,128}$/u.test(id)) requestId = id
    })

    nextSource.addEventListener('message', (event) => {
      if (!isCurrent() || completed) return
      const data = event.data ?? ''
      if (isStreamDoneMessage(data)) {
        completed = true
        closeActiveSource(nextSource)
        callbacks.onComplete()
        return
      }

      try {
        const updates = parseStreamMessageUpdates(data, handleError)

        for (const update of updates) {
          callbacks.onUpdate(update.type, update.chunk)
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Failed to parse SSE message:', error)
        handleError(ERROR_MESSAGES.PARSE_ERROR)
      }
    })

    nextSource.addEventListener('error', (event) => {
      if (!isCurrent() || completed) return
      if (!isStreamClosedReadyState(nextSource.readyState)) {
        if (event.responseCode === 504 || event.responseCode === 524) {
          handleError(`HTTP ${event.responseCode}`)
          return
        }
        const { errorCode, errorMessage } = parseStreamErrorDetails(event.data)
        handleError(errorMessage, errorCode)
      }
    })

    nextSource.addEventListener('readystatechange', (event) => {
      if (!isCurrent() || completed) return
      const errorMessage = getStreamReadyStateError(
        event.readyState,
        nextSource
      )

      if (errorMessage) {
        handleError(errorMessage)
      } else if (isStreamClosedReadyState(event.readyState)) {
        // A clean HTTP close can still truncate a completion before [DONE].
        handleError(ERROR_MESSAGES.CONNECTION_CLOSED)
      }
    })

    try {
      if (!isCurrent()) return
      nextSource.stream()
    } catch (error: unknown) {
      if (!isCurrent() || completed) return
      // eslint-disable-next-line no-console
      console.error('Failed to start SSE stream:', error)
      handleError(ERROR_MESSAGES.STREAM_START_ERROR)
    }
  }

  const cancel = (notify: boolean) => {
    generation += 1
    const activeSource = source
    source = null
    activeSource?.close()
    if (notify) runtime.setStreaming(false)
  }

  const stop = () => cancel(true)
  const dispose = () => cancel(false)

  return { send, stop, dispose }
}

// The caller owns the stream lifetime. Chat disposes on unmount, while a
// multi-file animation keeps its own stream until completion or cancellation.
export function createChatStream(setStreaming: (active: boolean) => void) {
  const controller = createStreamRequestController({
    getHeaders: getFreshAuthHeaders,
    createSource: (payload, headers) =>
      new SSE(API_ENDPOINTS.CHAT_COMPLETIONS, {
        start: false,
        headers,
        method: 'POST',
        payload: JSON.stringify(payload),
      }) as StreamEventSource,
    setStreaming,
  })
  return {
    sendStreamRequest: (
      payload: ChatCompletionRequest,
      onUpdate: StreamRequestCallbacks['onUpdate'],
      onComplete: StreamRequestCallbacks['onComplete'],
      onError: StreamRequestCallbacks['onError']
    ) => controller.send(payload, { onUpdate, onComplete, onError }),
    stopStream: controller.stop,
    dispose: controller.dispose,
  }
}

export function useStreamRequest() {
  const [isStreaming, setIsStreaming] = useState(false)
  const [stream] = useState(() => createChatStream(setIsStreaming))
  useEffect(() => stream.dispose, [stream])
  return {
    sendStreamRequest: stream.sendStreamRequest,
    stopStream: stream.stopStream,
    isStreaming,
  }
}
