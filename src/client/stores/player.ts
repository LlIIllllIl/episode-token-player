import { computed, signal } from "@preact/signals";
import { FAN_MOOD_META } from "../config/fanContent";
import { findDyttCloudFallback, findMatchingEpisodeIndex } from "../media/playbackFallback";
import {
  createSourceQualitySession,
  type SourceQualitySession,
} from "../media/sourceQuality";
import {
  createVideoEngine,
  resolveEpisodeSurface,
  type VideoEngine,
} from "../media/videoEngine";
import { buildImportPath } from "../services/apiClient";
import { readRaw, writeRaw } from "../services/storage";
import { formatMediaTime } from "../utils/time";
import {
  companionDuty,
  clearCompanionMood,
  pushCompanionWhisper,
  reactToMood,
  requestCompanionChat,
} from "./companion";
import {
  addEpisodeBookmark,
  episodeBookmarks,
  episodeMoodCounts,
  issueTicket,
  removeEpisodeBookmark,
} from "./journal";
import {
  getRecentClearGeneration,
  isPlaybackSuppressedForUrl,
  loadRecentPlays,
  loadWatchlist,
  recentPlays,
  saveRecentPlay,
} from "./library";
import { takePlayRequest, type PlayRequest, type PlayRequestKind } from "./playRequest";
import { route, setRoute } from "./router";
import { apiRequest, authSessionSerial, token } from "./session";
import { showToast } from "./ui";
import { vibrate } from "../services/haptics";
import type {
  AppRoute,
  Episode,
  FanMood,
  PlaybackPhase,
  RecentPlayItem,
  SourceDetail,
  SourceOption,
  StatusTone,
} from "../types";

export type PlayerSurfaceMode = "video" | "iframe";

export interface ResumePromptState {
  progressSeconds: number;
  expiresAt: number;
}

export interface AutoplayCountdownState {
  nextIndex: number;
  nextTitle: string;
  expiresAt: number;
}

interface ImportedPlaylist {
  dramaName: string;
  detailUrl: string;
  cover: string;
  sources: SourceOption[];
  sourceId: string;
  sourceName: string;
  episodePanelTitle: string;
  episodeCountText: string;
  episodes: Episode[];
}

interface PlayerSeed {
  detailUrl: string;
  dramaName: string;
  sourceId: string;
  episodeIndex: number;
  episodeNumber: number;
  episodeTitle: string;
  cover: string;
  resumeRecent?: RecentPlayItem;
  kind: PlayRequestKind | "refresh";
}

interface PlaybackSession {
  serial: number;
  index: number;
  episode: Episode;
  detailUrl: string;
  dramaName: string;
  cover: string;
  sourceId: string;
  sourceName: string;
  clearGeneration: number;
  startTime: number;
  resumeDuration: number;
  resumeApplied: boolean;
  quality: SourceQualitySession | null;
  lastSavedAt: number;
  lastSavedTime: number | null;
  lastSavedDuration: number;
  initialRecorded: boolean;
  autoTicketIssued: boolean;
  endedHandled: boolean;
  fallbackKey: string;
}

const PLAYBACK_RATE_KEY = "etp-playback-rate-v3";
export const PLAYBACK_RATE_PRESETS = [0.75, 1, 1.25, 1.5, 2] as const;
const RESUME_PROMPT_MS = 5_000;
const AUTOPLAY_SECONDS = 5;
const PROGRESS_SAVE_MS = 12_000;
const AUTO_TICKET_RATIO = 0.65;

const MOOD_ORDER: readonly FanMood[] = ["volt", "coffee", "leaf", "tissue"];

function normalizePlaybackRate(value: number): number {
  return Number.isFinite(value) && value >= 0.5 && value <= 2.5 ? value : 1;
}

function readPlaybackRate(): number {
  return normalizePlaybackRate(Number(readRaw(PLAYBACK_RATE_KEY)) || 1);
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, maxLength)
    : "";
}

function cleanUrl(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 4096) : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export const dramaName = signal("");
export const detailUrl = signal("");
export const playerCover = signal("");
export const sourceDetail = signal<SourceDetail | null>(null);
export const currentSourceId = signal("");
export const currentSourceName = signal("");
export const episodes = signal<Episode[]>([]);
export const currentIndex = signal(0);
export const episodePanelTitle = signal("选集剧场");
export const episodeCountText = signal("");
export const playbackPhase = signal<PlaybackPhase>("idle");
export const surfaceMode = signal<PlayerSurfaceMode>("video");
export const iframeSrc = signal("about:blank");
export const currentTime = signal(0);
export const duration = signal(0);
export const isPlaying = signal(false);
export const isBuffering = signal(false);
export const canSeek = signal(false);
export const playbackRate = signal(readPlaybackRate());
export const isMuted = signal(false);
export const volume = signal(1);
export const isPseudoFullscreen = signal(false);
export const isFullscreen = signal(false);
export const playerReady = signal(false);
export const playerError = signal("");
export const switchingSourceId = signal("");
export const resumePrompt = signal<ResumePromptState | null>(null);
export const autoplayCountdown = signal<AutoplayCountdownState | null>(null);
export const mediaEpoch = signal(0);
export const playerOriginRoute = signal<AppRoute>("stage");
export const playerStatus = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });

export const currentEpisode = computed(() => episodes.value[currentIndex.value] || null);
export const showRecoveryActions = computed(() => Boolean(playerError.value) && !switchingSourceId.value);
export const hasNextEpisode = computed(() => currentIndex.value + 1 < episodes.value.length);
export const hasPreviousEpisode = computed(() => currentIndex.value > 0);

let playerMounted = false;
let lifecycleSerial = 0;
let playbackSerial = 0;
let mediaSerial = 0;
let sourceSwitchSerial = 0;
let activeSeed: PlayerSeed | null = null;
let activeImportController: AbortController | null = null;
let activeSourceSwitchController: AbortController | null = null;
let currentSession: PlaybackSession | null = null;
let currentEngine: VideoEngine | null = null;
let videoElement: HTMLVideoElement | null = null;
let attachedEpoch = -1;
let pendingStartTime = 0;
let resumeResolve: ((choice: number | null) => void) | null = null;
let resumeTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
let autoplayTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
let fullscreenVerifyTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
const fallbackAttempts = new Set<string>();

function setStatus(text: string, tone: StatusTone = ""): void {
  playerStatus.value = { text, tone };
}

function setPlayerFailure(message: string): void {
  playerError.value = message;
  playbackPhase.value = "error";
  playerReady.value = false;
  isPlaying.value = false;
  isBuffering.value = false;
  canSeek.value = false;
  setStatus(message, "warn");
}

function clearTimestamp(timer: ReturnType<typeof globalThis.setTimeout> | null): null {
  if (timer !== null) {
    globalThis.clearTimeout(timer);
  }
  return null;
}

function clearAutoplayTimer(): void {
  autoplayTimer = clearTimestamp(autoplayTimer);
}

function clearResumeTimer(): void {
  resumeTimer = clearTimestamp(resumeTimer);
}

function cancelPendingResume(choice: number | null = null): void {
  clearResumeTimer();
  resumePrompt.value = null;
  const resolve = resumeResolve;
  resumeResolve = null;
  resolve?.(choice);
}

function originForKind(kind: PlayRequestKind | "refresh"): AppRoute {
  if (kind === "watchlist") {
    return "library";
  }
  if (kind === "oracle") {
    return "concert";
  }
  return "stage";
}

function normalizeImportedPlaylist(
  raw: unknown,
  requested: { detailUrl: string; dramaName: string; sourceId: string },
): ImportedPlaylist {
  if (!isRecord(raw)) {
    throw new Error("播放列表格式不正确");
  }
  const data = raw;
  const rawEpisodes = Array.isArray(data.episodes) ? data.episodes : [];
  const nextEpisodes: Episode[] = [];
  for (const item of rawEpisodes) {
    if (!isRecord(item)) {
      continue;
    }
    const url = cleanUrl(item.url);
    const mediaUrl = cleanUrl(item.mediaUrl);
    if (!url && !mediaUrl) {
      continue;
    }
    const rawNumber = Number(item.number);
    const number = Number.isSafeInteger(rawNumber) && rawNumber > 0
      ? rawNumber
      : nextEpisodes.length + 1;
    nextEpisodes.push({
      index: nextEpisodes.length,
      number,
      title: cleanText(item.title, 120) || `第 ${number} 集`,
      url,
      mediaUrl,
      resolved: item.resolved === undefined ? Boolean(url) : Boolean(item.resolved),
    });
  }
  if (nextEpisodes.length === 0) {
    throw new Error("这个播放源暂时没有可用选集");
  }

  const drama = cleanText(data.dramaName, 160) || requested.dramaName || "未命名剧场";
  const importedDetailUrl = cleanText(data.detailUrl, 2048) || requested.detailUrl;
  const rawSources = Array.isArray(data.sources) ? data.sources : [];
  const sources: SourceOption[] = rawSources
    .filter(isRecord)
    .map((source) => {
      const sourceId = cleanText(source.sourceId, 128);
      const sourceName = cleanText(source.sourceName, 120) || sourceId;
      const count = Number(source.count);
      return {
        sourceId,
        sourceName,
        count: Number.isSafeInteger(count) && count >= 0 ? count : 0,
      };
    })
    .filter((source) => source.sourceId && source.count > 0);
  const sourceId = cleanText(data.sourceId, 128)
    || requested.sourceId
    || sources[0]?.sourceId
    || "";
  const sourceName = cleanText(data.sourceName, 120)
    || sources.find((source) => source.sourceId === sourceId)?.sourceName
    || sourceId
    || "默认线路";
  if (sources.length === 0 && sourceId) {
    sources.push({ sourceId, sourceName, count: nextEpisodes.length });
  }

  return {
    dramaName: drama,
    detailUrl: importedDetailUrl,
    cover: cleanUrl(data.cover),
    sources,
    sourceId,
    sourceName,
    episodePanelTitle: cleanText(data.episodePanelTitle, 160) || `${drama} · 选集`,
    episodeCountText: cleanText(data.episodeCountText, 80) || `共 ${nextEpisodes.length} 集`,
    episodes: nextEpisodes,
  };
}

async function requestPlaylist(
  seed: { detailUrl: string; dramaName: string; sourceId: string; cover?: string },
  signal?: AbortSignal,
): Promise<ImportedPlaylist> {
  const raw = await apiRequest<unknown>(
    buildImportPath(seed.detailUrl, seed.sourceId, seed.dramaName),
    { signal },
  );
  const playlist = normalizeImportedPlaylist(raw, seed);
  if (!playlist.cover) {
    playlist.cover = cleanUrl(seed.cover);
  }
  return playlist;
}

function applyImportedPlaylist(data: ImportedPlaylist): void {
  dramaName.value = data.dramaName;
  detailUrl.value = data.detailUrl;
  playerCover.value = data.cover;
  currentSourceId.value = data.sourceId;
  currentSourceName.value = data.sourceName;
  sourceDetail.value = {
    dramaName: data.dramaName,
    detailUrl: data.detailUrl,
    sources: data.sources,
  };
  episodes.value = data.episodes;
  episodePanelTitle.value = data.episodePanelTitle;
  episodeCountText.value = data.episodeCountText;
  if (currentIndex.value >= data.episodes.length) {
    currentIndex.value = 0;
  }
}

function seedFromRequest(request: PlayRequest): PlayerSeed {
  return {
    detailUrl: request.detailUrl,
    dramaName: request.dramaName,
    sourceId: request.sourceId,
    episodeIndex: request.episodeIndex,
    episodeNumber: request.episodeNumber,
    episodeTitle: request.episodeTitle,
    cover: request.cover,
    kind: request.kind,
  };
}

function seedFromRecent(item: RecentPlayItem): PlayerSeed {
  return {
    detailUrl: item.detailUrl,
    dramaName: item.dramaName,
    sourceId: item.sourceId,
    episodeIndex: item.episodeIndex,
    episodeNumber: item.episodeNumber,
    episodeTitle: item.episodeTitle,
    cover: item.cover,
    resumeRecent: item,
    kind: "refresh",
  };
}

function chooseInitialIndex(playlistEpisodes: Episode[], seed: PlayerSeed | null): number {
  if (!seed) {
    return 0;
  }
  const matched = findMatchingEpisodeIndex(playlistEpisodes, {
    index: seed.episodeIndex,
    number: seed.episodeNumber,
    title: seed.episodeTitle,
  });
  if (matched >= 0) {
    return matched;
  }
  return Math.min(Math.max(0, seed.episodeIndex), Math.max(0, playlistEpisodes.length - 1));
}

function findResumeCandidate(index: number, episodeNumber: number, sourceId: string): RecentPlayItem | null {
  const candidates = recentPlays.value.filter((item) => (
    item.detailUrl === detailUrl.value && String(item.sourceId) === String(sourceId)
  ));
  return candidates.find((item) => item.episodeIndex === index)
    || candidates.find((item) => item.episodeNumber === episodeNumber)
    || null;
}

function shouldShowResumePrompt(recent: RecentPlayItem | null): boolean {
  if (!recent) {
    return false;
  }
  const progress = Number(recent.progressSeconds);
  const total = Number(recent.durationSeconds);
  return Number.isFinite(progress)
    && Number.isFinite(total)
    && total > 0
    && progress >= 15
    && progress < total
    && total - progress > 30;
}

function waitForResumeChoice(progressSeconds: number): Promise<number | null> {
  cancelPendingResume(null);
  return new Promise((resolve) => {
    resumeResolve = resolve;
    resumePrompt.value = {
      progressSeconds,
      expiresAt: Date.now() + RESUME_PROMPT_MS,
    };
    resumeTimer = globalThis.setTimeout(() => {
      resolveResumePrompt(progressSeconds);
    }, RESUME_PROMPT_MS);
  });
}

export function resolveResumePrompt(choice: number | null): void {
  if (!resumePrompt.value) {
    return;
  }
  cancelPendingResume(choice);
}

function stopAutoplayCountdown(): void {
  clearAutoplayTimer();
  autoplayCountdown.value = null;
}

export function cancelAutoplayCountdown(): void {
  const hadCountdown = Boolean(autoplayCountdown.value);
  stopAutoplayCountdown();
  if (hadCountdown && currentSession && !playerError.value) {
    playbackPhase.value = "ready";
  }
}

function disposeMedia(): void {
  mediaSerial += 1;
  attachedEpoch = -1;
  if (currentEngine) {
    currentEngine.destroy();
    currentEngine = null;
  }
  try {
    videoElement?.pause();
  } catch {
    // 媒体元素已卸载时忽略。
  }
  canSeek.value = false;
  isBuffering.value = false;
  isPlaying.value = false;
}

function unbindVideoEvents(video: HTMLVideoElement): void {
  video.removeEventListener("timeupdate", handleVideoTimeUpdate);
  video.removeEventListener("loadedmetadata", handleVideoLoadedMetadata);
  video.removeEventListener("play", handleVideoPlay);
  video.removeEventListener("pause", handleVideoPause);
  video.removeEventListener("waiting", handleVideoWaiting);
  video.removeEventListener("playing", handleVideoPlaying);
  video.removeEventListener("seeking", handleVideoSeeking);
  video.removeEventListener("seeked", handleVideoSeeked);
  video.removeEventListener("ended", handleVideoEnded);
  video.removeEventListener("volumechange", handleVideoVolumeChange);
  video.removeEventListener("webkitbeginfullscreen", handleFullscreenChange);
  video.removeEventListener("webkitendfullscreen", handleFullscreenChange);
}

function bindVideoEvents(video: HTMLVideoElement): void {
  unbindVideoEvents(video);
  video.addEventListener("timeupdate", handleVideoTimeUpdate);
  video.addEventListener("loadedmetadata", handleVideoLoadedMetadata);
  video.addEventListener("play", handleVideoPlay);
  video.addEventListener("pause", handleVideoPause);
  video.addEventListener("waiting", handleVideoWaiting);
  video.addEventListener("playing", handleVideoPlaying);
  video.addEventListener("seeking", handleVideoSeeking);
  video.addEventListener("seeked", handleVideoSeeked);
  video.addEventListener("ended", handleVideoEnded);
  video.addEventListener("volumechange", handleVideoVolumeChange);
  video.addEventListener("webkitbeginfullscreen", handleFullscreenChange);
  video.addEventListener("webkitendfullscreen", handleFullscreenChange);
}

export function attachVideoElement(video: HTMLVideoElement): void {
  if (videoElement !== video) {
    if (videoElement) {
      unbindVideoEvents(videoElement);
    }
    videoElement = video;
    video.volume = volume.value;
    video.muted = isMuted.value;
    bindVideoEvents(video);
  }
  if (currentSession && surfaceMode.value === "video" && mediaEpoch.value !== attachedEpoch) {
    void startAttachedMedia();
  }
}

export function detachVideoElement(video?: HTMLVideoElement): void {
  if (video && video !== videoElement) {
    return;
  }
  if (currentSession && videoElement && isActiveMediaEvent()) {
    void persistProgress({ force: true, keepalive: true });
  }
  mediaSerial += 1;
  attachedEpoch = -1;
  if (currentEngine) {
    currentEngine.destroy();
    currentEngine = null;
  }
  if (videoElement) {
    unbindVideoEvents(videoElement);
  }
  videoElement = null;
  canSeek.value = false;
  isBuffering.value = false;
  isPlaying.value = false;
}

async function startAttachedMedia(): Promise<void> {
  const session = currentSession;
  const video = videoElement;
  const episode = session ? episodes.value[session.index] : null;
  if (!session || !video || !episode || surfaceMode.value !== "video") {
    return;
  }

  const serial = ++mediaSerial;
  const epoch = mediaEpoch.value;
  attachedEpoch = epoch;
  const surface = resolveEpisodeSurface(episode);
  if (!surface.playable || surface.mode !== "video") {
    setPlayerFailure("本集缺少可播放的视频地址");
    return;
  }

  playbackPhase.value = "resolving";
  playerReady.value = false;
  canSeek.value = false;
  setStatus("正在铺设星幕…");
  if (currentEngine) {
    currentEngine.destroy();
    currentEngine = null;
  }

  try {
    const engine = await createVideoEngine({
      video,
      src: surface.src,
      hls: surface.hls,
      startTime: pendingStartTime,
      autoplay: true,
      onReady: () => {
        if (currentSession !== session || serial !== mediaSerial) {
          return;
        }
        playerReady.value = true;
        canSeek.value = true;
        const mediaDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        duration.value = mediaDuration;
        playbackPhase.value = video.paused ? "ready" : "playing";
        isBuffering.value = video.readyState < 3;
        setStatus(video.paused ? "已就绪，点击播放" : "正在播放");
        try {
          video.playbackRate = playbackRate.value;
        } catch {
          // 原生播放器可能尚未接受倍速。
        }
        if (!session.initialRecorded) {
          const mediaTime = Number(video.currentTime);
          const initialTime = Number.isFinite(mediaTime) && mediaTime >= 0
            ? Math.max(mediaTime, session.startTime)
            : session.startTime;
          const initialDuration = mediaDuration > 0
            ? mediaDuration
            : (session.startTime > 0 ? session.resumeDuration : 0);
          session.initialRecorded = true;
          session.lastSavedAt = Date.now();
          session.lastSavedTime = initialTime;
          session.lastSavedDuration = initialDuration;
          void commitRecentPlay(session, {
            progressSeconds: initialTime,
            durationSeconds: initialDuration,
          });
        }
      },
      onError: (error) => handleMediaFailure(session, serial, error.message, error.code),
      onSeekStall: (error) => handleMediaFailure(session, serial, error.message, error.code),
      onAutoplayBlocked: () => {
        if (currentSession !== session || serial !== mediaSerial) {
          return;
        }
        playbackPhase.value = "ready";
        isPlaying.value = false;
        isBuffering.value = false;
        setStatus("点击画面开始播放", "warn");
      },
    });

    if (currentSession !== session || serial !== mediaSerial || epoch !== mediaEpoch.value) {
      engine.destroy();
      return;
    }
    currentEngine = engine;
    engine.setPlaybackRate(playbackRate.value);
  } catch (error) {
    if (currentSession !== session || serial !== mediaSerial) {
      return;
    }
    handleMediaFailure(
      session,
      serial,
      error instanceof Error ? error.message : "播放内核加载失败",
      "MEDIA_ENGINE_ERROR",
    );
  }
}

function bindLifecycle(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.addEventListener("pagehide", handlePageHide);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  document.addEventListener("fullscreenchange", handleFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
}

function unbindLifecycle(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.removeEventListener("pagehide", handlePageHide);
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  document.removeEventListener("fullscreenchange", handleFullscreenChange);
  document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
}

function handlePageHide(): void {
  void persistProgress({ force: true, keepalive: true });
}

function handleVisibilityChange(): void {
  if (document.visibilityState === "hidden") {
    void persistProgress({ force: true, keepalive: true });
  }
}

function isActiveMediaEvent(): boolean {
  return Boolean(
    playerMounted
    && currentSession
    && attachedEpoch >= 0
    && attachedEpoch === mediaEpoch.value,
  );
}

function handleVideoLoadedMetadata(): void {
  const video = videoElement;
  if (!video || !isActiveMediaEvent()) {
    return;
  }
  duration.value = Number.isFinite(video.duration) ? video.duration : 0;
  if (video.duration > 0) {
    canSeek.value = true;
  }
  try {
    video.playbackRate = playbackRate.value;
  } catch {
    // 忽略。
  }
}

function handleVideoTimeUpdate(): void {
  const session = currentSession;
  const video = videoElement;
  if (!session || !video || !isActiveMediaEvent()) {
    return;
  }
  const time = Number(video.currentTime);
  const total = Number(video.duration);
  if (Number.isFinite(time) && time >= 0) {
    currentTime.value = time;
  }
  if (Number.isFinite(total) && total > 0) {
    duration.value = total;
  }
  session.quality?.observe({
    currentTime: time,
    playbackRate: video.playbackRate || 1,
    paused: video.paused,
    seeking: video.seeking,
  });
  if (
    (!session.initialRecorded && time >= 0.5)
    || (session.lastSavedDuration <= 0 && Number.isFinite(total) && total > 0 && time >= 0.5)
  ) {
    session.initialRecorded = true;
    void persistProgress({ force: true });
  } else {
    void persistProgress();
  }
  maybeAutoTicket(session, time, total);
}

function maybeAutoTicket(session: PlaybackSession, time: number, total: number): void {
  if (
    session.autoTicketIssued
    || !Number.isFinite(total) || total <= 0
    || !Number.isFinite(time) || time < total * AUTO_TICKET_RATIO
  ) {
    return;
  }
  session.autoTicketIssued = true;
  const summary = currentMoodSummary();
  issueTicket({
    detailUrl: session.detailUrl,
    dramaName: session.dramaName,
    episodeNumber: session.episode.number,
    episodeTitle: session.episode.title,
    progressSeconds: time,
    durationSeconds: total,
    ...(summary ? { mood: summary.mood, moodCount: summary.count } : {}),
    silent: true,
  });
  pushCompanionWhisper("本集星光进度已过 65%，纪念票根悄悄打孔收好啦。");
}

function handleVideoPlay(): void {
  if (!isActiveMediaEvent()) {
    return;
  }
  isPlaying.value = true;
  isBuffering.value = false;
  stopAutoplayCountdown();
  if (!playerError.value) {
    playbackPhase.value = "playing";
    setStatus("正在播放");
  }
}

function handleVideoPause(): void {
  if (!isActiveMediaEvent() || !currentSession) {
    return;
  }
  isPlaying.value = false;
  currentSession.quality?.resetObservation();
  if (!playerError.value && playbackPhase.value === "playing") {
    playbackPhase.value = "ready";
    setStatus("已暂停");
  }
  void persistProgress({ force: true });
}

function handleVideoWaiting(): void {
  if (!isActiveMediaEvent() || !currentSession) {
    return;
  }
  isBuffering.value = true;
  currentSession.quality?.resetObservation();
}

function handleVideoPlaying(): void {
  if (!isActiveMediaEvent()) {
    return;
  }
  isBuffering.value = false;
  isPlaying.value = true;
}

function handleVideoSeeking(): void {
  if (!isActiveMediaEvent() || !currentSession) {
    return;
  }
  currentSession.quality?.resetObservation();
  isBuffering.value = true;
}

function handleVideoSeeked(): void {
  if (!isActiveMediaEvent()) {
    return;
  }
  if (currentSession) {
    currentSession.resumeApplied = true;
  }
  isBuffering.value = false;
}

function handleVideoEnded(): void {
  if (!isActiveMediaEvent()) {
    return;
  }
  handlePlaybackEnded();
}

function handleVideoVolumeChange(): void {
  const video = videoElement;
  if (!video) {
    return;
  }
  isMuted.value = Boolean(video.muted || video.volume === 0);
  if (Number.isFinite(video.volume)) {
    volume.value = Math.min(1, Math.max(0, video.volume));
  }
}

async function commitRecentPlay(
  session: PlaybackSession,
  {
    progressSeconds,
    durationSeconds,
    keepalive = false,
  }: { progressSeconds: number; durationSeconds: number; keepalive?: boolean },
): Promise<void> {
  if (isPlaybackSuppressedForUrl(session.detailUrl)) {
    return;
  }
  const safeProgress = Number.isFinite(progressSeconds) && progressSeconds >= 0 ? progressSeconds : 0;
  const safeDuration = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0;
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  try {
    await saveRecentPlay({
      detailUrl: session.detailUrl,
      dramaName: session.dramaName,
      sourceId: session.sourceId,
      episodeIndex: session.index,
      episodeNumber: session.episode.number,
      episodeTitle: session.episode.title,
      cover: session.cover,
      progressSeconds: safeProgress,
      durationSeconds: safeDuration,
      keepalive,
      clearGeneration: session.clearGeneration,
    });
  } catch (error) {
    if (
      playerMounted
      && currentSession === session
      && token.value === sessionToken
      && authSessionSerial.value === sessionSerial
    ) {
      setStatus(`播放正常，进度同步稍后重试${error instanceof Error ? `：${error.message}` : ""}`, "warn");
    }
  }
}

async function persistProgress({
  force = false,
  keepalive = false,
}: { force?: boolean; keepalive?: boolean } = {}): Promise<void> {
  const session = currentSession;
  const video = videoElement;
  if (
    !session
    || !video
    || !isActiveMediaEvent()
    || isPlaybackSuppressedForUrl(session.detailUrl)
  ) {
    return;
  }
  const time = Number(video.currentTime);
  if (!Number.isFinite(time) || time < 0) {
    return;
  }
  if (video.readyState < 1 && time <= 0) {
    return;
  }
  if (!session.resumeApplied) {
    if (time >= 0.25) {
      session.resumeApplied = true;
    } else if (session.startTime > 0) {
      return;
    }
  }
  const total = Number(video.duration);
  const safeDuration = Number.isFinite(total) && total > 0
    ? total
    : (session.lastSavedDuration > 0 ? session.lastSavedDuration : 0);
  const now = Date.now();
  if (!force && now - session.lastSavedAt < PROGRESS_SAVE_MS) {
    return;
  }
  const timeChanged = session.lastSavedTime === null || Math.abs(session.lastSavedTime - time) >= 0.25;
  const durationImproved = session.lastSavedDuration <= 0 && safeDuration > 0;
  if (!timeChanged && !durationImproved) {
    return;
  }
  session.lastSavedAt = now;
  session.lastSavedTime = time;
  session.lastSavedDuration = safeDuration;
  session.initialRecorded = true;
  await commitRecentPlay(session, {
    progressSeconds: time,
    durationSeconds: safeDuration,
    keepalive,
  });
}

export function savePlaybackProgress(
  options: { force?: boolean; keepalive?: boolean } = { force: true },
): void {
  void persistProgress({ force: options.force !== false, keepalive: Boolean(options.keepalive) });
}

function handleMediaFailure(
  session: PlaybackSession,
  serial: number,
  message: string,
  code: string,
): void {
  if (currentSession !== session || serial !== mediaSerial) {
    return;
  }
  session.quality?.failure();
  isPlaying.value = false;
  isBuffering.value = false;
  canSeek.value = false;
  const cleaned = message || "播放失败，请切换播放源";
  playerError.value = cleaned;

  const fallback = findDyttCloudFallback({
    detailUrl: sourceDetail.value?.detailUrl || session.detailUrl,
    currentSourceId: session.sourceId,
    sources: sourceDetail.value?.sources,
  });
  const fallbackKey = [session.detailUrl, session.sourceId, session.episode.number, code].join("|");
  if (fallback?.sourceId && !fallbackAttempts.has(fallbackKey)) {
    fallbackAttempts.add(fallbackKey);
    session.fallbackKey = fallbackKey;
    setStatus("直连播放失败，正在自动切换电影天堂云…", "warn");
    playbackPhase.value = "resolving";
    void switchSource(fallback.sourceId, {
      automatic: true,
      keepEpisode: {
        index: session.index,
        number: session.episode.number,
        title: session.episode.title,
      },
    });
    return;
  }

  setPlayerFailure(code === "HLS_SEEK_STALL"
    ? "跳转后长时间没有恢复，播放地址可能已失效，请重试或切换播放源"
    : cleaned);
}

async function startEpisode(
  index: number,
  {
    allowResume = false,
    resumeCandidate = null,
    startAt = 0,
  }: {
    allowResume?: boolean;
    resumeCandidate?: RecentPlayItem | null;
    startAt?: number;
  } = {},
): Promise<void> {
  if (!playerMounted) {
    return;
  }
  const episode = episodes.value[index];
  if (!episode) {
    return;
  }
  const serial = ++playbackSerial;
  stopAutoplayCountdown();
  cancelPendingResume(null);
  await persistProgress({ force: true });
  if (serial !== playbackSerial || !playerMounted) {
    return;
  }

  currentSession?.quality?.dispose();
  currentSession = null;
  updateVideoSurface();
  disposeMedia();
  currentIndex.value = index;
  playerError.value = "";
  playerReady.value = false;
  canSeek.value = false;
  currentTime.value = Math.max(0, startAt);
  duration.value = 0;
  isPlaying.value = false;
  isBuffering.value = true;
  setStatus("正在准备播放…");
  playbackPhase.value = "resolving";

  const surface = resolveEpisodeSurface(episode);
  if (!surface.playable) {
    setPlayerFailure("本集缺少可用播放地址，请切换播放源或重新导入");
    isBuffering.value = false;
    return;
  }
  surfaceMode.value = surface.mode;
  if (surface.mode === "iframe") {
    iframeSrc.value = surface.src;
    isBuffering.value = false;
    playerReady.value = true;
    playbackPhase.value = "ready";
    isPlaying.value = false;
    canSeek.value = false;
    const session: PlaybackSession = {
      serial,
      index,
      episode,
      detailUrl: detailUrl.value,
      dramaName: dramaName.value,
      cover: playerCover.value,
      sourceId: currentSourceId.value,
      sourceName: currentSourceName.value,
      clearGeneration: getRecentClearGeneration(),
      startTime: 0,
      resumeDuration: 0,
      resumeApplied: true,
      quality: null,
      lastSavedAt: Date.now(),
      lastSavedTime: 0,
      lastSavedDuration: 0,
      initialRecorded: true,
      autoTicketIssued: false,
      endedHandled: false,
      fallbackKey: "",
    };
    currentSession = session;
    setStatus("网页播放源 · 使用源站控件");
    void commitRecentPlay(session, { progressSeconds: 0, durationSeconds: 0 });
    return;
  }

  iframeSrc.value = "about:blank";
  let chosenStart = Math.max(0, startAt);
  let resumeDuration = 0;
  if (allowResume && shouldShowResumePrompt(resumeCandidate)) {
    setStatus(`上次看到 ${formatMediaTime(resumeCandidate!.progressSeconds)}`);
    playbackPhase.value = "resolving";
    const choice = await waitForResumeChoice(resumeCandidate!.progressSeconds);
    if (serial !== playbackSerial || !playerMounted) {
      return;
    }
    if (choice === null) {
      return;
    }
    chosenStart = Math.max(0, choice);
    if (chosenStart > 0) {
      const candidateDuration = Number(resumeCandidate?.durationSeconds);
      resumeDuration = Number.isFinite(candidateDuration) && candidateDuration > 0 ? candidateDuration : 0;
    }
    playbackPhase.value = "resolving";
    setStatus("正在准备播放…");
  }

  const quality = createSourceQualitySession({
    apiRequest,
    detailUrl: detailUrl.value,
    sourceId: currentSourceId.value,
  });
  currentSession = {
    serial,
    index,
    episode,
    detailUrl: detailUrl.value,
    dramaName: dramaName.value,
    cover: playerCover.value,
    sourceId: currentSourceId.value,
    sourceName: currentSourceName.value,
    clearGeneration: getRecentClearGeneration(),
    startTime: chosenStart,
    resumeDuration,
    resumeApplied: chosenStart <= 0,
    quality,
    lastSavedAt: 0,
    lastSavedTime: null,
    lastSavedDuration: 0,
    initialRecorded: false,
    autoTicketIssued: false,
    endedHandled: false,
    fallbackKey: "",
  };
  pendingStartTime = chosenStart;
  currentTime.value = chosenStart;
  mediaEpoch.value += 1;
}

function updateVideoSurface(): void {
  const episode = episodes.value[currentIndex.value];
  if (!episode) {
    surfaceMode.value = "video";
    iframeSrc.value = "about:blank";
    return;
  }
  const surface = resolveEpisodeSurface(episode);
  if (surface.mode === "iframe") {
    exitPseudoFullscreen();
  }
  surfaceMode.value = surface.mode;
  iframeSrc.value = surface.mode === "iframe" ? surface.src : "about:blank";
}

async function loadSeed(seed: PlayerSeed, lifecycle: number): Promise<void> {
  activeSeed = seed;
  activeImportController?.abort();
  const controller = new AbortController();
  activeImportController = controller;
  playerError.value = "";
  playbackPhase.value = "importing";
  playerReady.value = false;
  isBuffering.value = true;
  canSeek.value = false;
  setStatus("正在导入播放列表…");
  try {
    const data = await requestPlaylist(seed, controller.signal);
    if (lifecycle !== lifecycleSerial || controller.signal.aborted) {
      return;
    }
    applyImportedPlaylist(data);
    const index = chooseInitialIndex(data.episodes, seed);
    currentIndex.value = index;
    const episode = data.episodes[index];
    const recent = seed.resumeRecent || findResumeCandidate(index, episode.number, data.sourceId);
    isBuffering.value = false;
    await startEpisode(index, {
      allowResume: true,
      resumeCandidate: recent,
      startAt: 0,
    });
  } catch (error) {
    if (lifecycle !== lifecycleSerial || controller.signal.aborted) {
      return;
    }
    const name = (error as Error)?.name;
    if (name === "AbortError") {
      return;
    }
    isBuffering.value = false;
    setPlayerFailure(error instanceof Error ? error.message : "播放列表导入失败");
  } finally {
    if (activeImportController === controller) {
      activeImportController = null;
    }
  }
}

export async function mountPlayer(): Promise<void> {
  if (playerMounted) {
    return;
  }
  playerMounted = true;
  const lifecycle = ++lifecycleSerial;
  const request = takePlayRequest();
  playerOriginRoute.value = originForKind(request?.kind || "refresh");
  activeSeed = null;
  fallbackAttempts.clear();
  currentSession = null;
  currentEngine = null;
  // Preact 子组件 TheaterVideoSurface 的 useEffect 先于父组件 mountPlayer 运行，
  // 若 videoElement 已连接到当前 DOM 则保留引用，避免首次进页时被误清空。
  if (videoElement && !videoElement.isConnected) {
    unbindVideoEvents(videoElement);
    videoElement = null;
  }
  mediaEpoch.value = 0;
  attachedEpoch = -1;
  pendingStartTime = 0;
  dramaName.value = "";
  detailUrl.value = "";
  playerCover.value = "";
  sourceDetail.value = null;
  currentSourceId.value = "";
  currentSourceName.value = "";
  episodes.value = [];
  currentIndex.value = 0;
  surfaceMode.value = "video";
  iframeSrc.value = "about:blank";
  currentTime.value = 0;
  duration.value = 0;
  isPlaying.value = false;
  isBuffering.value = true;
  canSeek.value = false;
  playerReady.value = false;
  playerError.value = "";
  switchingSourceId.value = "";
  stopAutoplayCountdown();
  cancelPendingResume(null);
  bindLifecycle();

  await Promise.all([
    loadRecentPlays({ loading: false }).catch(() => undefined),
    loadWatchlist({ loading: false }).catch(() => undefined),
  ]);
  if (lifecycle !== lifecycleSerial || !playerMounted) {
    return;
  }

  let seed: PlayerSeed | null = request ? seedFromRequest(request) : null;
  if (!seed) {
    const recent = recentPlays.value[0];
    if (recent) {
      seed = seedFromRecent(recent);
    }
  }
  if (!seed) {
    isBuffering.value = false;
    setPlayerFailure("还没有可以播放的剧集，回星光大厅挑一部吧");
    return;
  }
  await loadSeed(seed, lifecycle);
}

export function unmountPlayer(): void {
  if (!playerMounted) {
    return;
  }
  void persistProgress({ force: true, keepalive: true });
  playerMounted = false;
  lifecycleSerial += 1;
  playbackSerial += 1;
  mediaSerial += 1;
  sourceSwitchSerial += 1;
  activeImportController?.abort();
  activeImportController = null;
  activeSourceSwitchController?.abort();
  activeSourceSwitchController = null;
  stopAutoplayCountdown();
  cancelPendingResume(null);
  currentSession?.quality?.dispose();
  currentSession = null;
  disposeMedia();
  if (videoElement) {
    unbindVideoEvents(videoElement);
  }
  videoElement = null;
  exitPseudoFullscreen();
  syncFullscreenState();
  unbindLifecycle();
  clearCompanionMood();
  playerReady.value = false;
  isPlaying.value = false;
  isBuffering.value = false;
  canSeek.value = false;
  playbackPhase.value = "idle";
}

export function goBackFromPlayer(): void {
  void persistProgress({ force: true, keepalive: true });
  setRoute(playerOriginRoute.value);
}

export function retryPlayerLoad(): void {
  if (!activeSeed || !playerMounted) {
    return;
  }
  void loadSeed(activeSeed, lifecycleSerial);
}

export function retryCurrentEpisode(): void {
  if (episodes.value.length === 0) {
    retryPlayerLoad();
    return;
  }
  const startAt = Math.max(0, currentTime.value);
  void startEpisode(currentIndex.value, { startAt });
}

export function playEpisodeByIndex(index: number): void {
  if (switchingSourceId.value || index < 0 || index >= episodes.value.length) {
    return;
  }
  void startEpisode(index);
}

export function playPreviousEpisode(): void {
  if (!hasPreviousEpisode.value) {
    return;
  }
  void startEpisode(currentIndex.value - 1);
}

export function playNextEpisode(): void {
  if (!hasNextEpisode.value) {
    return;
  }
  void startEpisode(currentIndex.value + 1);
}

export function confirmAutoplayNext(): void {
  const countdown = autoplayCountdown.value;
  if (!countdown || !playerMounted || route.value !== "play") {
    stopAutoplayCountdown();
    return;
  }
  stopAutoplayCountdown();
  void startEpisode(countdown.nextIndex);
}

function handlePlaybackEnded(): void {
  const session = currentSession;
  if (!session || session.endedHandled) {
    return;
  }
  session.endedHandled = true;
  isPlaying.value = false;
  void persistProgress({ force: true });
  const nextIndex = currentIndex.value + 1;
  if (nextIndex >= episodes.value.length) {
    playbackPhase.value = "ready";
    setStatus("已经是最后一集了");
    showToast("全剧终啦，这一路的票根都帮你收好了", "ok", { durationMs: 4200 });
    return;
  }
  const nextEpisode = episodes.value[nextIndex];
  playbackPhase.value = "countdown";
  autoplayCountdown.value = {
    nextIndex,
    nextTitle: nextEpisode.title,
    expiresAt: Date.now() + AUTOPLAY_SECONDS * 1000,
  };
  clearAutoplayTimer();
  autoplayTimer = globalThis.setTimeout(() => {
    autoplayTimer = null;
    confirmAutoplayNext();
  }, AUTOPLAY_SECONDS * 1000);
}

export function togglePlayback(): void {
  const video = videoElement;
  if (!video) {
    return;
  }
  if (video.paused) {
    const result = currentEngine ? currentEngine.play() : video.play();
    void result.catch(() => {
      setStatus("点击画面重新播放", "warn");
    });
  } else {
    if (currentEngine) {
      currentEngine.pause();
    } else {
      video.pause();
    }
  }
}

export function getCurrentPlaybackTime(): number | null {
  return surfaceMode.value === "video" ? Math.max(0, currentTime.value) : null;
}

export function canSeekPlayback(): boolean {
  return surfaceMode.value === "video" && canSeek.value && Boolean(videoElement);
}

export function seekToSeconds(seconds: number): boolean {
  if (!canSeekPlayback() || !Number.isFinite(seconds)) {
    return false;
  }
  if (currentSession) {
    currentSession.resumeApplied = true;
    currentSession.quality?.resetObservation();
  }
  currentEngine?.seekTo(seconds);
  currentTime.value = Math.max(0, seconds);
  return true;
}

export function seekBySeconds(deltaSeconds: number): boolean {
  if (!canSeekPlayback() || !Number.isFinite(deltaSeconds)) {
    return false;
  }
  const durationValue = duration.value;
  const upperBound = durationValue > 0 ? Math.max(0, durationValue - 0.5) : Infinity;
  const target = Math.min(upperBound, Math.max(0, currentTime.value + deltaSeconds));
  return seekToSeconds(target);
}

export function skipIntro(): void {
  if (!canSeekPlayback()) {
    return;
  }
  if (seekBySeconds(90)) {
    showToast("已跳过 90 秒片头", "ok", { durationMs: 1600 });
  }
}

export function setPlaybackRate(value: number): void {
  const normalized = normalizePlaybackRate(value);
  playbackRate.value = normalized;
  writeRaw(PLAYBACK_RATE_KEY, String(normalized));
  currentEngine?.setPlaybackRate(normalized);
  if (videoElement) {
    try {
      videoElement.playbackRate = normalized;
    } catch {
      // 忽略。
    }
  }
}

export function cyclePlaybackRate(): void {
  const current = playbackRate.value;
  const next = PLAYBACK_RATE_PRESETS.find((preset) => preset > current + 0.001)
    ?? PLAYBACK_RATE_PRESETS[0];
  setPlaybackRate(next);
}

export function setTemporaryPlaybackRate(value: number): void {
  if (!videoElement) {
    return;
  }
  try {
    videoElement.playbackRate = Math.min(2.5, Math.max(0.5, value));
  } catch {
    // 忽略。
  }
}

export function restorePlaybackRate(): void {
  setTemporaryPlaybackRate(playbackRate.value);
}

export function setPlayerVolume(next: number): number {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(next) ? next : 1));
  volume.value = clamped;
  isMuted.value = clamped === 0;
  if (videoElement) {
    try {
      videoElement.volume = clamped;
      videoElement.muted = clamped === 0;
    } catch {
      // 忽略受限设备音量写保护。
    }
  }
  return clamped;
}

export function adjustPlayerVolume(delta: number): number {
  const base = isMuted.value ? 0 : volume.value;
  return setPlayerVolume(Math.round((base + delta) * 20) / 20);
}

export function toggleMute(): boolean {
  const nextMuted = !isMuted.value;
  isMuted.value = nextMuted;
  if (!nextMuted && volume.value === 0) {
    volume.value = 0.6;
  }
  if (videoElement) {
    try {
      if (!nextMuted && videoElement.volume === 0) {
        videoElement.volume = volume.value;
      }
      videoElement.muted = nextMuted;
    } catch {
      // 忽略。
    }
  }
  return nextMuted;
}

type FullscreenDocument = Document & {
  fullscreenElement?: Element | null;
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  exitFullscreen?: () => Promise<void>;
  webkitExitFullscreen?: () => void;
};

type FullscreenContainer = HTMLElement & {
  webkitRequestFullscreen?: () => void | Promise<void>;
};

type FullscreenVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitSupportsFullscreen?: boolean;
  webkitDisplayingFullscreen?: boolean;
};

function getFullscreenDoc(): FullscreenDocument | null {
  return typeof document !== "undefined" ? (document as FullscreenDocument) : null;
}

function isNativeFullscreenActive(): boolean {
  const doc = getFullscreenDoc();
  if (doc && (doc.fullscreenElement || doc.webkitFullscreenElement)) {
    return true;
  }
  const video = videoElement as FullscreenVideo | null;
  return Boolean(video?.webkitDisplayingFullscreen);
}

function tryLockLandscapeOnTouch(): void {
  try {
    if (typeof window === "undefined") {
      return;
    }
    const coarse = typeof window.matchMedia === "function"
      && window.matchMedia("(pointer: coarse)").matches;
    if (!coarse) {
      return;
    }
    const orientation = window.screen?.orientation as (ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    }) | undefined;
    if (orientation && typeof orientation.lock === "function") {
      void orientation.lock("landscape").catch(() => undefined);
    }
  } catch {
    // 非支持横屏锁定的环境静默忽略。
  }
}

function tryUnlockOrientation(): void {
  try {
    if (typeof window === "undefined") {
      return;
    }
    const orientation = window.screen?.orientation;
    if (orientation && typeof orientation.unlock === "function") {
      orientation.unlock();
    }
  } catch {
    // 忽略。
  }
}

function clearFullscreenVerifyTimer(): void {
  fullscreenVerifyTimer = clearTimestamp(fullscreenVerifyTimer);
}

function setPseudoFullscreenBodyClass(active: boolean): void {
  try {
    document.body?.classList?.toggle("is-player-pseudo-fullscreen", active);
  } catch {
    // 忽略。
  }
}

function enterPseudoFullscreen(): void {
  clearFullscreenVerifyTimer();
  isPseudoFullscreen.value = true;
  isFullscreen.value = true;
  setPseudoFullscreenBodyClass(true);
  tryLockLandscapeOnTouch();
}

function exitPseudoFullscreen(): void {
  clearFullscreenVerifyTimer();
  if (!isPseudoFullscreen.value) {
    setPseudoFullscreenBodyClass(false);
    return;
  }
  isPseudoFullscreen.value = false;
  setPseudoFullscreenBodyClass(false);
  isFullscreen.value = isNativeFullscreenActive();
  if (!isFullscreen.value) {
    tryUnlockOrientation();
  }
}

function syncFullscreenState(): void {
  const nativeActive = isNativeFullscreenActive();
  if (nativeActive) {
    clearFullscreenVerifyTimer();
    if (isPseudoFullscreen.value) {
      isPseudoFullscreen.value = false;
      setPseudoFullscreenBodyClass(false);
    }
  }
  isFullscreen.value = nativeActive || isPseudoFullscreen.value;
  if (!isFullscreen.value) {
    tryUnlockOrientation();
  }
}

function scheduleNativeFullscreenVerify(delayMs = 220): void {
  clearFullscreenVerifyTimer();
  fullscreenVerifyTimer = globalThis.setTimeout(() => {
    fullscreenVerifyTimer = null;
    syncFullscreenState();
    if (!isNativeFullscreenActive() && !isPseudoFullscreen.value) {
      enterPseudoFullscreen();
    } else if (isNativeFullscreenActive()) {
      tryLockLandscapeOnTouch();
    }
  }, delayMs);
}

function handleFullscreenChange(): void {
  syncFullscreenState();
}

export function exitPlayerFullscreen(): void {
  clearFullscreenVerifyTimer();
  const doc = getFullscreenDoc();
  const video = videoElement as FullscreenVideo | null;
  try {
    if (doc && (doc.fullscreenElement || doc.webkitFullscreenElement)) {
      if (typeof doc.exitFullscreen === "function") {
        void doc.exitFullscreen().catch(() => undefined);
      } else {
        doc.webkitExitFullscreen?.();
      }
    } else if (video?.webkitDisplayingFullscreen) {
      video.webkitExitFullscreen?.();
    }
  } catch {
    // 忽略。
  }
  exitPseudoFullscreen();
  syncFullscreenState();
}

export function requestPlayerFullscreen(targetContainer?: HTMLElement | null): void {
  const doc = getFullscreenDoc();
  const video = videoElement as FullscreenVideo | null;

  if (isNativeFullscreenActive() || isPseudoFullscreen.value) {
    exitPlayerFullscreen();
    return;
  }

  const container = (
    targetContainer
    || video?.parentElement
    || doc?.querySelector?.<HTMLElement>(".theater-surface")
    || null
  ) as FullscreenContainer | null;

  // 1. 优先对容器发起原生全屏（保留自定义播控、倍速与手势）。
  if (container && doc) {
    const canStandard = doc.fullscreenEnabled !== false
      && typeof container.requestFullscreen === "function";
    if (canStandard) {
      try {
        const result = container.requestFullscreen();
        // 部分内嵌 WebView（如 Electron webview / 微信）调用 requestFullscreen 会挂起或静默 resolve
        // 但 fullscreenElement 仍为空：通过 220ms 校验自动降级为网页全屏，保证每次点击都生效。
        scheduleNativeFullscreenVerify(220);
        if (result && typeof result.then === "function") {
          void result.then(() => {
            syncFullscreenState();
            if (isNativeFullscreenActive()) {
              tryLockLandscapeOnTouch();
            } else {
              scheduleNativeFullscreenVerify(80);
            }
          }).catch(() => {
            enterPseudoFullscreen();
          });
          return;
        }
        return;
      } catch {
        clearFullscreenVerifyTimer();
        // 继续尝试 WebKit 或网页全屏兜底。
      }
    }

    const webkitRequest = container.webkitRequestFullscreen;
    if (doc.webkitFullscreenEnabled !== false && typeof webkitRequest === "function") {
      try {
        const result = webkitRequest.call(container);
        scheduleNativeFullscreenVerify(220);
        if (result && typeof (result as Promise<void>).then === "function") {
          void (result as Promise<void>).then(() => {
            syncFullscreenState();
            if (isNativeFullscreenActive()) {
              tryLockLandscapeOnTouch();
            } else {
              scheduleNativeFullscreenVerify(80);
            }
          }).catch(() => {
            enterPseudoFullscreen();
          });
          return;
        }
        return;
      } catch {
        clearFullscreenVerifyTimer();
        // 继续尝试 iOS video 原生全屏或网页全屏兜底。
      }
    }
  }

  // 2. iOS Safari 仅支持 <video> 自身原生全屏：同步在点击手势内发起。
  if (
    video
    && typeof video.webkitEnterFullscreen === "function"
    && video.webkitSupportsFullscreen !== false
    && video.readyState >= 1
  ) {
    try {
      video.webkitEnterFullscreen();
      syncFullscreenState();
      return;
    } catch {
      // 例如 WKWebView 或流未就绪时自动降级网页全屏。
    }
  }

  // 3. 受限浏览器/内嵌 WebView 统一降级为网页全屏（100vw × 100dvh），保证按钮永不失效。
  if (container) {
    enterPseudoFullscreen();
    return;
  }

  setStatus("当前浏览器暂不允许全屏", "warn");
}

export function togglePictureInPicture(): void {
  const video = videoElement as (HTMLVideoElement & {
    requestPictureInPicture?: () => Promise<unknown>;
  }) | null;
  const pipDocument = document as Document & {
    pictureInPictureEnabled?: boolean;
    pictureInPictureElement?: Element | null;
    exitPictureInPicture?: () => Promise<void>;
  };
  if (!video || !pipDocument.pictureInPictureEnabled) {
    setStatus("当前浏览器不支持画中画", "warn");
    return;
  }
  try {
    if (pipDocument.pictureInPictureElement) {
      void pipDocument.exitPictureInPicture?.().catch(() => undefined);
      return;
    }
    if (typeof video.requestPictureInPicture === "function") {
      void video.requestPictureInPicture().catch(() => {
        setStatus("画中画打开失败", "warn");
      });
    }
  } catch {
    setStatus("画中画打开失败", "warn");
  }
}

function currentMoodSummary(): { mood: FanMood; count: number } | null {
  const episode = currentEpisode.value;
  if (!episode || !detailUrl.value) {
    return null;
  }
  const counts = episodeMoodCounts(detailUrl.value, episode.number);
  let mood: FanMood | null = null;
  let count = 0;
  for (const candidate of MOOD_ORDER) {
    if (counts[candidate] > count) {
      mood = candidate;
      count = counts[candidate];
    }
  }
  return mood && count > 0 ? { mood, count } : null;
}

export function punchEpisodeTicket(): void {
  const episode = currentEpisode.value;
  if (!episode || !detailUrl.value || !dramaName.value) {
    return;
  }
  const summary = currentMoodSummary();
  issueTicket({
    detailUrl: detailUrl.value,
    dramaName: dramaName.value,
    episodeNumber: episode.number,
    episodeTitle: episode.title,
    progressSeconds: currentTime.value,
    durationSeconds: duration.value,
    ...(summary ? { mood: summary.mood, moodCount: summary.count } : {}),
  });
}

export function triggerCompanionCall(mood: FanMood): void {
  const episode = currentEpisode.value;
  if (!episode || !detailUrl.value || !dramaName.value) {
    return;
  }
  reactToMood(mood);
  vibrate("tap");
  const meta = FAN_MOOD_META[mood];
  if (surfaceMode.value === "video" && canSeekPlayback()) {
    const seconds = Math.max(0, Math.floor(currentTime.value));
    addEpisodeBookmark({
      detailUrl: detailUrl.value,
      episodeNumber: episode.number,
      episodeTitle: episode.title,
      seconds,
      mood,
    });
    showToast(
      `已记下 ${formatMediaTime(seconds)} 的${meta.shortLabel}时间点`,
      "ok",
      { durationMs: 1800 },
    );
    return;
  }
  // iframe 无法读取精确秒数：降级为本集心情贴纸并写入票根。
  issueTicket({
    detailUrl: detailUrl.value,
    dramaName: dramaName.value,
    episodeNumber: episode.number,
    episodeTitle: episode.title,
    progressSeconds: currentTime.value,
    durationSeconds: duration.value,
    mood,
    bumpMood: true,
    silent: true,
  });
  showToast("网页播放源读不到秒数，心情贴纸已收进本集票根", "ok", { durationMs: 2000 });
}

export function removeBookmarkFromEpisode(id: string): void {
  removeEpisodeBookmark(id);
}

export function bookmarksForCurrentEpisode() {
  const episode = currentEpisode.value;
  if (!episode) {
    return [];
  }
  return episodeBookmarks(detailUrl.value, episode.number);
}

export function moodCountsForCurrentEpisode(): Record<FanMood, number> {
  const episode = currentEpisode.value;
  if (!episode) {
    return { volt: 0, coffee: 0, leaf: 0, tissue: 0 };
  }
  return episodeMoodCounts(detailUrl.value, episode.number);
}

export function openChatForCurrentEpisode(): void {
  const episode = currentEpisode.value;
  if (!episode) {
    return;
  }
  const duty = companionDuty.value;
  const time = getCurrentPlaybackTime();
  requestCompanionChat({
    persona: duty,
    mode: duty === "dual" ? "dual_theater" : "single",
    context: {
      dramaName: dramaName.value,
      episodeTitle: episode.title,
      progressText: time !== null ? `看到 ${formatMediaTime(time)}` : "网页播放源",
    },
  });
}

export async function switchSource(
  sourceId: string,
  {
    automatic = false,
    keepEpisode,
  }: {
    automatic?: boolean;
    keepEpisode?: { index?: number; number?: number; title?: string };
  } = {},
): Promise<void> {
  const normalizedSourceId = String(sourceId || "").trim();
  if (
    !normalizedSourceId
    || !sourceDetail.value?.detailUrl
    || switchingSourceId.value
    || normalizedSourceId === currentSourceId.value
  ) {
    return;
  }
  const previousEpisode = currentEpisode.value;
  const identity = keepEpisode || {
    index: currentIndex.value,
    number: previousEpisode?.number,
    title: previousEpisode?.title,
  };
  const detail = sourceDetail.value;
  const recentDramaName = dramaName.value;
  const serial = ++sourceSwitchSerial;
  activeSourceSwitchController?.abort();
  const controller = new AbortController();
  activeSourceSwitchController = controller;
  switchingSourceId.value = normalizedSourceId;
  playerError.value = "";
  playbackPhase.value = "resolving";
  setStatus(automatic ? "直连播放失败，正在切换电影天堂云…" : "正在切换播放源，会保留当前集数…", "warn");
  await persistProgress({ force: true });
  currentSession?.quality?.dispose();
  currentSession = null;
  disposeMedia();

  try {
    const data = await requestPlaylist({
      detailUrl: detail.detailUrl,
      dramaName: recentDramaName,
      sourceId: normalizedSourceId,
    }, controller.signal);
    if (serial !== sourceSwitchSerial || controller.signal.aborted) {
      return;
    }
    const matchedIndex = findMatchingEpisodeIndex(data.episodes, identity);
    if (automatic && matchedIndex < 0) {
      throw new Error(`新播放源没有第 ${identity.number || Number(identity.index) + 1} 集`);
    }
    applyImportedPlaylist(data);
    const targetIndex = matchedIndex >= 0
      ? matchedIndex
      : Math.min(Math.max(0, Number(identity.index) || 0), data.episodes.length - 1);
    currentIndex.value = targetIndex;
    switchingSourceId.value = "";
    await startEpisode(targetIndex);
  } catch (error) {
    if (serial !== sourceSwitchSerial || controller.signal.aborted) {
      return;
    }
    const name = (error as Error)?.name;
    if (name === "AbortError") {
      return;
    }
    setPlayerFailure(error instanceof Error ? error.message : "切换播放源失败");
  } finally {
    if (activeSourceSwitchController === controller) {
      activeSourceSwitchController = null;
    }
    if (serial === sourceSwitchSerial) {
      switchingSourceId.value = "";
    }
  }
}

export function switchToAlternateSource(): void {
  const alternate = sourceDetail.value?.sources.find(
    (source) => source.sourceId !== currentSourceId.value,
  );
  if (!alternate) {
    setStatus("暂无其他播放源，请重新导入或重试本集", "warn");
    return;
  }
  void switchSource(alternate.sourceId);
}


export function isPlayRouteActive(): boolean {
  return route.value === "play";
}
