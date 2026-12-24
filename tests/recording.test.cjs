const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recordCanvas } = require('../public/assets/recording.js');

function setup(t) {
  const clock = { stopped: 0, frames: 0 };
  const track = { stop() { clock.stopped++; } };
  const controller = new AbortController();
  const options = {
    canvas: { captureStream: () => ({ getTracks: () => [track], addTrack() {} }) },
    signal: controller.signal, fps: 30, duration: 1, frame: () => clock.frames++
  };
  const globals = {
    requestAnimationFrame(fn) { clock.tick = fn; return 1; },
    cancelAnimationFrame() { clock.tick = null; },
    MediaRecorder: class {
      constructor() { clock.rec = this; this.state = 'inactive'; }
      start() {
        if (clock.failStart) throw Error('start');
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        if (!clock.empty) this.ondataavailable?.({ data: new Blob(['video']) });
        this.onstop?.();
      }
    }
  };
  for (const [k, v] of Object.entries(globals)) {
    const original = global[k];
    global[k] = v;
    t.after(() => { if (original === undefined) delete global[k]; else global[k] = original; });
  }
  return { clock, options, controller };
}

test('error followed by stop cannot publish a partial file or keep rendering', async t => {
  const { clock, options } = setup(t);
  const job = recordCanvas(options);
  const stop = clock.rec.onstop;
  clock.rec.onerror();
  stop();
  await assert.rejects(job);
  assert.equal(clock.stopped, 1);
  assert.equal(clock.tick, null);
});

test('cancel stops rendering and a new export can succeed', async t => {
  const { clock, options, controller } = setup(t);
  const job = recordCanvas(options);
  controller.abort();
  await assert.rejects(job, { name: 'AbortError' });
  const next = recordCanvas({ ...options, signal: new AbortController().signal });
  clock.tick(performance.now() + 1500);
  assert.equal((await next).size, 5);
  assert.equal(clock.stopped, 2);
});

test('startup failure, early stop and empty output all reject', async t => {
  const { clock, options } = setup(t);
  clock.failStart = true;
  await assert.rejects(recordCanvas(options));
  clock.failStart = false;
  const early = recordCanvas(options);
  clock.rec.stop();
  await assert.rejects(early);
  clock.empty = true;
  const empty = recordCanvas(options);
  clock.tick(performance.now() + 1500);
  await assert.rejects(empty);
  assert.equal(clock.stopped, 3);
});

test('mixing across packet and output block boundaries keeps every sample', async () => {
  const { mixShot } = await import('../public/assets/frame-export.mjs');
  const signal = new AbortController().signal;
  const block = (length, value) => {
    const channels = [0, 1].map(() => new Float32Array(length).fill(value));
    return { length, numberOfChannels: 2, sampleRate: 48000, duration: length / 48000,
      getChannelData: channel => channels[channel] };
  };
  async function* packets() {
    for (let i = 0; i < 4; i++) {
      yield { timestamp: Math.round(i * 1024 / 48) / 1000, buffer: block(1024, i + 1) };
    }
  }
  const shot = { start: 0, end: 4096 / 48000, offset: 0, volume: .125, media: { origin: 0 }, packets: packets() };
  for (const [pos, length] of [[0, 1500], [1500, 2596]]) {
    const output = block(length, 0);
    await mixShot(shot, output, pos / 48000, signal);
    for (let i = 0; i < length; i++) {
      const value = .125 * (1 + Math.floor((i + pos) / 1024));
      assert.equal(output.getChannelData(0)[i], value);
      assert.equal(output.getChannelData(1)[i], value);
    }
  }
});
