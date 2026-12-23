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
