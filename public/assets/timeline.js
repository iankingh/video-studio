// All positions are seconds on the edited timeline unless explicitly mapped to a source.
function shortsRange(total, playhead) {
  const start = Math.max(0, Math.min(total, playhead));
  return { start, duration: Math.min(59, total - start) };
}

// Follow the beat grid, spending each source second only once. When a take
// ends between beats, the next one enters immediately and inherits the grid.
function flowShots(sources, points, transition = 0) {
  const remaining = sources.filter(src => src.duration > .05).map(src => ({
    id: src.id, duration: src.duration, used: 0, extra: 0
  }));
  const shots = [];
  let t = 0, index = 0;
  for (let i = 1; i < points.length && remaining.length; i++) {
    const until = points[i];
    while (until - t > 1e-6 && remaining.length) {
      const src = remaining[index];
      const start = src.used;
      const span = Math.min(src.duration - start, until - t);
      const prev = shots.at(-1);
      // If a cut falls within a frame of the next beat, skip that beat.
      if (span <= .05 && src.duration - start > .05 && prev?.src !== src) break;
      if (span <= .05 && prev?.src === src) {
        prev.end += span;
        prev.beatEnd += span;
      } else if (span > .05) {
        shots.push({ src, start, end: start + span, beatStart: t, beatEnd: t + span });
      } else {
        // Skip an unusable sliver without adding any time to the output.
        remaining.splice(index, 1);
        index = 0;
        continue;
      }
      t += span;
      src.used += span;
      if (src.duration - src.used < 1e-6) remaining.splice(index, 1);
      else index++;
      if (index >= remaining.length) index = 0;
    }
  }

  // Reserve distinct frames for each side of a requested dissolve. Never
  // borrow a frame that will appear again on the next visit to that source.
  const half = transition / 2;
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i], prev = shots[i - 1];
    const room = s => s.src.used + s.src.extra + half <= s.src.duration + 1e-6 &&
      s.end - s.start + 1e-6 >= transition;
    shot.fade = !!(transition && prev && prev.src !== shot.src && room(prev) && room(shot));
    if (shot.fade) {
      prev.src.extra += half;
      shot.src.extra += half;
    }
    shot.start += shot.src.extra;
    shot.end += shot.src.extra;
  }
  return shots.map(({ src, ...shot }) => ({ ...shot, sourceId: src.id }));
}

function cutLayout(segments, transition, onBeat, fill, sourceDuration) {
  const items = [];
  let cursor = 0;
  for (const seg of segments) {
    const media = seg.end - seg.start;
    if (!seg.enabled || media <= 0.05) continue;
    const flow = onBeat && fill === 'flow';
    const slot = onBeat ? seg.beatEnd - seg.beatStart : media;
    const span = flow ? Math.min(slot, media) : slot;
    const full = media + 1e-6 >= span;
    const rate = onBeat && !full && fill === 'slow' ? media / span : 1;
    const prev = items[items.length - 1];
    let overlap = 0;
    const adjacent = !!prev && prev.seg.sourceId === seg.sourceId &&
      Math.abs(prev.seg.start + prev.span - seg.start) < 1e-5;
    if (prev && transition > 0 && !(flow && (adjacent || seg.fade === false))) {
      if (onBeat) {
        // Borrow real frames outside the cut. Never shorten a beat to fit a fade.
        const half = transition / 2;
        const handles = seg.start >= half &&
          prev.seg.start + prev.span + half <= sourceDuration(prev.seg.sourceId) + 1e-6;
        if (handles && prev.full && full && transition <= Math.min(span, prev.span) + 1e-6) {
          overlap = transition;
          prev.tEnd += half;
          prev.dur += half;
        }
      } else {
        overlap = Math.min(transition, span * .4, prev.dur * .4);
      }
    }
    const lead = onBeat ? overlap / 2 : 0;
    const tStart = cursor - (onBeat ? lead : overlap);
    const tEnd = (onBeat ? cursor : tStart) + span;
    // Adjacent frames of the same take can use one decoder and continuous audio.
    const continuous = adjacent && !overlap && prev.full && full;
    const deck = !prev ? 0 : continuous ? prev.deck : 1 - prev.deck;
    if (continuous) prev.continuesOut = true;
    if (overlap) prev.overlapOut = overlap;
    items.push({
      deck, continuous, continuesOut: false, overlapOut: 0,
      seg, index: items.length, tStart, tEnd, dur: tEnd - tStart, span,
      overlapIn: overlap, lead, rate, full
    });
    cursor = tEnd;
  }
  return { items, totalDur: cursor };
}

function sourcePosition(item, t) {
  const local = Math.max(0, t - (item.tStart + item.lead));
  const held = !item.full && item.rate === 1 && local >= item.seg.end - item.seg.start;
  const time = item.seg.start + (t - (item.tStart + item.lead)) * item.rate;
  return { time: held ? item.seg.end : Math.max(0, time), held };
}

if (typeof module !== 'undefined') module.exports = { flowShots, cutLayout, sourcePosition, shortsRange };
