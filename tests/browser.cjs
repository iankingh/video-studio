// Opt-in integration tests. Run with Playwright and its Chromium installed.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const origin = 'http://localhost:8051';
const root = path.resolve(__dirname, '../public');
const long = process.argv.includes('--long');
const errors = [];

async function open(browser, tool, hooks, webmOnly = process.env.WEBM_ONLY) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  if (webmOnly) {
    await page.addInitScript(() => {
      const supports = MediaRecorder.isTypeSupported.bind(MediaRecorder);
      MediaRecorder.isTypeSupported = type => !/^video\/mp4/i.test(type) && supports(type);
    });
  }
  page.on('console', msg => { if (msg.text().includes('逐幀編碼不可用')) console.warn(msg.text()); });
  page.on('pageerror', err => { errors.push(err.message); console.error(err); });
  // Serve only local assets and expose the editor closure only in this test page.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const file = path.join(root, url.pathname, url.pathname.endsWith('/') ? 'index.html' : '');
    if (file.endsWith('/index.html')) {
      const html = await fs.readFile(file, 'utf8');
      return route.fulfill({ contentType: 'text/html', body: html.replace(
        "'use strict';", "'use strict'; window.editor = () => ({state," + hooks + "});"
      ) });
    }
    await route.fulfill({ path: file });
  });
  await page.goto(origin + '/' + tool + '/');
  await page.evaluate(() => window.editor().state.mode);
  if (tool !== 'privacyblur') await page.evaluate(() => {
    const encode = window.tryFrameExport;
    window.tryFrameExport = async options => {
      window.lastFrameExport = undefined;
      const original = options.draw;
      let count = 0;
      options.draw = (t, frames) => {
        // Simulate an expensive frame. An elapsed-time recorder would skip several frames here.
        if (count++ === 8) {
          const until = performance.now() + 180;
          while (performance.now() < until) {}
        }
        original(t, frames);
      };
      const blob = await encode(options);
      window.attemptedExport = { duration: options.duration, mime: options.mime };
      window.lastFrameExport = blob && { count, fps: options.fps, duration: options.duration };
      return blob;
    };
  });
  return page;
}

async function makeClip(page, ms) {
  return Buffer.from(await page.evaluate(async ({ duration, mp4 }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 320;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(24);
    const ac = new AudioContext();
    const dest = ac.createMediaStreamDestination();
    const silence = ac.createBufferSource();
    silence.buffer = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    silence.loop = true;
    silence.connect(dest);
    silence.start();
    stream.addTrack(dest.stream.getAudioTracks()[0]);
    const recorder = new MediaRecorder(stream, { mimeType: mp4 ? 'video/mp4' : 'video/webm;codecs=vp8,opus' });
    const chunks = [];
    recorder.ondataavailable = e => chunks.push(e.data);
    const done = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    const start = performance.now();
    const draw = () => {
      const time = performance.now() - start;
      ctx.fillStyle = time < 1000 ? '#e11d48' : '#059669';
      ctx.fillRect(0, 0, 180, 320);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 10, (time / 10) % 180, 10);
    };
    draw();
    const timer = setInterval(draw, 40);
    await new Promise(resolve => setTimeout(resolve, duration));
    clearInterval(timer);
    recorder.stop();
    await done;
    await ac.close();
    stream.getTracks().forEach(t => t.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  }, { duration: ms, mp4: !!process.env.MP4_INPUT }));
}

async function probe(page, at = 0) {
  const result = await page.evaluate(async seek => {
    const url = editor().state.exportedUrl || editor().state.lastExportUrl;
    if (!url) throw Error('No file: ' + document.body.innerText.slice(-350));
    const blob = await (await fetch(url)).blob();
    const video = document.createElement('video');
    video.src = url;
    await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = reject; });
    const duration = await videoDuration(video);
    if (seek) {
      await new Promise(resolve => {
        video.onseeked = resolve;
        video.currentTime = seek;
      });
    }
    video.muted = true;
    const firstFrame = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('No decoded frame')), 5000);
      video.requestVideoFrameCallback(() => { clearTimeout(timeout); resolve(); });
    });
    await video.play();
    await firstFrame;
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(video, 0, 0, 100, 100);
    const rgb = [...ctx.getImageData(50, 50, 1, 1).data].slice(0, 3);
    const audio = video.captureStream().getAudioTracks().length;
    video.pause();
    return { duration, audio, rgb, mime: blob.type, width: video.videoWidth, height: video.videoHeight, bytes: blob.size };
  }, at);
  if (process.env.WEBM_ONLY) assert.match(result.mime, /^video\/webm/i);
  return result;
}

function silentTrack() {
  const buffer = Buffer.alloc(44 + 12 * 48000 * 2);
  buffer.write('RIFF'); buffer.write('WAVEfmt ', 8); buffer.write('data', 36);
  for (const [at, n] of [[4, buffer.length - 8], [16, 16], [24, 48000], [28, 96000], [40, buffer.length - 44]]) {
    buffer.writeUInt32LE(n, at);
  }
  for (const [at, n] of [[20, 1], [22, 1], [32, 2], [34, 16]]) buffer.writeUInt16LE(n, at);
  return { name: 'silent.wav', mimeType: 'audio/wav', buffer };
}

async function verifyFrames(page, expected) {
  const fallback = await page.evaluate(async () => {
    const attempt = window.attemptedExport;
    if (window.lastFrameExport !== null || !attempt?.mime.startsWith('video/mp4')) return null;
    const { canEncodeAudio } = await import('../assets/vendor/mediabunny.min.mjs');
    return await canEncodeAudio('aac', { sampleRate: 48000, numberOfChannels: 2 }) ? null : attempt;
  });
  if (fallback && expected == null) {
    const file = await probe(page);
    assert.match(file.mime, /^video\/mp4/i);
    assert.equal(file.audio, 1);
    assert.ok(Math.abs(file.duration - fallback.duration) < .35);
    assert.ok(file.width > 0 && file.height > 0 && file.bytes > 0);
    console.log('No AAC encoder, verified real-time MP4', file);
    return;
  }
  const result = await page.evaluate(async () => {
    const job = window.lastFrameExport;
    if (!job) throw Error('Unexpected real-time fallback');
    const { Input, ALL_FORMATS, BlobSource, EncodedPacketSink, CanvasSink } = await import('../assets/vendor/mediabunny.min.mjs');
    const blob = await (await fetch(editor().state.exportedUrl)).blob();
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    const times = [];
    for await (const packet of new EncodedPacketSink(track).packets()) times.push(packet.timestamp);
    times.sort((a,b) => a-b);
    // The white bar grows 100 source pixels per second for the first 1.8s.
    // Decode the actual Shorts file to catch freezes even with perfect timestamps.
    const motion = [];
    if (editor().state.clips && editor().state.clips.length === 1) {
      const sink = new CanvasSink(track, { width: 180, height: 320, fit: 'fill', poolSize: 1 });
      for await (const frame of sink.canvasesAtTimestamps([.15, .35, .55, .75, .95, 1.15, 1.35])) {
        const row = frame.canvas.getContext('2d').getImageData(0, 15, 180, 1).data;
        let width = 0;
        for (let j = 0; j < row.length; j += 4) if (row[j] > 190 && row[j+1] > 190) width++;
        motion.push(width);
      }
    }
    input.dispose();
    return { ...job, actual: times.length, motion,
      jitter: Math.max(...times.map((ts, i) => Math.abs(ts - times[0] - i / job.fps))) };
  });
  console.log('Frame timing after 180ms stall', result);
  assert.equal(result.actual, expected ?? Math.ceil(result.duration * result.fps - 1e-6));
  assert.equal(result.count, result.actual);
  assert.ok(result.motion.every((width, i) => i === 0 || width > result.motion[i - 1]));
  assert.ok(result.jitter <= .0011);
}

async function checkDual(page, file) {
  await page.setInputFiles('#fileInputMulti', file);
  await page.waitForFunction(() => !document.querySelector('#shortsHead').disabled);
  const offset = long ? 60 : 1.2;
  await page.evaluate(t => editor().renderFrameAt(t), offset);
  if (!long) {
    await page.setInputFiles('#fileInputBgm', silentTrack());
    await page.waitForFunction(() => editor().state.bgm.loaded);
  }
  await page.check('#shortsMute');
  await page.click('#shortsHere');
  await page.waitForFunction(() => !editor().state.isExporting);
  const part = await probe(page);
  console.log('Shorts from playhead', part);
  assert.equal(part.audio, 0);
  assert.ok(part.rgb[1] > part.rgb[0]);
  assert.ok(Math.abs(part.duration - (file.seconds - offset)) < .35);
  assert.equal(await page.evaluate(() => editor().state.currentTime), offset);
  await page.click('#btnCloseModal');
  await page.uncheck('#shortsMute');
  await page.click('#shortsHead');
  await page.waitForFunction(() => !editor().state.isExporting, null, { timeout: long ? 240000 : 75000 });
  const full = await probe(page);
  console.log('Shorts from start', full);
  assert.equal(full.audio, 1);
  assert.ok(full.rgb[0] > full.rgb[1]);
  assert.ok(full.duration <= 59 && full.duration > Math.min(59, file.seconds) - .35);
  assert.equal(full.width / full.height, 9 / 16);
  await verifyFrames(page);
  await page.click('#btnCloseModal');
  await page.click('#btnExport');
  await page.click('#btnCancelModal');
  await page.waitForFunction(() => !editor().state.isExporting);
  assert.ok(await page.locator('#exportResultBox').isHidden());
  if (!long) {
    await page.selectOption('#selectSpeed', '2');
    await page.click('#btnExport');
    await page.waitForFunction(() => !editor().state.isExporting);
    const retry = await probe(page);
    console.log('Regular export after cancel, 2x + BGM', retry);
    assert.equal(retry.width / retry.height, 16 / 9);
    assert.equal(retry.audio, 1);
    assert.ok(Math.abs(retry.duration - 1.5) < .25);
    await page.click('#btnCloseModal');
    await page.check('#shortsMute');
    await page.click('#shortsHere');
    await page.waitForFunction(() => !editor().state.isExporting);
    const fast = await probe(page);
    console.log('Shorts 2x near end', fast);
    assert.ok(fast.duration < .55 && fast.duration > .1);
    assert.equal(fast.audio, 0);
    await page.click('#btnCloseModal');
    await page.selectOption('#selectSpeed', '1');
    const split = await page.evaluate(async () => {
      const { state, renderFrameAt, startPlayback, pausePlayback, computeTimelineLayout, splitAtPlayhead } = editor();
      renderFrameAt(1.2);
      splitAtPlayhead();
      renderFrameAt(.9);
      await startPlayback();
      const video = state.clips[0].videoEl;
      let jumps = 0;
      video.addEventListener('seeking', () => jumps++);
      const deadline = performance.now() + 1800;
      while (performance.now() < deadline && (state.currentTime < 1.45 || video.currentTime < 1.3)) {
        await new Promise(requestAnimationFrame);
      }
      await new Promise(requestAnimationFrame);
      const info = { time: video.currentTime, timeline: state.currentTime, paused: video.paused,
        total: computeTimelineLayout().totalDur, original: state.clips[0].duration, jumps };
      pausePlayback();
      return info;
    });
    console.log('DualCut split playback', split);
    assert.equal(split.jumps, 0);
    assert.ok(!split.paused && split.time > 1.2 && Math.abs(split.timeline - split.time) < .15);
    assert.ok(Math.abs(split.total - split.original) < .001);
    await page.click('#btnExport');
    await page.waitForFunction(() => !editor().state.isExporting);
    await verifyFrames(page);
    const joined = await probe(page, 1.45);
    assert.ok(joined.rgb[1] > joined.rgb[0]);
    assert.equal(joined.audio, 1);
  }
}

async function main() {
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    if (process.env.FLOW_ONLY) return await checkFlow(browser);
    const dual = await open(browser, 'dualcut', 'renderFrameAt, startPlayback, pausePlayback, computeTimelineLayout, splitAtPlayhead');
    const seconds = long ? 62 : 3;
    for (const width of [390, 1440]) {
      await dual.setViewportSize({ width, height: 900 });
      const box = await dual.locator('.shorts-tools').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
      if (process.env.SHOTS) await dual.locator('.shorts-tools').screenshot({ path: path.join(process.env.SHOTS, 'shorts-' + width + '.png') });
    }
    const buffer = await makeClip(dual, seconds * 1000);
    console.log('Fixture size', buffer.length);
    const ext = process.env.MP4_INPUT ? 'mp4' : 'webm';
    const file = { name: 'fixture.' + ext, mimeType: 'video/' + ext, buffer, seconds };
    await checkDual(dual, file);
    await dual.close();
    if (!long) {
      await checkFlow(browser);
      await checkOtherEditors(browser, file);
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}
main().catch(err => { console.error(err); process.exitCode = 1; });

async function checkFlow(browser) {
  const auto = await open(browser, 'autocut', 'getCutTimelineLayout, startPlayback, pausePlayback, timelineReferenceDuration', true);
  const webm = true;
  // 70 distinct pictures plus an intentionally longer silent track.
  const bytes = await auto.evaluate(async webm => {
    const m = await import('../assets/vendor/mediabunny.min.mjs');
    const target = new m.BufferTarget();
    const output = new m.Output({ target, format: webm ? new m.WebMOutputFormat() : new m.Mp4OutputFormat() });
    const c = document.createElement('canvas');
    c.width = 320; c.height = 180;
    const ctx = c.getContext('2d');
    const video = new m.CanvasSource(c, { codec: webm ? 'vp8' : 'avc', bitrate: 1000000 });
    const audio = new m.AudioBufferSource({ codec: webm ? 'opus' : 'aac', bitrate: 96000 });
    output.addVideoTrack(video, { frameRate: 30 });
    output.addAudioTrack(audio);
    await output.start();
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = 'black'; ctx.fillRect(0, 0, 320, 180);
      ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 4 + i * 4, 180);
      await video.add(i / 30, 1 / 30);
    }
    await audio.add(new AudioBuffer({ numberOfChannels: 2, length: 48000 * 4, sampleRate: 48000 }));
    await output.finalize();
    return Array.from(new Uint8Array(target.buffer));
  }, webm);
  const ext = webm ? 'webm' : 'mp4';
  await auto.setInputFiles('#fileInputVideos', { name: 'tail.' + ext, mimeType: 'video/' + ext, buffer: Buffer.from(bytes) });
  await auto.waitForFunction(() => editor().state.sources.length);
  await auto.click('#modeBtnBeatSync');
  await auto.setInputFiles('#fileInputBgm', silentTrack());
  await auto.waitForFunction(() => editor().state.segments.length > 0);
  assert.equal(await auto.inputValue('#beatFill'), 'flow');
  await auto.selectOption('#selectTransition', '0.2');
  const info = await auto.evaluate(async () => {
    const { state, getCutTimelineLayout, timelineReferenceDuration, startPlayback, pausePlayback } = editor();
    const { items, totalDur } = getCutTimelineLayout();
    const v = state.sources[0].decks[0];
    state.currentTime = 1.87;
    await startPlayback();
    let jumps = 0;
    v.addEventListener('seeking', () => jumps++);
    await new Promise(resolve => setTimeout(resolve, 290));
    const result = { totalDur, timeline: timelineReferenceDuration(), jumps, rate: v.playbackRate, time: v.currentTime,
      paused: v.paused, continuous: items.every(i => i.full && i.rate === 1 && i.deck === 0) };
    pausePlayback();
    return result;
  });
  console.log('Flow preview', info);
  assert.ok(info.continuous && info.jumps === 0 && !info.paused && info.time > 2 && info.rate === 1);
  assert.ok(Math.abs(info.totalDur - 70 / 30) < .01 && info.timeline === info.totalDur);
  await auto.click('#btnExport');
  await auto.waitForFunction(() => !editor().state.isExporting);
  const out = await probe(auto);
  assert.ok(out.audio === 1 && Math.abs(out.duration - 70 / 30) < .06);
  const widths = await auto.evaluate(async () => {
    const m = await import('../assets/vendor/mediabunny.min.mjs');
    const blob = await (await fetch(editor().state.exportedUrl)).blob();
    const input = new m.Input({ source: new m.BlobSource(blob), formats: m.ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    const widths = [];
    for await (const frame of new m.CanvasSink(track, { width: 320, poolSize: 1 }).canvases()) {
      const row = frame.canvas.getContext('2d').getImageData(0, 90, 320, 1).data;
      let pixels = 0;
      for (let i = 0; i < row.length; i += 4) if (row[i] > 128) pixels++;
      widths.push(pixels);
    }
    input.dispose();
    return widths;
  });
  console.log('Flow decoded frames', widths.length, 'first / last width', widths[0], widths.at(-1));
  assert.equal(widths.length, 70);
  assert.ok(widths.every((w, i) => Math.abs(w - (4 + i * 4)) <= 1));
  await auto.click('#btnCloseModal');
  await auto.selectOption('#beatFill', 'slow');
  assert.equal(await auto.evaluate(() => editor().getCutTimelineLayout().totalDur), 12);
  await auto.selectOption('#beatFill', 'flow');
  assert.equal(await auto.evaluate(() => editor().getCutTimelineLayout().totalDur), info.totalDur);
  await auto.close();
}

async function checkOtherEditors(browser, file) {
  const auto = await open(browser, 'autocut',
    'computeBeatSyncSegments, computeSilenceSegments, computeHighlightSegments, updateAllUI, getCutTimelineLayout, runAnalysisWorkflow, analyzeSourceAudio, renderPreviewAt, startPlayback, pausePlayback');
  await auto.setInputFiles('#fileInputVideos', file);
  await auto.waitForFunction(() => editor().state.sources.length);
  const cancelled = await auto.evaluate(async () => {
    const { state, runAnalysisWorkflow } = editor();
    const src = state.sources[0];
    const old = state.segments = [{ id: 42, enabled: true, sourceId: src.id, start: 0, end: .6 }];
    const job = runAnalysisWorkflow();
    document.querySelector('#btnCancelModal').click();
    await job;
    return state.segments === old && !state.isAnalyzing;
  });
  assert.ok(cancelled);
  const editing = await auto.evaluate(() => {
    const { state, computeSilenceSegments, computeHighlightSegments, computeBeatSyncSegments } = editor();
    const db = Array(250).fill(-20);
    // Bridge a natural pause, remove a long gap, preserve the short word after it.
    db.fill(-60, 48, 78);
    db.fill(-60, 135, 210);
    db.fill(-60, 220);
    const speech = computeSilenceSegments({ hasAudio: true, duration: 5, audioDb: db, audioStepSec: .02 });
    const highlights = computeHighlightSegments({ hasAudio: true, duration: 24, audioStepSec: .1,
      audioEnergy: Array(240).fill(1) });
    const original = state.sources[0].duration;
    state.sources[0].duration = 16;
    Object.assign(state.bgm, { loaded: true, duration: 12, beats: Array.from({length: 25}, (_, i) => i * .48) });
    const beats = computeBeatSyncSegments();
    state.sources[0].duration = original;
    Object.assign(state.bgm, { loaded: false, duration: 0, beats: [] });
    return { speech, highlights, beats };
  });
  assert.deepEqual(editing.speech.map(s => [s.start, s.end]), [[0, 2.94], [3.96, 4.64]]);
  assert.equal(editing.highlights.length, 1);
  assert.equal(editing.highlights[0].end, 9.6);
  assert.ok(editing.beats.length > 3 && editing.beats.every((s, i, list) => !i || s.start === list[i-1].end));
  assert.equal(editing.beats.at(-1).end, 12);
  const scenes = await auto.evaluate(async () => {
    const { state, updateAllUI, startPlayback, pausePlayback } = editor();
    const src = state.sources[0];
    state.segments = [0, .3, .6, .9, 1.2].map((start, i) => ({
      id: i, sourceId: src.id, enabled: true, label: 'scene', start, end: start + .3
    }));
    state.currentTime = 0;
    updateAllUI();
    await startPlayback();
    let seeks = 0;
    src.decks[0].addEventListener('seeking', () => seeks++);
    await new Promise(resolve => setTimeout(resolve, 1030));
    const result = { seeks, time: src.decks[0].currentTime, paused: src.decks[0].paused };
    pausePlayback();
    return result;
  });
  console.log('AutoCut continuous scenes', scenes);
  assert.equal(scenes.seeks, 0);
  assert.ok(!scenes.paused && scenes.time > .9);
  await auto.click('#modeBtnBeatSync');
  await auto.setInputFiles('#fileInputBgm', silentTrack());
  await auto.waitForFunction(() => editor().state.bgm.loaded && editor().state.segments.length);
  await auto.selectOption('#selectTransition', '0.2');
  const timing = await auto.evaluate(() => {
    const { state, getCutTimelineLayout, updateAllUI } = editor();
    const layout = getCutTimelineLayout();
    const last = state.segments.at(-1);
    const beats = state.segments;
    state.segments = Array.from({ length: 1000 }, (_, i) => ({ ...beats[0], id: i }));
    updateAllUI();
    const cached = getCutTimelineLayout();
    const elapsed = performance.now();
    for (let i = 0; i < 3000; i++) if (getCutTimelineLayout() !== cached) throw Error('cache miss');
    const lookupMs = performance.now() - elapsed;
    const src = state.sources[0];
    state.segments = [0, 1, 2].map(i => ({
      sourceId: src.id, enabled: true, id: i, label: 'segment ' + i,
      start: 0, end: i ? 1 : .6, beatStart: i, beatEnd: i + 1
    }));
    updateAllUI();
    return { end: last.beatEnd, total: layout.totalDur, lookupMs };
  });
  assert.ok(Math.abs(timing.end - timing.total) < .001);
  console.log('AutoCut beat grid', timing);
  for (const fill of ['slow', 'hold']) {
    await auto.selectOption('#beatFill', fill);
    const result = await auto.evaluate(async () => {
      const { state, renderPreviewAt, startPlayback, pausePlayback } = editor();
      state.currentTime = .8;
      renderPreviewAt(.8);
      await startPlayback();
      const d = state.sources[0].decks[0];
      const result = { time: d.currentTime, rate: d.playbackRate, held: d.paused };
      pausePlayback();
      return result;
    });
    console.log(fill, result);
    assert.ok(Math.abs(result.time - (fill === 'slow' ? .48 : .6)) < .05);
    assert.equal(result.held, fill === 'hold');
    await auto.click('#btnExport');
    await auto.waitForFunction(() => !editor().state.isExporting);
    const output = await probe(auto);
    assert.ok(Math.abs(output.duration - 3) < .25);
    assert.equal(output.audio, 1);
    assert.equal(await auto.evaluate(() => editor().state.sources[0].decks[0].playbackRate), 1);
    console.log('AutoCut export', fill, output);
    await auto.click('#btnCloseModal');
  }
  await auto.evaluate(() => {
    const { state, updateAllUI } = editor();
    state.segments = Array.from({ length: 4 }, (_, i) => {
      const start = i % 2 ? 1.5 : .25;
      return { id: i, sourceId: state.sources[0].id, enabled: true, label: 'cut ' + i,
        start, end: start + .5, beatStart: i * .5, beatEnd: (i + 1) * .5 };
    });
    updateAllUI();
  });
  await auto.click('#btnExport');
  await auto.waitForFunction(() => !editor().state.isExporting);
  const fade = await probe(auto);
  await verifyFrames(auto, 60);
  assert.ok(Math.abs(fade.duration - 2) < .2);
  const frames = await auto.evaluate(async () => {
    const video = document.createElement('video');
    video.src = editor().state.exportedUrl;
    video.muted = true;
    video.width = 320;
    video.style.cssText = 'position:fixed;top:0;left:0;z-index:9999';
    document.body.append(video);
    // First measure uninterrupted real-time playback, then sample pixels separately.
    await video.play();
    await new Promise(resolve => { video.onended = resolve; });
    const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
    video.currentTime = 0;
    video.playbackRate = .5;
    const ctx = document.createElement('canvas').getContext('2d');
    const colors = [];
    const timestamps = [];
    const onFrame = (_, meta) => {
      timestamps.push(meta.mediaTime);
      // Sample the dominant color within each beat, away from the crossfade.
      if (meta.mediaTime % .5 > .16 && meta.mediaTime % .5 < .34) {
        ctx.drawImage(video, 0, 0, 100, 100);
        const [r, g] = ctx.getImageData(50, 50, 1, 1).data;
        colors[Math.floor(meta.mediaTime / .5)] = r > g ? 'red' : 'green';
      }
      video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
    await video.play();
    await new Promise(resolve => { video.onended = resolve; });
    video.remove();
    return { colors, totalVideoFrames, droppedVideoFrames, samples: timestamps.length };
  });
  console.log('Four beats with fades', fade.duration, frames);
  assert.ok(frames.totalVideoFrames >= 50);
  assert.deepEqual(frames.colors, ['red', 'green', 'red', 'green']);
  if (process.env.PROFILE_AUDIO) await profileAudio(auto);
  await auto.close();

  const privacy = await open(browser, 'privacyblur',
    'renderFaceTracksUI, getActiveRegions, renderFrame, renderFrameOffscreen, ctx, exportStageCtx, exportStageCanvas, exportRawCanvas, el');
  await privacy.setInputFiles('#videoFileInput', file);
  await privacy.waitForFunction(() => editor().state.mode === 'video' && editor().el.video.readyState >= 2);
  // Deterministic tracks isolate masking from face detector accuracy.
  await privacy.evaluate(() => {
    const { state, renderFaceTracksUI, exportRawCanvas, exportStageCanvas } = editor();
    state.hasScannedVideo = true;
    state.facePadding = 0;
    state.showGuides = false;
    state.maskStyle = 'solid';
    state.solidColor = '#000000';
    for (const c of [exportRawCanvas, exportStageCanvas]) { c.width = 180; c.height = 320; }
    state.faceTracks = [40, 50].map((x, i) => ({
      id: 'face-' + i, label: 'face ' + i, enabled: true, count: 7,
      samples: Array.from({ length: 7 }, (_, k) => ({
        x: i && (k === 0 || k >= 4) ? 130 : x, y: 110, w: 90, h: 100, t: k / 2
      }))
    }));
    renderFaceTracksUI();
  });
  await privacy.locator('.face-policy').nth(0).selectOption('blur', { force: true });
  await privacy.locator('.face-policy').nth(1).selectOption('clear', { force: true });
  await privacy.evaluate(() => document.querySelector('#toggleAutoProtectLead').click());
  const dominant = await privacy.evaluate(() => {
    const { state, getActiveRegions } = editor();
    const other = state.faceTracks.pop();
    const protectedFace = getActiveRegions(1)[0].enabled;
    state.faceTracks[0].manual = false;
    const automatic = getActiveRegions(1)[0].enabled;
    state.faceTracks[0].manual = true;
    state.faceTracks.push(other);
    return { protectedFace, automatic };
  });
  assert.deepEqual(dominant, { protectedFace: true, automatic: false });
  const checked = await privacy.evaluate(() => {
    const { state, renderFrame, renderFrameOffscreen, getActiveRegions, ctx, exportStageCtx, el } = editor();
    const checks = [];
    for (const style of ['solid', 'blur', 'pixelate']) {
      state.maskStyle = style;
      for (const t of [0, .5, 1, 2.5]) {
        state.currentTime = t;
        renderFrame();
        renderFrameOffscreen(t, el.video);
        const pixel = c => [...c.getImageData(90, 160, 1, 1).data].slice(0, 3);
        const regions = getActiveRegions(t);
        checks.push({ style, preview: pixel(ctx), output: pixel(exportStageCtx), flags: regions.map(r => r.enabled) });
      }
    }
    state.maskStyle = 'solid';
    return checks;
  });
  for (const c of checked) {
    assert.deepEqual(c.flags, [true, false]);
    assert.deepEqual(c.preview, c.output);
    if (c.style === 'solid') assert.deepEqual(c.output, [0, 0, 0]);
  }
  await privacy.click('#btnExportHeader');
  await privacy.waitForFunction(() => !editor().state.activeJob);
  const output = await probe(privacy, .8);
  console.log('PrivacyBlur overlap', checked.length, 'checks, video', output);
  assert.ok(output.rgb.every(n => n < 15));
  assert.equal(output.audio, 1);
  const manualBox = await privacy.evaluate(() => {
    const { state, renderFrameOffscreen, exportStageCtx, el } = editor();
    const sample = () => {
      renderFrameOffscreen(0, el.video);
      return [...exportStageCtx.getImageData(150, 160, 1, 1).data].slice(0, 3);
    };
    const before = sample();
    state.manualMasks.push({ id: 'test', enabled: true, startTime: 0, endTime: 3,
      shape: 'rect', keyframes: [{ t: 0, x: 130, y: 120, w: 40, h: 80 }] });
    return [before, sample()];
  });
  assert.ok(manualBox[0].some(n => n > 100));
  assert.deepEqual(manualBox[1], [0, 0, 0]);
  await privacy.evaluate(() => {
    window.VideoEncoder = undefined;
    window.AudioContext = class { constructor() { throw Error('Test audio failure'); } };
  });
  await privacy.click('#btnExportHeader');
  await privacy.waitForFunction(() => !editor().state.activeJob);
  assert.ok(await privacy.getByText('無法保留原音', { exact: false }).isVisible());
  assert.ok(await privacy.locator('#exportResultCard').isHidden());
  await privacy.close();
}

// Measure external buffer allocations separately from the JS heap or whole process.
async function profileAudio(page) {
  const session = await page.context().newCDPSession(page);
  const usage = async () => (await session.send('Runtime.getHeapUsage')).backingStorageSize;
  const baseline = await usage();
  let peak = baseline, done = false;
  const analyzed = page.evaluate(async () => {
    const samples = 300 * 48000;
    const bytes = new ArrayBuffer(44 + samples * 2);
    const view = new DataView(bytes);
    const tag = (at, text) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    tag(0, 'RIFF'); tag(8, 'WAVEfmt '); tag(36, 'data');
    for (const [offset, value] of [[4, bytes.byteLength - 8], [16, 16], [24, 48000], [28, 96000], [40, samples * 2]]) {
      view.setUint32(offset, value, true);
    }
    for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(offset, value, true);
    const src = { file: new File([bytes], 'five-minutes.wav', { type: 'audio/wav' }) };
    await editor().analyzeSourceAudio(src);
    return src.audioDb?.length;
  }).finally(() => { done = true; });
  while (!done) {
    peak = Math.max(peak, await usage());
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const bins = await analyzed;
  console.log('5min mono WAV', { bins, baseline, peak });
  assert.ok(bins >= 14999);
  await session.detach();
}
