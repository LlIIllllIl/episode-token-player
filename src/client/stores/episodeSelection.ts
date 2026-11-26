import { batch, effect, signal } from "@preact/signals";
import type { Episode } from "../types";
import { currentSourceId, dramaName, sourceDetail } from "./player";

export type EpisodeSortOrder = "asc" | "desc";

export const episodeSortOrder = signal<EpisodeSortOrder>("asc");
export const episodeFilter = signal<string>("");
export const episodeRevealTick = signal<number>(0);

export function getEpisodeNumber(
  episode: Pick<Episode, "number">,
  originalIndex: number,
): number {
  const number = Number(episode.number);
  return Number.isFinite(number) && number > 0 ? number : originalIndex + 1;
}

function matchesEpisodeFilter(
  episode: Episode,
  originalIndex: number,
  filter: string,
): boolean {
  const normalizedFilter = filter.trim();
  if (!normalizedFilter) {
    return true;
  }

  if (/^\d+$/.test(normalizedFilter)) {
    const number = Number(normalizedFilter);
    return Number.isFinite(number) && getEpisodeNumber(episode, originalIndex) === number;
  }

  return String(episode.title || "").toLowerCase().includes(normalizedFilter.toLowerCase());
}

export function getVisibleEpisodeIndices(
  episodeList: readonly Episode[],
  sortOrder: EpisodeSortOrder = episodeSortOrder.value,
  filter: string = episodeFilter.value,
): number[] {
  const visibleIndices: number[] = [];

  for (let originalIndex = 0; originalIndex < episodeList.length; originalIndex += 1) {
    const episode = episodeList[originalIndex];
    if (episode && matchesEpisodeFilter(episode, originalIndex, filter)) {
      visibleIndices.push(originalIndex);
    }
  }

  const direction = sortOrder === "desc" ? -1 : 1;
  visibleIndices.sort((left, right) => {
    const numberDelta =
      (getEpisodeNumber(episodeList[left], left) - getEpisodeNumber(episodeList[right], right))
      * direction;
    return numberDelta || left - right;
  });

  return visibleIndices;
}

export function setEpisodeFilter(value: string): void {
  episodeFilter.value = value;
}

export function clearEpisodeFilter(): void {
  episodeFilter.value = "";
}

export function toggleEpisodeSort(): void {
  episodeSortOrder.value = episodeSortOrder.value === "asc" ? "desc" : "asc";
}

export function resetEpisodeSelection(): void {
  batch(() => {
    episodeSortOrder.value = "asc";
    episodeFilter.value = "";
  });
}

export function requestLocateCurrentEpisode(): void {
  batch(() => {
    episodeFilter.value = "";
    episodeRevealTick.value += 1;
  });
}

function getEpisodeSelectionIdentity(): string {
  return JSON.stringify([
    sourceDetail.value?.detailUrl || "",
    dramaName.value || "",
    currentSourceId.value || "",
  ]);
}

// 跟随播放页生命周期，仅监听剧集/片源身份，切集和普通目录刷新不重置筛选。
export function mountEpisodeSelectionReset(): () => void {
  let previousIdentity: string | undefined;

  return effect(() => {
    const nextIdentity = getEpisodeSelectionIdentity();
    if (nextIdentity === previousIdentity) {
      return;
    }
    previousIdentity = nextIdentity;
    resetEpisodeSelection();
  });
}
