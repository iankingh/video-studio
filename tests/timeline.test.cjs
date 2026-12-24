const { test } = require('node:test');
const assert = require('node:assert/strict');
const { flowShots, cutLayout, sourcePosition, shortsRange } = require('../public/assets/timeline.js');

function shot(i, duration = 1, start = 1) {
  return { sourceId: 1, enabled: true, start, end: start + duration, beatStart: i, beatEnd: i + 1 };
}
function beats(segments, transition = 0.2, fill = 'slow', limit = 10) {
  return cutLayout(segments, transition, true, fill, () => limit);
}

test('Shorts respects the edited timeline and never pads the end', () => {
  assert.deepEqual(shortsRange(90, 0), { start: 0, duration: 59 });
  assert.deepEqual(shortsRange(90, 20), { start: 20, duration: 59 });
  assert.deepEqual(shortsRange(90, 50), { start: 50, duration: 40 });
  assert.equal(shortsRange(12, 0).duration, 12);
  assert.equal(shortsRange(12, 12).duration, 0);
});

test('beat-centered fades never shorten the timeline', () => {
  const clips = [0, 1, 2, 3].map(i => shot(i));
  for (const seconds of [0, .2, .4]) {
    const { items, totalDur } = beats(clips, seconds);
    assert.equal(totalDur, 4);
    for (let i = 1; i < 4; i++) {
      assert.equal((items[i - 1].tEnd + items[i].tStart) / 2, i);
      assert.equal(items[i].overlapIn, seconds);
      assert.equal(sourcePosition(items[i], i).time, 1);
    }
  }
  assert.equal(cutLayout(clips, .2, false).totalDur, 3.4);
});

test('missing handles affect only the adjacent transition', () => {
  const { items, totalDur } = beats([shot(0), shot(1, 1, 0), shot(2), shot(3, 1, 9), shot(4)]);
  assert.deepEqual(items.map(it => it.overlapIn), [0, 0, .2, .2, 0]);
  assert.equal(totalDur, 5);
});

test('short sources fill their beat and the next clip returns to normal', () => {
  for (const fill of ['slow', 'hold']) {
    const { items, totalDur } = beats([shot(0, .6, 0), shot(1, .6, 0), shot(2)], .2, fill);
    assert.equal(totalDur, 3);
    const p = sourcePosition(items[0], .8);
    assert.equal(p.held, fill === 'hold');
    assert.equal(p.time, fill === 'hold' ? .6 : .48);
    assert.equal(items[2].rate, 1);
    assert.equal(items[2].tStart, 2);
    assert.equal(sourcePosition(items[2], 2.5).time, 1.5);
  }
});

test('fractional beats do not turn a supported fade into a hard cut', () => {
  const clips = Array.from({ length: 30 }, (_, i) => ({
    ...shot(i, .4, .2), beatStart: i * .4, beatEnd: (i + 1) * .4
  }));
  const { items, totalDur } = beats(clips, .4, 'slow', .8);
  assert.ok(items.slice(1).every(it => it.overlapIn === .4 && it.rate === 1));
  assert.ok(Math.abs(totalDur - 12) < 1e-6);
});

test('adjacent source frames stay on the same decoder with no gain dip', () => {
  const shots = [shot(0, 1, 0), shot(1, 1, 1), shot(2, 1, 3), shot(3, 1, 4)];
  const { items } = cutLayout(shots, 0, false);
  assert.deepEqual(items.map(i => i.deck), [0, 0, 1, 1]);
  assert.deepEqual(items.map(i => i.continuous), [false, true, false, true]);
  assert.deepEqual(items.map(i => i.continuesOut), [true, false, true, false]);
  shots[1].sourceId = 2;
  assert.equal(cutLayout(shots, 0, false).items[1].continuous, false);
  const fade = cutLayout(shots, .2, false).items;
  assert.equal(fade[2].overlapOut, fade[3].overlapIn);
  assert.notEqual(fade[2].deck, fade[3].deck);
});

function flow(durations, points, fade = .2) {
  const sources = durations.map((duration, id) => ({ id, duration }));
  const shots = flowShots(sources, points, fade).map(s => ({ ...s, enabled: true }));
  return cutLayout(shots, fade, true, 'flow', id => durations[id]);
}

test('a 350ms tail is played once at normal speed and the soundtrack stops with it', () => {
  const { items, totalDur } = flow([2.35], [0, 2, 4, 6, 8, 10, 12]);
  assert.equal(totalDur, 2.35);
  assert.deepEqual(items.map(i => i.deck), [0, 0]);
  assert.equal(items[1].rate, 1);
  assert.deepEqual(sourcePosition(items[1], 2.3), { time: 2.3, held: false });
  const trimmed = beats([shot(0, .6, 0), shot(1, 1, 2)], 0, 'flow');
  assert.equal(trimmed.totalDur, 1.6);
  assert.ok(trimmed.items.every(it => it.full && it.rate === 1));
});

test('next take fills a partial beat with unwatched footage, including near a grid boundary', () => {
  for (const first of [.35, 1.98, 2.35]) {
    const { items, totalDur } = flow([first, 3.6], [0, 2, 4, 6, 8]);
    assert.ok(Math.abs(totalDur - first - 3.6) < 1e-6);
    assert.equal(items.find(i => i.seg.sourceId === 1).tStart, Math.min(2, first));
    const cursors = [0, 0];
    for (const it of items) {
      assert.ok(it.full && it.rate === 1);
      assert.ok(Math.abs(it.seg.start - cursors[it.seg.sourceId]) < 1e-6);
      cursors[it.seg.sourceId] = it.seg.end;
    }
  }
});

test('real dissolves use unique source handles, including on later returns', () => {
  const { items, totalDur } = flow([10, 8], [0, 1, 2, 3, 4]);
  assert.equal(totalDur, 4);
  assert.deepEqual(items.map(it => it.overlapIn), [0, .2, .2, .2]);
  const cursors = [0, 0];
  for (const it of items) {
    assert.ok(Math.abs(sourcePosition(it, it.tStart).time - cursors[it.seg.sourceId]) < 1e-6);
    cursors[it.seg.sourceId] = sourcePosition(it, it.tEnd).time;
  }
});
