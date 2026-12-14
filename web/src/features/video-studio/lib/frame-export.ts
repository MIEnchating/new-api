/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
/*! Mediabunny © 2026-present Vanilagy and contributors. MPL-2.0 https://mozilla.org/MPL/2.0/
 * Unmodified source and license: https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.7.tgz
 */
import {
  AudioBufferSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
} from 'mediabunny'

import { MAX_VIDEO_BLOB_BYTES, type VideoSpec } from '../types'

interface RenderFrame {
  bitmap: ImageBitmap
  channels?: Float32Array<ArrayBuffer>[]
}

interface ExportRequest {
  spec: VideoSpec
  audio: boolean
  signal: AbortSignal
  begin: (port: MessagePort) => void
  progress: (percent: number) => void
}

// Request a single bitmap at a time. Slow devices can take longer than the
// animation duration without dropping frames or changing the soundtrack.
function readFrame(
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

export async function encodeFrames(
  request: ExportRequest
): Promise<Blob | null> {
  const { width, height, fps, durationSeconds } = request.spec
  const bitrate = Math.floor(
    Math.min(
      30_000_000,
      (MAX_VIDEO_BLOB_BYTES * 7) / durationSeconds,
      Math.max(2_000_000, width * height * fps * 0.19)
    )
  )
  const settings = { width, height, frameRate: fps, bitrate }
  const audioSettings = {
    numberOfChannels: 2,
    sampleRate: 48000,
    bitrate: 160000,
  }
  const avc =
    width % 2 === 0 &&
    height % 2 === 0 &&
    (await canEncodeVideo('avc', settings))
  if (!avc && !(await canEncodeVideo('vp9', settings))) return null
  const aac =
    request.audio && avc && (await canEncodeAudio('aac', audioSettings))
  if (request.audio && !aac && !(await canEncodeAudio('opus', audioSettings))) {
    return null
  }
  request.signal.throwIfAborted()

  const target = new BufferTarget()
  const format = avc
    ? new Mp4OutputFormat({ fastStart: false })
    : new WebMOutputFormat()
  const output = new Output({ target, format })
  let encodedBytes = 0
  const video = new VideoSampleSource({
    codec: avc ? 'avc' : 'vp9',
    bitrate,
    onEncodedPacket(packet) {
      encodedBytes += packet.byteLength
    },
  })
  output.addVideoTrack(video, { frameRate: fps })
  const audio = request.audio
    ? new AudioBufferSource({
        codec: aac ? 'aac' : 'opus',
        bitrate: audioSettings.bitrate,
      })
    : null
  if (audio) output.addAudioTrack(audio)
  const { port1, port2 } = new MessageChannel()
  try {
    await output.start()
    request.signal.throwIfAborted()
    port1.start()
    request.begin(port2)
    const count = Math.round(durationSeconds * fps)
    let last = 0
    for (let i = 0; i < count; i++) {
      const { bitmap, channels } = await readFrame(port1, request.signal, i)
      if (!(bitmap instanceof ImageBitmap)) throw new Error('Missing bitmap')
      try {
        if (bitmap.width !== width || bitmap.height !== height) {
          throw new Error('Invalid frame size')
        }
        if (i === 0 && audio) {
          const length = Math.round(durationSeconds * audioSettings.sampleRate)
          if (!Array.isArray(channels) || channels.length !== 2) {
            throw new Error('Missing audio')
          }
          const buffer = new AudioBuffer({
            length,
            numberOfChannels: 2,
            sampleRate: audioSettings.sampleRate,
          })
          for (const [channel, data] of channels.entries()) {
            if (!(data instanceof Float32Array) || data.length !== length) {
              throw new Error('Invalid audio')
            }
            buffer.copyToChannel(data, channel)
          }
          await audio.add(buffer)
          audio.close()
        }
        const sample = new VideoSample(bitmap, {
          timestamp: i / fps,
          duration: 1 / fps,
        })
        try {
          await video.add(sample)
        } finally {
          sample.close()
        }
      } finally {
        bitmap.close()
      }
      if (encodedBytes > MAX_VIDEO_BLOB_BYTES) {
        throw new RangeError('Video size limit')
      }
      const percent = Math.floor(((i + 1) * 99) / count)
      if (percent !== last) request.progress(percent)
      last = percent
    }
    await output.finalize()
    if (!target.buffer?.byteLength) throw new Error('Empty output')
    if (target.buffer.byteLength > MAX_VIDEO_BLOB_BYTES) {
      throw new RangeError('Video size limit')
    }
    return new Blob([target.buffer], { type: format.mimeType })
  } finally {
    port1.close()
    if (output.state === 'started') await output.cancel()
  }
}
