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
interface RenderFrame {
  bitmap: ImageBitmap
  channels?: Float32Array<ArrayBuffer>[]
}

// Request a single bitmap at a time. Slow devices can take longer than the
// animation duration without dropping frames or changing the soundtrack.
export function readFrame(
  port: MessagePort,
  signal: AbortSignal,
  index: number
): Promise<RenderFrame> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const timer = window.setTimeout(fail, 15000)
    function cleanup() {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', fail)
      port.removeEventListener('message', receive)
      port.removeEventListener('messageerror', fail)
    }
    function fail() {
      cleanup()
      reject(new Error('Frame export interrupted'))
    }
    function receive(event: MessageEvent<RenderFrame>) {
      cleanup()
      resolve(event.data)
    }
    signal.addEventListener('abort', fail, { once: true })
    port.addEventListener('messageerror', fail)
    port.addEventListener('message', receive)
    port.postMessage(index)
  })
}
