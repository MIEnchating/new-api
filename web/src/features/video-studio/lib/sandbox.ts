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
import {
  DEFAULT_VIDEO_SPEC,
  MAX_VIDEO_DIMENSION,
  MAX_VIDEO_DURATION_SECONDS,
  MAX_VIDEO_BLOB_BYTES,
  MAX_VIDEO_FPS,
  MAX_VIDEO_PIXEL_COUNT,
  MIN_VIDEO_DIMENSION,
  MIN_VIDEO_DURATION_SECONDS,
  MIN_VIDEO_FPS,
} from '../types'

export const VIDEO_SANDBOX_DOCUMENT = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; worker-src blob:; connect-src 'none'; font-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
html,body{width:100%;height:100%;margin:0;background:#03050b;overflow:hidden}
canvas{display:block;width:100%;height:100%;object-fit:contain;background:#03050b}
</style>
</head>
<body>
<canvas id="surface" width="${DEFAULT_VIDEO_SPEC.width}" height="${DEFAULT_VIDEO_SPEC.height}"></canvas>
<script>
(() => {
  'use strict';

  const initialSpec = ${JSON.stringify(DEFAULT_VIDEO_SPEC)};
  let width = initialSpec.width;
  let height = initialSpec.height;
  let duration = initialSpec.durationSeconds;
  let fps = initialSpec.fps;
  let frameCount = Math.max(1, Math.round(duration * fps));
  let frameInterval = 1000 / fps;
  const frameTimeoutMs = 1500;
  const canvas = document.getElementById('surface');
  const context = canvas.getContext('2d', { alpha: false });
  let worker = null;
  let workerUrl = '';
  let currentCode = '';
  let compileId = 0;
  let nextRequestId = 0;
  let pendingFrame = null;
  let frameTimeout = 0;
  let previewRequest = 0;
  let previewStartedAt = 0;
  let activeRenderId = 0;
  let renderFrameIndex = 0;
  let capturedFrameCount = 0;
  let recordingStartedAt = 0;
  let recorder = null;
  let mediaStream = null;
  let captureFrame = null;
  let recordingChunks = [];
  let recordingBytes = 0;
  let recordingFailed = false;
  let recordingTimer = 0;
  let disposed = false;

  function post(type, data) {
    parent.postMessage(Object.assign({ source: 'video-studio-sandbox', type }, data || {}), '*');
  }

  function isValidVideoSpec(spec) {
    return spec &&
      Number.isFinite(spec.durationSeconds) &&
      spec.durationSeconds >= ${MIN_VIDEO_DURATION_SECONDS} &&
      spec.durationSeconds <= ${MAX_VIDEO_DURATION_SECONDS} &&
      Number.isInteger(spec.durationSeconds * 100) &&
      Number.isInteger(spec.fps) &&
      spec.fps >= ${MIN_VIDEO_FPS} &&
      spec.fps <= ${MAX_VIDEO_FPS} &&
      Number.isInteger(spec.width) &&
      Number.isInteger(spec.height) &&
      spec.width >= ${MIN_VIDEO_DIMENSION} &&
      spec.height >= ${MIN_VIDEO_DIMENSION} &&
      spec.width <= ${MAX_VIDEO_DIMENSION} &&
      spec.height <= ${MAX_VIDEO_DIMENSION} &&
      spec.width * spec.height <= ${MAX_VIDEO_PIXEL_COUNT};
  }

  function applyVideoSpec(spec) {
    width = spec.width;
    height = spec.height;
    duration = spec.durationSeconds;
    fps = spec.fps;
    frameCount = Math.max(1, Math.round(duration * fps));
    frameInterval = 1000 / fps;
    canvas.width = width;
    canvas.height = height;
  }

  function stopPreviewLoop() {
    if (previewRequest) cancelAnimationFrame(previewRequest);
    previewRequest = 0;
  }

  function clearPendingFrame() {
    if (frameTimeout) clearTimeout(frameTimeout);
    frameTimeout = 0;
    pendingFrame = null;
  }

  function stopWorker() {
    clearPendingFrame();
    if (worker) worker.terminate();
    worker = null;
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    workerUrl = '';
  }

  function cleanupRecording() {
    if (recordingTimer) clearTimeout(recordingTimer);
    recordingTimer = 0;
    if (mediaStream) mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
    captureFrame = null;
    recorder = null;
    recordingChunks = [];
    recordingBytes = 0;
  }

  function reportRenderError(renderId, reason) {
    if (recordingFailed) return;
    recordingFailed = true;
    post('render-error', { renderId, reason });
    if (recordingTimer) clearTimeout(recordingTimer);
    recordingTimer = 0;
    if (recorder && recorder.state === 'recording') {
      try {
        recorder.stop();
        return;
      } catch {
        // A recorder that has already stopped still needs its tracks released.
      }
    }
    cleanupRecording();
    activeRenderId = 0;
    recordingFailed = false;
    startPreviewLoop();
  }

  function reportPreviewError(activeCompileId, reason) {
    stopPreviewLoop();
    stopWorker();
    post('preview-error', { compileId: activeCompileId, reason });
  }

  function schedulePreviewFrame() {
    if (disposed || !worker || activeRenderId || pendingFrame || previewRequest) return;
    previewRequest = requestAnimationFrame((now) => {
      previewRequest = 0;
      if (disposed || !worker || activeRenderId || pendingFrame) return;
      const time = ((now - previewStartedAt) / 1000) % duration;
      requestWorkerFrame(time, 'preview', 0);
    });
  }

  function startPreviewLoop() {
    if (disposed || activeRenderId || recordingFailed) return;
    if (!worker && currentCode) {
      createWorker(currentCode, compileId);
      return;
    }
    if (!worker) return;
    previewStartedAt = performance.now();
    schedulePreviewFrame();
  }

  function requestWorkerFrame(time, mode, frameIndex, renderId) {
    if (!worker) return;
    const id = ++nextRequestId;
    pendingFrame = { id, mode, frameIndex, renderId };
    frameTimeout = window.setTimeout(() => {
      if (!pendingFrame || pendingFrame.id !== id) return;
      const failedFrame = pendingFrame;
      clearPendingFrame();
      stopWorker();
      if (failedFrame.mode === 'render') {
        reportRenderError(failedFrame.renderId, 'frame-timeout');
      } else {
        post('preview-error', { compileId, reason: 'frame-timeout' });
      }
    }, frameTimeoutMs);
    try {
      worker.postMessage({ id, time, width, height });
    } catch {
      clearPendingFrame();
      if (mode === 'render') reportRenderError(renderId, 'worker-failed');
      else reportPreviewError(compileId, 'worker-failed');
    }
  }

  function requestRenderFrame(frameIndex) {
    if (
      !activeRenderId ||
      recordingFailed ||
      pendingFrame ||
      frameIndex <= renderFrameIndex ||
      frameIndex >= frameCount
    ) {
      return;
    }
    renderFrameIndex = frameIndex;
    requestWorkerFrame(
      frameIndex / fps,
      'render',
      frameIndex,
      activeRenderId
    );
  }

  function scheduleCaptureTick() {
    // Keep the output clock on the requested timeline even when drawing falls behind.
    if (
      !activeRenderId ||
      recordingFailed ||
      !recorder ||
      recorder.state !== 'recording'
    ) {
      return;
    }
    const elapsed = performance.now() - recordingStartedAt;
    const endDelay = duration * 1000 - elapsed;
    if (endDelay <= 0) {
      recorder.stop();
      return;
    }
    const nextFrameDelay =
      capturedFrameCount < frameCount
        ? capturedFrameCount * frameInterval - elapsed
        : endDelay;
    recordingTimer = window.setTimeout(() => {
      recordingTimer = 0;
      if (
        !activeRenderId ||
        recordingFailed ||
        !recorder ||
        recorder.state !== 'recording'
      ) {
        return;
      }
      const currentElapsed = performance.now() - recordingStartedAt;
      if (currentElapsed >= duration * 1000) {
        recorder.stop();
        return;
      }
      const frameIndex = Math.min(
        frameCount - 1,
        Math.floor(currentElapsed / frameInterval)
      );
      if (frameIndex >= capturedFrameCount) {
        if (captureFrame) captureFrame();
        capturedFrameCount = frameIndex + 1;
        post('render-progress', {
          renderId: activeRenderId,
          progress: Math.floor((capturedFrameCount / frameCount) * 100),
        });
        requestRenderFrame(frameIndex);
      }
      scheduleCaptureTick();
    }, Math.max(0, Math.min(nextFrameDelay, endDelay)));
  }

  function finishWorkerFrame(message) {
    if (!pendingFrame || message.id !== pendingFrame.id) {
      if (message.bitmap && typeof message.bitmap.close === 'function') message.bitmap.close();
      return;
    }

    const currentFrame = pendingFrame;
    clearPendingFrame();
    if (!(message.bitmap instanceof ImageBitmap)) {
      if (currentFrame.mode === 'render') reportRenderError(currentFrame.renderId, 'worker-failed');
      else reportPreviewError(compileId, 'worker-failed');
      return;
    }

    context.clearRect(0, 0, width, height);
    context.drawImage(message.bitmap, 0, 0, width, height);
    message.bitmap.close();

    if (workerUrl) {
      URL.revokeObjectURL(workerUrl);
      workerUrl = '';
    }

    if (currentFrame.mode === 'preview') {
      post('preview-ready', { compileId });
      schedulePreviewFrame();
      return;
    }

    if (!activeRenderId || currentFrame.renderId !== activeRenderId) return;
    if (currentFrame.frameIndex === 0 && recorder && recorder.state === 'inactive') {
      try {
        recorder.start(250);
      } catch {
        reportRenderError(activeRenderId, 'recording-failed');
      }
    }
  }

  function createWorker(code, requestedCompileId) {
    stopWorker();
    currentCode = code;
    const workerSource = [
      "'use strict';",
      'const renderFrame = (' + code + ');',
      'const width = ' + width + ';',
      'const height = ' + height + ';',
      'const canvas = new OffscreenCanvas(width, height);',
      'const context = canvas.getContext("2d", { alpha: false });',
      'self.onmessage = (event) => {',
      '  const data = event.data;',
      '  if (!data || !Number.isInteger(data.id) || !Number.isFinite(data.time)) return;',
      '  try {',
      '    if (!context) throw new Error("canvas-unavailable");',
      '    context.setTransform(1, 0, 0, 1, 0, 0);',
      '    context.globalAlpha = 1;',
      '    context.globalCompositeOperation = "source-over";',
      '    context.clearRect(0, 0, width, height);',
      '    context.beginPath();',
      '    context.save();',
      '    try { renderFrame(context, data.time, width, height); } finally { context.restore(); }',
      '    const bitmap = canvas.transferToImageBitmap();',
      '    self.postMessage({ type: "frame", id: data.id, bitmap }, [bitmap]);',
      '  } catch (error) {',
      '    self.postMessage({ type: "error", id: data.id });',
      '  }',
      '};',
    ].join(String.fromCharCode(10));

    try {
      workerUrl = URL.createObjectURL(
        new Blob([workerSource], { type: 'text/javascript' })
      );
      worker = new Worker(workerUrl);
    } catch {
      stopWorker();
      post('preview-error', { compileId: requestedCompileId, reason: 'sandbox-unavailable' });
      return;
    }

    worker.onmessage = (event) => {
      const message = event.data;
      if (!message || typeof message !== 'object') return;
      if (message.type === 'frame') {
        finishWorkerFrame(message);
        return;
      }
      if (message.type === 'error' && pendingFrame && message.id === pendingFrame.id) {
        const failedFrame = pendingFrame;
        clearPendingFrame();
        if (failedFrame.mode === 'render') reportRenderError(failedFrame.renderId, 'frame-failed');
        else reportPreviewError(requestedCompileId, 'frame-failed');
      }
    };
    worker.onerror = () => {
      const failedFrame = pendingFrame;
      clearPendingFrame();
      stopWorker();
      if (failedFrame && failedFrame.mode === 'render') {
        reportRenderError(failedFrame.renderId, 'worker-failed');
      } else {
        post('preview-error', { compileId: requestedCompileId, reason: 'compile-failed' });
      }
    };

    compileId = requestedCompileId;
    post('compile-started', { compileId });
    requestWorkerFrame(0, 'preview', 0);
  }

  function stopActiveRecorder() {
    if (recordingTimer) clearTimeout(recordingTimer);
    recordingTimer = 0;
    recordingFailed = true;
    if (recorder && recorder.state === 'recording') {
      try {
        recorder.stop();
      } catch {
        cleanupRecording();
      }
      return;
    }
    cleanupRecording();
  }

  function startRecording(renderId) {
    if (!worker || !context || activeRenderId) {
      post('render-error', { renderId, reason: 'preview-unavailable' });
      return;
    }
    if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      post('render-error', { renderId, reason: 'recording-unsupported' });
      return;
    }

    stopPreviewLoop();
    if (pendingFrame && pendingFrame.mode === 'preview') clearPendingFrame();
    activeRenderId = renderId;
    renderFrameIndex = -1;
    capturedFrameCount = 0;
    recordingFailed = false;
    recordingChunks = [];

    const mimeTypes = [
      'video/mp4;codecs="avc1.42E01E"',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const mimeType = mimeTypes.find((candidate) => MediaRecorder.isTypeSupported(candidate));

    try {
      mediaStream = canvas.captureStream(0);
      const track = mediaStream.getVideoTracks()[0];
      if (track && typeof track.requestFrame === 'function') {
        captureFrame = () => track.requestFrame();
      } else {
        mediaStream.getTracks().forEach((item) => item.stop());
        mediaStream = canvas.captureStream(fps);
        captureFrame = null;
      }

      const targetBitsPerSecond = Math.min(
        30000000,
        Math.max(2000000, Math.round(12000000 * (width * height / 2073600) * (fps / 30)))
      );
      const sizeLimitedBitrate = Math.floor(
        (${MAX_VIDEO_BLOB_BYTES} * 8 / duration) * 0.9
      );
      const videoBitsPerSecond = Math.min(targetBitsPerSecond, sizeLimitedBitrate);
      const recorderOptions = { videoBitsPerSecond };
      if (mimeType) recorderOptions.mimeType = mimeType;
      recorder = new MediaRecorder(mediaStream, recorderOptions);
      recorder.addEventListener('dataavailable', (event) => {
        if (recordingFailed || !event.data || event.data.size === 0) return;
        if (recordingBytes + event.data.size > ${MAX_VIDEO_BLOB_BYTES}) {
          reportRenderError(renderId, 'output-too-large');
          return;
        }
        recordingChunks.push(event.data);
        recordingBytes += event.data.size;
      });
      recorder.addEventListener('error', () => {
        reportRenderError(renderId, 'recording-failed');
      });
      recorder.addEventListener('start', () => {
        recordingStartedAt = performance.now();
        capturedFrameCount = 1;
        post('render-started', { renderId });
        if (captureFrame) captureFrame();
        post('render-progress', {
          renderId,
          progress: Math.floor((capturedFrameCount / frameCount) * 100),
        });
        scheduleCaptureTick();
      });
      recorder.addEventListener('stop', () => {
        const completedRecorder = recorder;
        const blobType = completedRecorder && completedRecorder.mimeType;
        const chunks = recordingChunks;
        const failed = recordingFailed;
        cleanupRecording();
        activeRenderId = 0;
        recordingFailed = false;

        if (!failed && chunks.length > 0) {
          const blob = new Blob(chunks, { type: blobType || 'video/webm' });
          if (blob.size > 0) post('render-complete', { renderId, blob });
          else post('render-error', { renderId, reason: 'empty-output' });
        } else if (!failed) {
          post('render-error', { renderId, reason: 'empty-output' });
        }
        startPreviewLoop();
      });
      requestRenderFrame(0);
    } catch {
      cleanupRecording();
      activeRenderId = 0;
      post('render-error', { renderId, reason: 'recording-unsupported' });
      startPreviewLoop();
      return;
    }

  }

  function handleParentMessage(event) {
    if (event.source !== parent || !event.data || event.data.source !== 'video-studio') return;
    const message = event.data;
    if (message.type === 'compile' && typeof message.code === 'string' && Number.isInteger(message.compileId)) {
      if (!isValidVideoSpec(message.spec)) {
        post('preview-error', { compileId: message.compileId, reason: 'invalid-video-spec' });
        return;
      }
      stopPreviewLoop();
      if (activeRenderId) stopActiveRecorder();
      activeRenderId = 0;
      applyVideoSpec(message.spec);
      compileId = message.compileId;
      createWorker(message.code, message.compileId);
      return;
    }
    if (message.type === 'render' && Number.isInteger(message.renderId)) {
      startRecording(message.renderId);
      return;
    }
    if (message.type === 'dispose') {
      disposed = true;
      stopPreviewLoop();
      stopWorker();
      stopActiveRecorder();
    }
  }

  if (!context || typeof OffscreenCanvas === 'undefined' || typeof Worker === 'undefined') {
    post('unsupported', { reason: 'sandbox-unavailable' });
  } else {
    window.addEventListener('message', handleParentMessage);
    post('ready');
  }
})()
</script>
</body>
</html>`

export const SAMPLE_ANIMATION_CODE = `function renderFrame(ctx, time, width, height) {
  const tau = Math.PI * 2
  const centerX = width * 0.73
  const centerY = height * 0.5

  const background = ctx.createLinearGradient(0, 0, width, height)
  background.addColorStop(0, '#07111f')
  background.addColorStop(0.55, '#10142b')
  background.addColorStop(1, '#03050b')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, width, height)

  const glow = ctx.createRadialGradient(centerX, centerY, 12, centerX, centerY, height * 0.62)
  glow.addColorStop(0, 'rgba(49,214,255,0.22)')
  glow.addColorStop(0.55, 'rgba(244,91,255,0.05)')
  glow.addColorStop(1, 'rgba(3,5,11,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  ctx.save()
  ctx.strokeStyle = 'rgba(112,174,255,0.09)'
  ctx.lineWidth = 1
  const drift = (time * 17) % 96
  for (let x = -height; x < width + height; x += 96) {
    ctx.beginPath()
    ctx.moveTo(x + drift, 0)
    ctx.lineTo(x - height + drift, height)
    ctx.stroke()
  }
  ctx.restore()

  ctx.save()
  ctx.translate(centerX, centerY)
  ctx.rotate(time * 0.12)
  for (let ring = 0; ring < 5; ring += 1) {
    const scale = 0.42 + ring * 0.135
    ctx.beginPath()
    ctx.ellipse(0, 0, height * scale, height * scale * 0.27, ring * 0.42, 0, tau)
    ctx.strokeStyle = ring % 2 === 0 ? 'rgba(49,214,255,0.68)' : 'rgba(244,91,255,0.48)'
    ctx.lineWidth = ring === 0 ? 3 : 1.4
    ctx.stroke()
  }
  for (let index = 0; index < 32; index += 1) {
    const angle = index * 2.399 + time * (0.22 + (index % 5) * 0.035)
    const radius = height * (0.18 + (index % 7) * 0.047)
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle * 1.3) * radius * 0.36
    const pulse = 2.2 + (Math.sin(time * 2 + index) + 1) * 1.8
    ctx.fillStyle = index % 4 === 0 ? '#F45BFF' : '#D9F8FF'
    ctx.beginPath()
    ctx.arc(x, y, pulse, 0, tau)
    ctx.fill()
  }
  ctx.restore()

  const entrance = Math.min(1, time / 1.2)
  ctx.globalAlpha = entrance
  ctx.textAlign = 'left'
  ctx.fillStyle = '#F45BFF'
  ctx.font = '600 22px system-ui, sans-serif'
  ctx.fillText('MOTION STUDY  /  001', width * 0.085, height * 0.31)
  ctx.fillStyle = '#F4F7FF'
  ctx.font = '700 84px system-ui, sans-serif'
  ctx.fillText('IDEAS', width * 0.085, height * 0.47)
  ctx.fillText('IN MOTION', width * 0.085, height * 0.58)
  ctx.fillStyle = 'rgba(218,229,246,0.76)'
  ctx.font = '400 27px system-ui, sans-serif'
  ctx.fillText('A study in light, rhythm, and form', width * 0.09, height * 0.67)
  ctx.globalAlpha = 1
}`
