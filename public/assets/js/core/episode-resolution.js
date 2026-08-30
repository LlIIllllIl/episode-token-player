import { normalizeResolvedEpisode } from "./normalizers.js?v=auth-message-fix-20260705";

export async function resolveEpisodePlayback(episode, requestResolve) {
  if (!episode) {
    throw new Error("没有找到当前选集");
  }

  if (!episode.playUrl) {
    if (episode.url) {
      return { episode, didResolve: false };
    }
    throw new Error("本集缺少播放页地址");
  }

  const data = await requestResolve(episode.playUrl);
  return {
    episode: normalizeResolvedEpisode(episode, data),
    didResolve: true,
  };
}
