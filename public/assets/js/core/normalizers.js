import { PAGE_COPY } from "./constants.js?v=auth-message-fix-20260705";

function formatEpisodeTitle(index, total) {
  const padWidth = Math.max(2, String(total).length);
  const number = String(index + 1).padStart(padWidth, "0");
  return `第 ${number} 集`;
}

function toCleanString(value) {
  return String(value || "").trim();
}

function normalizeEpisode(item, index, total) {
  const isLegacyUrl = typeof item === "string";
  const source = isLegacyUrl ? { url: item, resolved: true } : item || {};
  const url = toCleanString(source.url);
  const playUrl = toCleanString(source.playUrl);
  const mediaUrl = toCleanString(source.mediaUrl);
  const number = Number(source.number || index + 1);

  return {
    index,
    number: Number.isFinite(number) && number > 0 ? number : index + 1,
    title: toCleanString(source.title) || formatEpisodeTitle(index, total),
    url,
    playUrl,
    mediaUrl,
    resolved: Boolean(source.resolved || (url && !playUrl)),
  };
}

export function normalizePlaylist(data = {}) {
  const rawEpisodes = Array.isArray(data.episodes) ? data.episodes : [];
  const episodes = rawEpisodes
    .map((item, index) => normalizeEpisode(item, index, rawEpisodes.length))
    .filter((episode) => episode.url || episode.playUrl);
  const dramaName = data.dramaName || data.title || PAGE_COPY.loginTitle;

  return {
    ok: true,
    dramaName,
    sourceId: data.sourceId ? String(data.sourceId) : "",
    sourceName: data.sourceName || "",
    episodePanelTitle: data.episodePanelTitle || `${dramaName} 选集`,
    episodeCountText: data.episodeCountText || `共 ${episodes.length} 集`,
    lazyResolve: Boolean(data.lazyResolve),
    episodes,
  };
}

export function normalizeResolvedEpisode(currentEpisode, data = {}) {
  return normalizeEpisode(
    {
      ...currentEpisode,
      ...data,
      resolved: true,
    },
    currentEpisode.index || 0,
    1,
  );
}

export function normalizeSourceDetail(detail = {}, fallbackDramaName = "") {
  if (!detail || !detail.detailUrl) {
    return null;
  }

  const sources = Array.isArray(detail.sources)
    ? detail.sources
        .map((source) => ({
          sourceId: String(source.sourceId || ""),
          sourceName: source.sourceName || `播放${source.sourceId || ""}`,
          count: Number(source.count || (source.episodes || []).length || 0),
        }))
        .filter((source) => source.sourceId && source.count > 0)
    : [];

  if (sources.length === 0) {
    return null;
  }

  return {
    dramaName: detail.dramaName || fallbackDramaName,
    detailUrl: detail.detailUrl,
    sources,
  };
}
