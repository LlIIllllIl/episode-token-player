import { signal } from "@preact/signals";
import { setRoute } from "./router";
import { clearPlaybackSuppression } from "./library";
import { selectedResultDetailUrl } from "./search";
import { registerSessionReset } from "./session";
import type { RecentPlayItem, SearchResultItem, WatchlistItem } from "../types";

export type PlayRequestKind = "search" | "recent" | "watchlist" | "chat" | "oracle";

export interface PlayRequest {
  id: number;
  kind: PlayRequestKind;
  detailUrl: string;
  dramaName: string;
  sourceId: string;
  episodeIndex: number;
  episodeNumber: number;
  episodeTitle: string;
  cover: string;
  requestedAt: number;
}

/** M4 播放器挂载后调用 takePlayRequest() 领取一次选片意图。 */
export const pendingPlayRequest = signal<PlayRequest | null>(null);

let requestSeq = 0;

export interface PlayRequestInput {
  kind: PlayRequestKind;
  detailUrl: string;
  dramaName: string;
  sourceId?: string;
  episodeIndex?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  cover?: string;
}

export function requestPlay(input: PlayRequestInput): PlayRequest | null {
  const detailUrl = String(input.detailUrl || "").trim();
  const dramaName = String(input.dramaName || "").trim();
  if (!detailUrl || !dramaName) {
    return null;
  }
  clearPlaybackSuppression(detailUrl);
  const request: PlayRequest = {
    id: ++requestSeq,
    kind: input.kind,
    detailUrl,
    dramaName,
    sourceId: String(input.sourceId || ""),
    episodeIndex: Math.max(0, Number(input.episodeIndex) || 0),
    episodeNumber: Math.max(0, Number(input.episodeNumber) || 0),
    episodeTitle: String(input.episodeTitle || "").trim(),
    cover: String(input.cover || "").trim(),
    requestedAt: Date.now(),
  };
  pendingPlayRequest.value = request;
  setRoute("play");
  return request;
}

export function requestPlayFromSearch(item: SearchResultItem): PlayRequest | null {
  selectedResultDetailUrl.value = item.detailUrl;
  // item.channelId 是采集站标识（如 dytt），而非具体播放线路 ID；留空由服务端
  // 优先选择 M3U8 直链并应用线路健康度排序，避免撞名云播 iframe 线路。
  return requestPlay({
    kind: "search",
    detailUrl: item.detailUrl,
    dramaName: item.title,
    cover: item.cover || "",
  });
}

export function requestPlayFromRecent(item: RecentPlayItem): PlayRequest | null {
  return requestPlay({
    kind: "recent",
    detailUrl: item.detailUrl,
    dramaName: item.dramaName,
    sourceId: item.sourceId,
    episodeIndex: item.episodeIndex,
    episodeNumber: item.episodeNumber,
    episodeTitle: item.episodeTitle,
    cover: item.cover,
  });
}

export function requestPlayFromWatchlist(item: WatchlistItem): PlayRequest | null {
  return requestPlay({
    kind: "watchlist",
    detailUrl: item.detailUrl,
    dramaName: item.dramaName,
    cover: item.cover,
  });
}

export function takePlayRequest(): PlayRequest | null {
  const current = pendingPlayRequest.value;
  pendingPlayRequest.value = null;
  return current;
}

export function resetPlayRequest(): void {
  pendingPlayRequest.value = null;
}

registerSessionReset(resetPlayRequest);
