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
import { describe, expect, test } from 'vitest'

import type { ChatCompletionRequest } from '../types'
import { createStreamRequestController } from './use-stream-request'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

class FakeStreamSource {
  readyState = 0
  closed = false
  streamed = false
  private listeners = new Map<
    string,
    Array<(event: Event & { data?: string; readyState?: number }) => void>
  >()

  addEventListener(
    type: string,
    listener: (event: Event & { data?: string; readyState?: number }) => void
  ) {
    const listeners = this.listeners.get(type) ?? []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  close() {
    this.closed = true
  }

  stream() {
    this.streamed = true
  }

  emit(
    type: string,
    data?: string,
    responseCode?: number,
    headers?: Record<string, string[]>
  ) {
    const event = Object.assign(new Event(type), {
      data,
      readyState: this.readyState,
      responseCode,
      headers,
    })
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }
}

const payload: ChatCompletionRequest = {
  model: 'test-model',
  messages: [{ role: 'user', content: 'hello' }],
  stream: true,
}

const noopCallbacks = {
  onUpdate: () => undefined,
  onComplete: () => undefined,
  onError: () => undefined,
}

describe('latest-wins stream request coordination', () => {
  test('reports an HTTP timeout even when the gateway returns HTML', async () => {
    const source = new FakeStreamSource()
    const errors: string[] = []
    const controller = createStreamRequestController({
      getHeaders: async () => ({}),
      createSource: () => source,
      setStreaming: () => undefined,
    })
    await controller.send(payload, {
      ...noopCallbacks,
      onError: (message) => errors.push(message),
    })
    source.emit('error', '<html>Gateway timeout</html>', 504)
    expect(errors).toEqual(['HTTP 504'])
    expect(source.closed).toBe(true)
  })

  test('treats an in-stream gateway error followed by [DONE] as one failure', async () => {
    const source = new FakeStreamSource()
    const events: string[] = []
    const controller = createStreamRequestController({
      getHeaders: async () => ({}),
      createSource: () => source,
      setStreaming: () => undefined,
    })
    await controller.send(payload, {
      onUpdate: (_, text) => events.push(text),
      onComplete: () => events.push('done'),
      onError: (message, code, requestId) =>
        events.push(`${requestId} ${code}: ${message}`),
    })
    source.emit('open', undefined, 200, {
      'x-oneapi-request-id': ['req-scene-2'],
      'x-upstream-request-id': ['provider-id'],
    })
    source.emit(
      'message',
      '{"choices":[{"delta":{"reasoning_content":"thinking"}}]}'
    )
    source.emit('message', '{"choices":[{"delta":{"content":"partial"}}]}')
    source.emit(
      'message',
      '{"error":{"message":"bad response status code 504","code":"bad_response_status_code"}}'
    )
    source.emit('message', '[DONE]')
    expect(source.closed).toBe(true)
    expect(events).toEqual([
      'thinking',
      'partial',
      'req-scene-2 bad_response_status_code: bad response status code 504',
    ])
  })

  test('reports a truncated response once when the stream closes before [DONE]', async () => {
    const source = new FakeStreamSource()
    const errors: string[] = []
    const controller = createStreamRequestController({
      getHeaders: async () => ({}),
      createSource: () => source,
      setStreaming: () => undefined,
    })
    await controller.send(payload, {
      ...noopCallbacks,
      onError: (message) => errors.push(message),
    })
    source.readyState = 2
    source.emit('readystatechange')
    source.emit('readystatechange')
    expect(errors).toEqual(['Connection closed'])
  })

  test('only creates a stream for the latest header request', async () => {
    const firstHeaders = deferred<Record<string, string>>()
    const secondHeaders = deferred<Record<string, string>>()
    let headerRequest = 0
    const sources: FakeStreamSource[] = []
    const controller = createStreamRequestController({
      getHeaders: () => {
        headerRequest += 1
        return headerRequest === 1
          ? firstHeaders.promise
          : secondHeaders.promise
      },
      createSource: () => {
        const source = new FakeStreamSource()
        sources.push(source)
        return source
      },
      setStreaming: () => undefined,
    })

    const first = controller.send(payload, noopCallbacks)
    const second = controller.send(payload, noopCallbacks)
    firstHeaders.resolve({ Authorization: 'Bearer stale' })
    await first
    expect(sources.length).toBe(0)

    secondHeaders.resolve({ Authorization: 'Bearer current' })
    await second
    expect(sources.length).toBe(1)
    expect(sources[0]?.streamed).toBe(true)
  })

  test('stop cancels a request that is still waiting for headers', async () => {
    const headers = deferred<Record<string, string>>()
    let sourceCount = 0
    const controller = createStreamRequestController({
      getHeaders: () => headers.promise,
      createSource: () => {
        sourceCount += 1
        return new FakeStreamSource()
      },
      setStreaming: () => undefined,
    })

    const request = controller.send(payload, noopCallbacks)
    controller.stop()
    headers.resolve({ Authorization: 'Bearer ignored' })
    await request

    expect(sourceCount).toBe(0)
  })

  test('dispose cancels a pending header request without a state update', async () => {
    const headers = deferred<Record<string, string>>()
    const streamingStates: boolean[] = []
    let sourceCount = 0
    const controller = createStreamRequestController({
      getHeaders: () => headers.promise,
      createSource: () => {
        sourceCount += 1
        return new FakeStreamSource()
      },
      setStreaming: (streaming) => streamingStates.push(streaming),
    })

    const request = controller.send(payload, noopCallbacks)
    controller.dispose()
    headers.resolve({ Authorization: 'Bearer ignored' })
    await request

    expect(sourceCount).toBe(0)
    expect(streamingStates).toEqual([false])
  })

  test('closes the previous source and ignores all of its later events', async () => {
    const nextHeaders = deferred<Record<string, string>>()
    let headerRequest = 0
    const sources: FakeStreamSource[] = []
    const updates: string[] = []
    const controller = createStreamRequestController({
      getHeaders: () => {
        headerRequest += 1
        if (headerRequest === 1) {
          return Promise.resolve({ Authorization: 'Bearer first' })
        }
        return nextHeaders.promise
      },
      createSource: () => {
        const source = new FakeStreamSource()
        sources.push(source)
        return source
      },
      setStreaming: () => undefined,
    })
    const callbacks = {
      onUpdate: (_type: 'reasoning' | 'content', chunk: string) =>
        updates.push(chunk),
      onComplete: () => undefined,
      onError: () => undefined,
    }

    await controller.send(payload, callbacks)
    const second = controller.send(payload, callbacks)
    expect(sources[0]?.closed).toBe(true)
    sources[0]?.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'stale' } }] })
    )

    nextHeaders.resolve({ Authorization: 'Bearer second' })
    await second
    sources[1]?.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'current' } }] })
    )

    expect(updates).toEqual(['current'])
  })
})
