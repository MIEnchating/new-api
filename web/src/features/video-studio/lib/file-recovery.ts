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
import { AnimationSourceError } from '../types'

export type RecoveryProgress = {
  filename: string
  attempt: number
  resuming: boolean
}

export class FileInterruption extends Error {
  constructor(
    message: string,
    readonly partial: string,
    readonly limit = false
  ) {
    super(message)
  }
}

// Only raise the ceiling for model families known to support long responses.
// Keep the previous limit for aliases, legacy models and compatibility gateways.
export function animationOutputLimit(model: string, protocol: string) {
  const name = model.trim().split('/').pop() ?? ''
  if (
    protocol === 'responses' &&
    /^(?:openai[.:])?(?:gpt-[5-9]|codex|o[34])(?:[-_.:]|$)/iu.test(name)
  ) {
    return 32768
  }
  if (
    protocol === 'messages' &&
    /^(?:anthropic[.:])?claude-(?:(?:opus|sonnet)-[45]|mythos|fable)(?:[-_.:]|$)/iu.test(
      name
    )
  ) {
    return 32000
  }
  return 8192
}

function waitForRetry(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, delay)
    const abort = () => {
      window.clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

// A single budget for the project, regardless of how many scenes it has.
export class FileRecovery {
  private attempts = 0

  constructor(
    private readonly signal: AbortSignal,
    private readonly onRecovery?: (progress: RecoveryProgress) => void
  ) {}

  async write<T>(
    filename: string,
    payload: ChatCompletionRequest,
    send: (request: ChatCompletionRequest, prefix: string) => Promise<string>,
    parse: (source: string) => T
  ): Promise<T> {
    let prefix = ''
    let request = payload
    while (true) {
      this.signal.throwIfAborted()
      try {
        const source = await send(request, prefix)
        this.signal.throwIfAborted()
        return parse(source)
      } catch (error) {
        this.signal.throwIfAborted()
        if (!this.onRecovery || this.attempts >= 2) throw error
        if (error instanceof FileInterruption) {
          prefix = error.partial
        } else if (prefix && error instanceof AnimationSourceError) {
          // An invalid splice must never reach the sandbox. Rebuild just this file.
          prefix = ''
        } else {
          throw error
        }
        this.attempts++
        this.onRecovery({
          filename,
          attempt: this.attempts,
          resuming: !!prefix,
        })
        if (error instanceof FileInterruption && !error.limit) {
          await waitForRetry(1000 * this.attempts, this.signal)
        }
        request = payload
        if (prefix) {
          request = {
            ...payload,
            messages: [
              ...payload.messages,
              { role: 'assistant', content: prefix },
              {
                role: 'user',
                content: `The stream stopped partway through ${filename}. Continue the same file. Start by repeating the final non-empty line exactly, completing it if it was cut mid-token, then supply only the missing code. Do not repeat earlier lines, wrap in Markdown or explain. Finish all blocks and keep the planned timing.`,
              },
            ],
          }
        }
      }
    }
  }
}
