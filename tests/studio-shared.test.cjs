const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const StudioShared = require('../public/assets/studio-shared.js');

test('parseSrt and stringifySrt round-trip multi-line Traditional Chinese cues', () => {
  const sample = `\uFEFF1\r\n00:00:01,250 --> 00:00:03,800\r\n第一句字幕\r\n第二行內容\r\n\r\n2\r\n00:01:05.50 --> 00:01:09.000\r\n<i>帶標籤</i>重點提示\r\n`;
  const parsed = StudioShared.parseSrt(sample);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { start: 1.25, end: 3.8, text: '第一句字幕\n第二行內容' });
  assert.deepEqual(parsed[1], { start: 65.5, end: 69, text: '帶標籤重點提示' });

  const exported = StudioShared.stringifySrt([parsed[1], parsed[0]]);
  const reparsed = StudioShared.parseSrt(exported);
  assert.deepEqual(reparsed, parsed);
});

test('createHistory supports undo, redo, deduplication, and branching', () => {
  const hist = StudioShared.createHistory(5);
  hist.reset({ count: 0 });
  assert.equal(hist.canUndo(), false);
  assert.equal(hist.canRedo(), false);

  assert.equal(hist.push({ count: 0 }), false);
  assert.equal(hist.push({ count: 1 }), true);
  assert.equal(hist.push({ count: 2 }), true);
  assert.equal(hist.canUndo(), true);

  assert.deepEqual(hist.undo(), { count: 1 });
  assert.equal(hist.canRedo(), true);
  assert.deepEqual(hist.redo(), { count: 2 });
  assert.deepEqual(hist.undo(), { count: 1 });

  // Pushing new state clears redo branch
  hist.push({ count: 99 });
  assert.equal(hist.canRedo(), false);
  assert.deepEqual(hist.undo(), { count: 1 });
});

test('applyAudioMasks mutes and bleeps specified time windows without touching outside samples', async () => {
  const modUrl = pathToFileURL(path.resolve(__dirname, '../public/assets/frame-export.mjs')).href;
  const { applyAudioMasks } = await import(modUrl);

  const sr = 48000;
  const length = sr; // 1.0s
  const left = new Float32Array(length).fill(0.5);
  const right = new Float32Array(length).fill(-0.5);
  const fakeBlock = {
    sampleRate: sr,
    length,
    numberOfChannels: 2,
    getChannelData: ch => (ch === 0 ? left : right)
  };

  applyAudioMasks(fakeBlock, 0, [
    { start: 0.2, end: 0.4, mode: 'mute', enabled: true },
    { start: 0.6, end: 0.8, mode: 'bleep', freq: 1000, enabled: true }
  ]);

  // Outside masks untouched
  assert.equal(left[Math.floor(0.1 * sr)], 0.5);
  assert.equal(right[Math.floor(0.1 * sr)], -0.5);
  assert.equal(left[Math.floor(0.9 * sr)], 0.5);

  // Inside mute window silenced cleanly
  const muteMid = Math.floor(0.3 * sr);
  assert.ok(Math.abs(left[muteMid]) < 1e-5);
  assert.ok(Math.abs(right[muteMid]) < 1e-5);

  // Inside bleep window replaced by symmetric 1000 Hz sine (not original +-0.5)
  let bleepEnergy = 0;
  for (let i = Math.floor(0.65 * sr); i < Math.floor(0.75 * sr); i++) {
    assert.ok(Math.abs(left[i] - right[i]) < 1e-5);
    bleepEnergy += left[i] * left[i];
  }
  const rms = Math.sqrt(bleepEnergy / (0.1 * sr));
  assert.ok(rms > 0.15 && rms < 0.25, `unexpected bleep rms ${rms}`);
});
