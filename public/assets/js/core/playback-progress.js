export function readPlaybackProgress(player, detail) {
  // Vidstack 的 time-update.detail 没有 duration，换源后优先读取底层 video。
  const media = player?.provider?.video || player;
  const currentTime = Number(media?.currentTime ?? detail?.currentTime);
  const duration = Number(media?.duration);
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0 || currentTime < 0) return null;
  return { currentTime: Math.min(currentTime, duration), duration };
}
