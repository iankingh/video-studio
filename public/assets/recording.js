// Load the encoder only when exporting. Unsupported formats retain the live path.
async function tryFrameExport(options) {
  if (!window.VideoEncoder || !window.VideoDecoder) return null;
  try {
    const { encodeTimeline } = await import('./frame-export.mjs?v=flow1');
    options.signal.throwIfAborted();
    return await encodeTimeline(options);
  } catch (error) {
    options.signal.throwIfAborted();
    console.warn('逐幀編碼不可用，改用即時錄製', error);
    return null;
  }
}

// Only the canvas tracks belong to this job. The audio destination is reused.
function recordCanvas({ canvas, fps, audio, mime, bitrate, duration, frame, signal }) {
  return new Promise((resolve, reject) => {
    let recorder, raf, deadline, started;
    let finished = false, stopping = false;
    const chunks = [];
    let owned = [];

    function finish(error) {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', abort);
      cancelAnimationFrame(raf);
      clearTimeout(deadline);
      if (recorder) {
        recorder.onstop = recorder.onerror = recorder.ondataavailable = null;
        if (recorder.state !== 'inactive') {
          try { recorder.stop(); } catch (_) { /* already failed */ }
        }
      }
      owned.forEach(track => track.stop());
      if (error) reject(error);
      else resolve(new Blob(chunks, { type: recorder.mimeType || mime || 'video/webm' }));
    }

    function abort() { finish(new DOMException('已取消', 'AbortError')); }

    function stop() {
      if (finished || stopping) return;
      stopping = true;
      cancelAnimationFrame(raf);
      clearTimeout(deadline);
      try {
        if (recorder.state === 'inactive') throw Error('錄製意外停止');
        deadline = setTimeout(() => finish(Error('錄製結束逾時')), 10000);
        recorder.stop();
      } catch (err) { finish(err); }
    }

    function tick(now) {
      if (finished || stopping) return;
      const elapsed = Math.max(0, (now - started) / 1000);
      if (elapsed >= duration) return stop();
      try {
        frame(elapsed);
        raf = requestAnimationFrame(tick);
      } catch (err) { finish(err); }
    }

    try {
      if (signal.aborted) return abort();
      if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
        throw Error('此瀏覽器不支援影片錄製，請改用 Chrome 或 Edge');
      }
      signal.addEventListener('abort', abort, { once: true });
      const stream = canvas.captureStream(fps);
      owned = stream.getTracks();
      if (audio) audio.getAudioTracks().forEach(track => stream.addTrack(track));
      const opts = { videoBitsPerSecond: bitrate };
      if (mime) opts.mimeType = mime;
      try { recorder = new MediaRecorder(stream, opts); }
      catch (_) { recorder = new MediaRecorder(stream); }
      recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
      recorder.onerror = () => finish(Error('錄製失敗'));
      recorder.onstop = () => finish(stopping && chunks.length ? null : Error('影片不完整或沒有資料'));
      recorder.start(200);
      if (finished) return;
      started = performance.now();
      // Measure wall time, not a sum of capped frame intervals. A slow frame must
      // not extend the recording. The timer also ends jobs if RAF is throttled.
      deadline = setTimeout(stop, duration * 1000);
      tick(started);
    } catch (err) { finish(err); }
  });
}

async function recordedDuration(blob) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('無法讀取片長')), 6000);
      video.onloadedmetadata = () => { clearTimeout(timeout); resolve(); };
      video.onerror = () => { clearTimeout(timeout); reject(Error('影片格式無法讀取')); };
      video.src = url;
    });
    return await videoDuration(video);
  } finally {
    video.onloadedmetadata = video.onerror = null;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

function seekForExport(media, time, signal) {
  signal.throwIfAborted();
  if (!media.seeking && media.readyState >= 2 && Math.abs(media.currentTime - time) < .01) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(fail, 5000);
    function cleanup() {
      clearTimeout(timer);
      signal.removeEventListener('abort', fail);
      media.removeEventListener('seeked', ready);
      media.removeEventListener('error', fail);
    }
    function ready() { cleanup(); resolve(); }
    function fail() { cleanup(); reject(Error('無法定位素材，請重試')); }
    signal.addEventListener('abort', fail, { once: true });
    media.addEventListener('seeked', ready);
    media.addEventListener('error', fail);
    try { media.currentTime = time; } catch (_) { fail(); }
  });
}

if (typeof module !== 'undefined') module.exports = { recordCanvas };
