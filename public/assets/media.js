// Live-recorded WebM files may omit the duration in their metadata.
// Seeking beyond the last frame lets the browser discover the end time.
async function videoDuration(video) {
  if (Number.isFinite(video.duration) && video.duration > 0) return video.duration;
  if (video.duration !== Infinity) return 0;
  const url = video.src;
  await new Promise(resolve => {
    const timer = setTimeout(finish, 6000);
    function finish() {
      clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      video.removeEventListener('error', finish);
      resolve();
    }
    video.addEventListener('seeked', finish);
    video.addEventListener('error', finish);
    video.currentTime = 1e9;
  });
  if (video.src !== url) return 0;
  const end = Number.isFinite(video.duration) ? video.duration : video.currentTime;
  if (video.currentTime !== 0) {
    await new Promise(resolve => {
      const timer = setTimeout(finish, 1500);
      function finish() {
        clearTimeout(timer);
        video.removeEventListener('seeked', finish);
        video.removeEventListener('error', finish);
        resolve();
      }
      video.addEventListener('seeked', finish);
      video.addEventListener('error', finish);
      video.currentTime = 0;
    });
  }
  return end > 0 && end < 1e9 ? end : 0;
}

// Ignore short decoder startup jitter. Seeking again on every late animation
// frame can keep a long-GOP video in a permanent cycle of seeking.
const playbackDrift = new WeakMap();
function playAt(media, target, rate = 1) {
  if (media.playbackRate !== rate) media.playbackRate = rate;
  const drift = Math.abs(media.currentTime - target) / rate;
  if (media.paused) {
    playbackDrift.delete(media);
    if (!media.seeking && drift > .05) media.currentTime = target;
    media.play().catch(() => {});
  } else if (media.seeking || drift < .14) {
    playbackDrift.delete(media);
  } else {
    const now = performance.now();
    const since = playbackDrift.get(media) ?? now;
    if (now - since >= 300 || drift > .6) {
      media.currentTime = target;
      playbackDrift.delete(media);
    } else {
      playbackDrift.set(media, since);
    }
  }
}

// An audio track can outlast the picture. The video element otherwise holds
// its last frame until the entire container ends, even when playing at 1×.
async function footageDuration(video, file) {
  const duration = await videoDuration(video);
  if (!duration || !file) return duration;
  let input;
  try {
    const { Input, BlobSource, ALL_FORMATS } = await import('./vendor/mediabunny.min.mjs');
    input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    if (!track) return duration;
    const end = await track.computeDuration() - Math.max(0, await input.getFirstTimestamp());
    // Leave normal one-frame container rounding and encoder padding alone.
    return end > .05 && duration - end > .06 ? end : duration;
  } catch {
    return duration;
  } finally {
    input?.dispose();
  }
}
