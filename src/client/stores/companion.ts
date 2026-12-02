import { computed, signal } from "@preact/signals";
import type { MascotId } from "../types";
import {
  getCompanionNextEpisode,
  getCompanionNowPlaying,
  type CompanionDuty,
} from "../features/companion";
import { playFanSound } from "../features/fanSound";
import { dutyMascot, emitFanBurst, fanTheme, quietMode } from "./fan";
import {
  addBookmark,
  FAN_MOOD_META,
  tagEpisodeMood,
  type FanBookmark,
  type FanMood,
} from "./fanJournal";
import {
  currentIndex,
  dramaName,
  episodes,
  getCurrentPlaybackTime,
  playbackPhase,
  sourceDetail,
  surfaceMode,
} from "./player";

export type { CompanionDuty } from "../features/companion";

export interface CompanionWhisper {
  id: string;
  text: string;
  at: number;
}

export const companionDuty = signal<CompanionDuty>("dual");
export const companionSheetOpen = signal<boolean>(false);
export const companionGlow = signal<FanMood | null>(null);
export const episodeCallCounts = signal<Record<string, Partial<Record<FanMood, number>>>>({});
export const companionWhispers = signal<CompanionWhisper[]>([]);

let glowTimer: ReturnType<typeof setTimeout> | null = null;
let whisperSeq = 0;
let whisperEpisodeKey = "";

export const activeCompanionMascot = computed<MascotId>(() => {
  if (companionDuty.value === "sulong" || companionDuty.value === "pangbao") {
    return companionDuty.value;
  }
  return dutyMascot.value;
});

export const companionNowPlaying = computed<string>(() => (
  getCompanionNowPlaying(fanTheme.value, activeCompanionMascot.value, companionDuty.value)
));

export const companionNextEpisode = computed<string>(() => (
  getCompanionNextEpisode(fanTheme.value, activeCompanionMascot.value, companionDuty.value)
));

export function setCompanionDuty(duty: CompanionDuty): void {
  if (duty !== "sulong" && duty !== "pangbao" && duty !== "dual") {
    return;
  }
  companionDuty.value = duty;
}

export function openCompanionSheet(): void {
  companionSheetOpen.value = true;
}

export function closeCompanionSheet(): void {
  companionSheetOpen.value = false;
}

export function currentEpisodeKey(): string {
  const detailUrl = sourceDetail.value?.detailUrl || dramaName.value || "";
  return `${detailUrl}::${currentIndex.value}`;
}

export function getEpisodeMoodCount(mood: FanMood, key = currentEpisodeKey()): number {
  return episodeCallCounts.value[key]?.[mood] || 0;
}

export function getCurrentEpisodeMoods(): Partial<Record<FanMood, number>> {
  return { ...(episodeCallCounts.value[currentEpisodeKey()] || {}) };
}

function ensureWhisperEpisode(key: string): void {
  if (whisperEpisodeKey === key) {
    return;
  }
  whisperEpisodeKey = key;
  companionWhispers.value = [];
}

export function resetCompanionWhispers(): void {
  whisperEpisodeKey = "";
  companionWhispers.value = [];
}

export function pushCompanionWhisper(text: string): void {
  const content = String(text || "").trim();
  if (!content) {
    return;
  }
  ensureWhisperEpisode(currentEpisodeKey());
  const last = companionWhispers.value[companionWhispers.value.length - 1];
  if (last?.text === content) {
    return;
  }
  const entry: CompanionWhisper = {
    id: `whisper-${Date.now()}-${++whisperSeq}`,
    text: content,
    at: Date.now(),
  };
  companionWhispers.value = [...companionWhispers.value, entry].slice(-6);
}

function flashGlow(mood: FanMood): void {
  companionGlow.value = mood;
  if (glowTimer !== null) {
    clearTimeout(glowTimer);
  }
  glowTimer = setTimeout(() => {
    glowTimer = null;
    companionGlow.value = null;
  }, 1100);
}

export interface CompanionCallResult {
  mood: FanMood;
  timeSeconds: number | null;
  bookmarked: boolean;
  bookmark: FanBookmark | null;
  count: number;
}

export interface CompanionCallOptions {
  source?: "panel" | "keyboard";
}

export function triggerCompanionCall(
  mood: FanMood,
  _options: CompanionCallOptions = {},
): CompanionCallResult | null {
  const meta = FAN_MOOD_META[mood];
  if (!meta) {
    return null;
  }
  const key = currentEpisodeKey();
  const counts = { ...(episodeCallCounts.value[key] || {}) };
  const count = (counts[mood] || 0) + 1;
  counts[mood] = count;
  episodeCallCounts.value = { ...episodeCallCounts.value, [key]: counts };

  const episode = episodes.value[currentIndex.value];
  const episodeTitle = episode?.title || "";
  const showTitle = dramaName.value || sourceDetail.value?.dramaName || "";
  const timeSeconds = surfaceMode.value === "video" ? getCurrentPlaybackTime() : null;
  let bookmark: FanBookmark | null = null;

  if (timeSeconds !== null) {
    bookmark = addBookmark({
      detailUrl: sourceDetail.value?.detailUrl || "",
      dramaName: showTitle,
      episodeIndex: currentIndex.value,
      timeSeconds,
      mood,
      label: meta.bookmarkLabel,
    });
  }
  if (showTitle && episodeTitle) {
    // 视频与 iframe 模式都把本集绝对计数写进票根；视频额外多一条时间点书签。
    tagEpisodeMood({
      dramaName: showTitle,
      episodeTitle,
      companion: companionDuty.value,
      mood,
      moodCounts: counts,
    });
  }

  pushCompanionWhisper(meta.callLine);
  void playFanSound(meta.sound);

  const isVideoPlaying = surfaceMode.value === "video" && playbackPhase.value === "playing";
  if (isVideoPlaying) {
    // 播中只用 CSS 柔光，不启动任何 rAF 粒子循环。
    flashGlow(mood);
  } else if (!quietMode.value) {
    emitFanBurst({ palette: meta.palette, shape: mood === "leaf" ? "leaf" : "spark", count: 22 });
  }

  return {
    mood,
    timeSeconds,
    bookmarked: timeSeconds !== null,
    bookmark,
    count,
  };
}
