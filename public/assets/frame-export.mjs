// Local WebCodecs path. Every timestamp comes from the timeline, never the wall clock.
import {
  ALL_FORMATS, Input, BlobSource, CanvasSink, AudioBufferSink, Output, BufferTarget,
  Mp4OutputFormat, WebMOutputFormat, CanvasSource, AudioBufferSource, canEncodeAudio, canEncodeVideo
} from './vendor/mediabunny.min.mjs';

const sampleRate = 48000;

// Each shot has an input File, timeline [start, end), media offset, rate and volume.
// Keep only the decoder's read-ahead and one audio packet across output blocks.
export async function mixShot(shot, block, time, signal) {
  const stop = Math.min(shot.end, time + block.duration);
  const from = Math.max(time, shot.start);
  if (from >= stop) return;
  const origin = shot.start - shot.offset - shot.media.origin;
  if (!shot.packets) {
    const sink = new AudioBufferSink(shot.media.audio);
    shot.packets = sink.buffers(Math.max(0, from - origin - .12), shot.end - origin);
  }
  const left = block.getChannelData(0), right = block.getChannelData(1);
  for (;;) {
    signal.throwIfAborted();
    if (!shot.packet) {
      const { value } = await shot.packets.next();
      if (!value) return;
      const pts = origin + value.timestamp;
      // Millisecond-rounded timestamps (e.g. WebM) must not create tiny silent gaps.
      const start = Math.abs(pts - shot.lastEnd) < .0011 ? shot.lastEnd : pts;
      shot.packet = { start, buffer: value.buffer };
      shot.lastEnd = start + value.buffer.duration;
    }
    const { start, buffer } = shot.packet;
    if (start >= stop) break;
    const l = buffer.getChannelData(0), r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l;
    const first = Math.max(0, Math.ceil((Math.max(from, start) - time) * sampleRate - 1e-6));
    const last = Math.min(block.length, Math.ceil((Math.min(stop, shot.lastEnd) - time) * sampleRate - 1e-6));
    for (let i = first; i < last; i++) {
      const t = time + i / sampleRate;
      const pos = Math.max(0, Math.min(l.length - 1, (t - start) * buffer.sampleRate));
      const j = Math.floor(pos), k = Math.min(l.length - 1, j + 1);
      const gain = shot.volume * Math.min(1,
        shot.fadeIn ? (t - shot.start) / shot.fadeIn : 1,
        shot.fadeOut ? (shot.end - t) / shot.fadeOut : 1);
      left[i] += (l[j] + (l[k] - l[j]) * (pos - j)) * gain;
      right[i] += (r[j] + (r[k] - r[j]) * (pos - j)) * gain;
    }
    if (shot.lastEnd > stop) break;
    shot.packet = null;
  }
  if (stop >= shot.end) await shot.packets.return();
}

export function applyAudioMasks(block, blockStartTime, audioMasks) {
  const active = (audioMasks || []).filter(m => m && m.enabled !== false && m.end > m.start);
  if (!active.length) return;
  const sr = block.sampleRate || sampleRate;
  const left = block.getChannelData(0);
  const right = block.numberOfChannels > 1 ? block.getChannelData(1) : null;
  const blockEnd = blockStartTime + block.length / sr;
  const overlapping = active.filter(m => m.end > blockStartTime && m.start < blockEnd);
  if (!overlapping.length) return;
  const fade = 0.008;
  for (let i = 0; i < block.length; i++) {
    const t = blockStartTime + i / sr;
    let matched = null;
    for (let k = 0; k < overlapping.length; k++) {
      const m = overlapping[k];
      if (t >= m.start && t <= m.end) { matched = m; break; }
    }
    if (!matched) continue;
    const edge = Math.max(0, Math.min(1, (t - matched.start) / fade, (matched.end - t) / fade));
    const keep = 1 - edge;
    const tone = matched.mode === 'bleep'
      ? edge * 0.28 * Math.sin(2 * Math.PI * (matched.freq || 1000) * t)
      : 0;
    left[i] = left[i] * keep + tone;
    if (right) right[i] = right[i] * keep + tone;
  }
}

export async function encodeTimeline({ canvas, fps, mime, bitrate, start, duration, shots, muted,
  bgm, audioMasks, signal, draw, progress }) {
  const end = start + duration;
  let mp4 = mime.startsWith('video/mp4');
  const videoConfig = { width: canvas.width, height: canvas.height, bitrate };
  const audioConfig = { sampleRate, numberOfChannels: 2 };
  if (!await canEncodeVideo(mp4 ? 'avc' : 'vp8', videoConfig)) return null;
  const clips = shots.filter(s => s.end > start && s.start < end);
  if (!muted && bgm?.volume && (!bgm.file || !Number.isFinite(bgm.duration) || bgm.duration <= 0)) return null;
  if (!muted && bgm?.volume) {
    const first = bgm.loop ? Math.floor(start / bgm.duration) * bgm.duration : 0;
    for (let t = first; t < end; t += bgm.duration) {
      if (t + bgm.duration > start) clips.push({ file: bgm.file, start: t, end: t + bgm.duration,
        offset: 0, rate: 1, volume: bgm.volume });
      if (!bgm.loop) break;
    }
  }
  const inputs = new Map();
  const videos = [], sounds = [];
  let output;
  try {
    for (const shot of clips) {
      signal.throwIfAborted();
      if (!shot.file) return null;
      if (!inputs.has(shot.file)) {
        const input = new Input({ source: new BlobSource(shot.file), formats: ALL_FORMATS });
        const media = { input };
        inputs.set(shot.file, media);
        media.video = await input.getPrimaryVideoTrack();
        media.audio = muted ? null : await input.getPrimaryAudioTrack();
        media.origin = Math.max(0, await input.getFirstTimestamp());
        if (media.video) media.first = await media.video.getFirstTimestamp();
      }
      const media = shot.media = inputs.get(shot.file);
      if (shot.key) {
        if (!media.video || !(await media.video.canDecode())) return null;
        videos.push(shot);
      } else if (!media.audio) return null;
      if (shot.volume && media.audio) {
        // Preserve the browser's pitch correction for audible speed changes.
        if (shot.rate !== 1 || !(await media.audio.canDecode()) || await media.audio.getNumberOfChannels() > 2) return null;
        sounds.push({ ...shot, end: Math.min(shot.end, shot.holdAt ?? Infinity) });
      }
    }
    if (!videos.length) return null;
    if (sounds.length && !await canEncodeAudio(mp4 ? 'aac' : 'opus', audioConfig)) {
      // A real-time recording can skip short cuts. Preserve every frame when
      // the browser can encode the complete multi-shot timeline as WebM.
      if (!mp4 || videos.length < 2 || !await canEncodeVideo('vp8', videoConfig)
          || !await canEncodeAudio('opus', audioConfig)) return null;
      mp4 = false;
    }
    const codec = mp4 ? 'avc' : 'vp8';
    const audioCodec = mp4 ? 'aac' : 'opus';
    const target = new BufferTarget();
    output = new Output({ target, format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat() });
    const video = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(video, { frameRate: fps });
    const audio = sounds.length ? new AudioBufferSource({ codec: audioCodec, bitrate: 160000 }) : null;
    if (audio) output.addAudioTrack(audio);
    await output.start();
    const count = Math.ceil(duration * fps - 1e-6);
    const frames = new Map();
    let audioPos = 0;
    const samples = Math.round(duration * sampleRate);
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      const t = start + i / fps;
      frames.clear();
      for (const shot of videos) {
        if (t < shot.start || t >= shot.end) continue;
        if (!shot.frames) {
          const { media } = shot;
          const sink = new CanvasSink(media.video, { poolSize: 2 });
          function* timestamps() {
            for (let n = i; n < count && start + n / fps < shot.end; n++) {
              // Sample inside the frame. At 30 fps WebM often stores 66.667 ms as
              // 67 ms. Querying at the exact left edge repeats the previous frame.
              const left = start + n / fps;
              const right = Math.min(start + (n + 1) / fps, shot.end, end);
              const instant = Math.min((left + right) / 2, shot.holdAt ?? Infinity);
              yield Math.max(media.first, media.origin + shot.offset + (instant - shot.start) * shot.rate);
            }
          }
          shot.frames = sink.canvasesAtTimestamps(timestamps());
        }
        const { value } = await shot.frames.next();
        if (!value) throw Error('無法解碼剪輯畫面');
        frames.set(shot.key, value.canvas);
        if (start + (i + 1) / fps >= shot.end || i === count - 1) {
          await shot.frames.return();
          shot.frames = null;
        }
      }
      if (!frames.size) throw Error('時間軸缺少畫面');
      draw(t, frames);
      await video.add(i / fps, Math.min(1 / fps, duration - i / fps));
      if (audio && audioPos < samples && audioPos < (i + 1) * sampleRate / fps) {
        const length = Math.min(samples - audioPos, sampleRate / 4);
        const block = new AudioBuffer({ length, sampleRate, numberOfChannels: 2 });
        const blockTime = start + audioPos / sampleRate;
        for (const shot of sounds) await mixShot(shot, block, blockTime, signal);
        if (audioMasks && audioMasks.length) applyAudioMasks(block, blockTime, audioMasks);
        await audio.add(block);
        audioPos += length;
      }
      if (i % 6 === 0) progress(Math.floor(i * 100 / count));
    }
    signal.throwIfAborted();
    await output.finalize();
    output = null;
    return new Blob([target.buffer], { type: mp4 ? 'video/mp4' : 'video/webm' });
  } finally {
    if (output) await output.cancel().catch(() => {});
    for (const shot of videos) await shot.frames?.return().catch(() => {});
    for (const shot of sounds) await shot.packets?.return().catch(() => {});
    for (const { input } of inputs.values()) input.dispose();
  }
}
