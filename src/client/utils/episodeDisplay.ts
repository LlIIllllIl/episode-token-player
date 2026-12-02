import type { Episode } from "../types";

const PURE_EPISODE_TITLE = /^(?:第\s*0*\d{1,4}\s*[集期话話回]|(?:ep|e)\s*0*\d{1,4}|0*\d{1,4})(?:\s*(?:集|完结|完))?$/i;

export function isPureEpisodeTitle(title: string): boolean {
  return PURE_EPISODE_TITLE.test(String(title || "").trim());
}

export function stripEpisodePrefix(title: string): string {
  return String(title || "")
    .replace(/^第\s*0*\d{1,4}\s*集\s*[·:：\-—]?\s*/, "")
    .trim();
}

export function isDescriptiveEpisode(episode: Pick<Episode, "title" | "number">): boolean {
  const raw = String(episode.title || "").trim();
  if (!raw || isPureEpisodeTitle(raw)) {
    return false;
  }
  const sub = stripEpisodePrefix(raw);
  return sub.length >= 4 || episode.number > 9999;
}

export function shouldUseTitledLayout(list: ReadonlyArray<Pick<Episode, "title" | "number">>): boolean {
  if (list.length === 0) {
    return false;
  }
  let descriptive = 0;
  for (const episode of list) {
    if (isDescriptiveEpisode(episode)) {
      descriptive += 1;
    }
  }
  return list.length <= 4 ? descriptive > 0 : descriptive / list.length >= 0.3;
}

export function displayEpisodeIndex(episode: Pick<Episode, "index" | "number">): number {
  return episode.number >= 1 && episode.number <= 9999 ? episode.number : episode.index + 1;
}
