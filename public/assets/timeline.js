// All positions are seconds on the edited timeline unless explicitly mapped to a source.
function shortsRange(total, playhead) {
  const start = Math.max(0, Math.min(total, playhead));
  return { start, duration: Math.min(59, total - start) };
}

function cutLayout(segments, transition, onBeat, fill, sourceDuration) {
  const items = [];
  let cursor = 0;
  for (const seg of segments) {
    const media = seg.end - seg.start;
    if (!seg.enabled || media <= 0.05) continue;
    const span = onBeat ? seg.beatEnd - seg.beatStart : media;
    const full = media + 1e-6 >= span;
    const rate = onBeat && !full && fill === 'slow' ? media / span : 1;
    const prev = items[items.length - 1];
    let overlap = 0;
    if (prev && transition > 0) {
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
    const continuous = !!prev && !overlap && prev.full && full && prev.seg.sourceId === seg.sourceId &&
      Math.abs(prev.seg.start + prev.span - seg.start) < 1e-5;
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

if (typeof module !== 'undefined') module.exports = { cutLayout, sourcePosition, shortsRange };
