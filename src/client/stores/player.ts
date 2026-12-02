import {
  findDyttCloudFallback,
  findMatchingEpisodeIndex,
} from "@legacy/core/playback-fallback.js";
import { normalizePlaylist, normalizeSourceDetail } from "@legacy/core/normalizers.js";
import { readPlaybackProgress } from "@legacy/core/playback-progress.js";
import { normalizeRecentPlays } from "@legacy/core/recent-plays.js";
import { createTimeoutMonitor } from "@legacy/core/timeout-monitor.js";
import { STORAGE_KEYS } from "@legacy/core/constants.js";
import { getNextEpisode } from "@legacy/features/autoplay-countdown.js";
import { shouldShowResumePrompt } from "@legacy/features/resume-prompt.js";
import { getHlsMediaUrl } from "@legacy/services/hls-url.js";
import { createSourceQualitySession } from "@legacy/services/source-quality.js";
import {
  restorePlaylist,
  restoreSourceDetail,
  saveCurrentEpisode,
  savePlaylist,
  saveSourceDetail,
} from "@legacy/services/storage.js";
import { effect, signal } from "@preact/signals";
import {
  beginPlaybackIntent,
  clearUnifiedMediaSource,
  isCurrentPlaybackIntent,
  loadUnifiedMediaPlayer,
} from "../media/playerLoader";
import type {
  Episode,
  MediaPlayerElement,
  PlaybackPhase,
  RecentPlayItem,
  SearchResultItem,
  SourceDetail,
  StatusTone,
  WatchlistItem,
} from "../types";
import { apiRequest, authSessionSerial, buildImportPath, token } from "./api";
import { companionDuty, getCurrentEpisodeMoods } from "./companion";
import { emitFanBurst, quietMode } from "./fan";
import { issueTicket } from "./fanJournal";
import { showToast } from "./toast";
import {
  clearPlaybackSuppression,
  closeLibrarySheet,
  commitSyncedRecentPlay,
  enqueueRecentMutation,
  getRecentClearGeneration,
  isPlaybackSuppressedForUrl,
  isRecentWriteBlocked,
  openLibrarySheet,
  recentBusyId,
  recentMessage,
  recentPlays,
  watchlistBusyId,
  watchlistMessage,
} from "./library";
import { isPlayHash, route, setRoute } from "./router";
import { searchMessage, selectedResultDetailUrl, setSearchStatus } from "./search";
import { closeVodSourceSheet } from "./vodSources";

export type EpisodeStatus = "idle" | "resolving" | "ready" | "error";

export interface ResumePromptState {
  progressSeconds: number;
}

export interface AutoplayCountdownState {
  nextIndex: number;
  nextTitle: string;
  duration: number;
  sessionSerial: number;
}

interface PlaybackSession {
  serial: number;
  index: number;
  episode: Episode;
  detailUrl: string;
  dramaName: string;
  sourceId: string;
  token: string;
  authSerial: number;
  clearGeneration: number;
  ready: boolean;
  suppressed?: boolean;
  mediaUrl?: string;
  lastSavedAt: number;
  lastSavedTime: number | null;
  autoTicketIssued?: boolean;
  quality?: ReturnType<typeof createSourceQualitySession>;
}

function readInitialEpisodeIndex(): number {
  try {
    const parsed = Number(globalThis.localStorage?.getItem(STORAGE_KEYS.currentEpisode) || "0");
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

const PLAYBACK_RATE_KEY = "etp-playback-rate-v1";
export const PLAYBACK_RATE_PRESETS = [0.75, 1, 1.25, 1.5, 2] as const;
let applyingPlaybackRate = false;

function normalizePlaybackRate(value: number): number {
  return Number.isFinite(value) && value >= 0.5 && value <= 2.5 ? value : 1;
}

function readPlaybackRate(): number {
  try {
    return normalizePlaybackRate(Number(globalThis.localStorage?.getItem(PLAYBACK_RATE_KEY)));
  } catch {
    return 1;
  }
}

export const playbackRate = signal<number>(readPlaybackRate());
export const dramaName = signal<string>("");
export const episodePanelTitle = signal<string>("选集");
export const episodeCountText = signal<string>("");
export const episodes = signal<Episode[]>([]);
export const currentIndex = signal<number>(readInitialEpisodeIndex());
export const currentSourceId = signal<string>("");
export const sourceDetail = signal<SourceDetail | null>(null);

export const playbackPhase = signal<PlaybackPhase>("idle");
export const playbackReady = signal<boolean>(false);
export const surfaceMode = signal<"video" | "iframe">("video");
export const iframeSrc = signal<string>("about:blank");
export const nowTitle = signal<string>("");
export const playerStatus = signal<string>("");
export const playerStatusState = signal<"" | "resolving" | "ready" | "error">("");
export const sourceStatus = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const showRecoveryActions = signal<boolean>(false);
export const episodesLoading = signal<boolean>(false);
export const episodesLoadingMessage = signal<string>("正在加载选集…");
export const switchingSourceId = signal<string>("");
export const episodeStatusMap = signal<Record<number, EpisodeStatus>>({});
export const resumePrompt = signal<ResumePromptState | null>(null);
export const autoplayCountdown = signal<AutoplayCountdownState | null>(null);
export const episodeSheetOpen = signal<boolean>(false);

export const registeredMediaPlayer = signal<MediaPlayerElement | null>(null);
let mediaPlayerEl: MediaPlayerElement | null = null;
let resolveSerial = 0;
let sourceSwitchSerial = 0;
let activePlaybackController: AbortController | null = null;
let activeSourceSwitchController: AbortController | null = null;
let selectionController: AbortController | null = null;
let playbackSession: PlaybackSession | null = null;
let activePlaybackFallbackKey = "";
let endedAdvancedSrc: string | null = null;
let cancelResumeSelection: (() => void) | null = null;
let resolveResumeChoice: ((time: number | null) => void) | null = null;

const playbackMonitor = createTimeoutMonitor<{ session: PlaybackSession; phase: string }>(
  15000,
  ({ session, phase }) => {
    if (playbackSession !== session || session.serial !== resolveSerial) {
      return;
    }
    setSourceStatus(`${phase}超时，请重试或切换播放源`, "warn");
    showRecoveryActions.value = true;
  },
);

export function registerMediaPlayer(el: MediaPlayerElement | null): void {
  mediaPlayerEl = el;
  registeredMediaPlayer.value = el;
  if (!el) {
    playbackReady.value = false;
    if (playbackPhase.value === "playing") playbackPhase.value = "idle";
  }
}

export function mountPlayerDocumentTitle(): () => void {
  return effect(() => {
    const activeRoute = route.value;
    const title = dramaName.value.trim();
    const index = currentIndex.value;
    const statusTitle = nowTitle.value;
    const episodeTitle = (episodes.value[index]?.title ?? statusTitle).trim();
    document.title = activeRoute === "play" && title
      ? `${title}${episodeTitle ? ` · ${episodeTitle}` : ""} - 發發的放映室`
      : "發發的放映室 · SANCTUARY";
  });
}

export function restorePlaybackRate(): void {
  if (surfaceMode.value !== "video" || !mediaPlayerEl) return;
  const rate = playbackRate.value;
  // provider 切换期间可能尚不可写；就绪回调会再次应用。
  applyingPlaybackRate = true;
  try {
    try {
      if ("playbackRate" in mediaPlayerEl) mediaPlayerEl.playbackRate = rate;
    } catch { /* 静默降级 */ }
    try {
      const video = mediaPlayerEl.provider?.video;
      if (video && video.playbackRate !== rate) video.playbackRate = rate;
    } catch { /* 静默降级 */ }
  } finally {
    applyingPlaybackRate = false;
  }
}

export function setPlaybackRate(value: number): void {
  playbackRate.value = normalizePlaybackRate(value);
  try {
    globalThis.localStorage?.setItem(PLAYBACK_RATE_KEY, String(playbackRate.value));
  } catch { /* 存储不可用时保留本次会话设置。 */ }
  restorePlaybackRate();
}

export function handleMediaRateChange(event?: Event): void {
  // 换集/清空媒体以及程序主动同步倍速时，不反向覆盖用户偏好。
  if (applyingPlaybackRate || surfaceMode.value !== "video" || !playbackSession?.ready || !mediaPlayerEl) return;
  const detailRate = typeof (event as CustomEvent | undefined)?.detail === "number"
    ? (event as CustomEvent<number>).detail
    : NaN;
  const rawRate = Number.isFinite(detailRate) && detailRate >= 0.5 && detailRate <= 2.5
    ? detailRate
    : Number(mediaPlayerEl.provider?.video?.playbackRate ?? mediaPlayerEl.playbackRate);
  if (Number.isFinite(rawRate) && rawRate !== playbackRate.value) {
    setPlaybackRate(rawRate);
  }
}

export function canSeekPlayback(): boolean {
  if (surfaceMode.value !== "video" || !mediaPlayerEl) return false;
  const phase = playbackPhase.value;
  return playbackReady.value && (phase === "ready" || phase === "playing" || phase === "countdown")
    && !episodesLoading.value && !showRecoveryActions.value
    && mediaPlayerEl.state?.canSeek !== false && !mediaPlayerEl.state?.live
    && mediaPlayerEl.provider?.video?.readyState !== 0;
}

export function seekBySeconds(deltaSeconds: number): boolean {
  if (!Number.isFinite(deltaSeconds) || !canSeekPlayback() || !mediaPlayerEl) return false;
  const media = mediaPlayerEl.provider?.video ?? mediaPlayerEl;
  const currentTime = Number(media.currentTime);
  if (!Number.isFinite(currentTime)) return false;
  const duration = Number(media.duration);
  const upperBound = Number.isFinite(duration) && duration >= 0 ? Math.max(0, duration - 1) : Infinity;
  const target = Math.min(upperBound, Math.max(0, currentTime + deltaSeconds));
  try {
    if (mediaPlayerEl.remoteControl?.seek) mediaPlayerEl.remoteControl.seek(target);
    else mediaPlayerEl.currentTime = target;
    return true;
  } catch {
    return false;
  }
}

export function getCurrentPlaybackTime(): number | null {
  if (surfaceMode.value !== "video" || !mediaPlayerEl || !canSeekPlayback()) {
    return null;
  }
  const media = mediaPlayerEl.provider?.video ?? mediaPlayerEl;
  const currentTime = Number(media.currentTime);
  return Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : null;
}

export function seekToSeconds(targetSeconds: number): boolean {
  if (!Number.isFinite(targetSeconds) || !canSeekPlayback() || !mediaPlayerEl) return false;
  const media = mediaPlayerEl.provider?.video ?? mediaPlayerEl;
  const duration = Number(media.duration);
  const upperBound = Number.isFinite(duration) && duration >= 0 ? Math.max(0, duration - 1) : Infinity;
  const target = Math.min(upperBound, Math.max(0, targetSeconds));
  try {
    // 与 seekBySeconds 一致：优先走 unified-media-player 的 remoteControl，
    // 保留 HLS/Safari 的 seek 恢复链，绝不裸写 video.currentTime。
    if (mediaPlayerEl.remoteControl?.seek) mediaPlayerEl.remoteControl.seek(target);
    else mediaPlayerEl.currentTime = target;
    return true;
  } catch {
    return false;
  }
}

export function setSourceStatus(text: string, tone: StatusTone = ""): void {
  sourceStatus.value = { text, tone };
}

function updateEpisodeStatus(index: number, status: EpisodeStatus): void {
  episodeStatusMap.value = {
    ...episodeStatusMap.value,
    [index]: status,
  };
}

function isDirectVideoUrl(rawUrl?: string): boolean {
  if (!rawUrl) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return /\.(mp4|webm|ogg|ogv|mov)(?:$|\?)/i.test(parsed.pathname + parsed.search);
  } catch {
    return false;
  }
}

export function supportsDirectVideo(episode?: { url?: string; mediaUrl?: string }): boolean {
  return Boolean(getHlsMediaUrl(episode) || isDirectVideoUrl(episode?.url));
}

export function getCurrentWatchlistCandidate(): {
  detailUrl: string;
  dramaName: string;
  remark: string;
} {
  return {
    detailUrl: sourceDetail.value?.detailUrl || "",
    dramaName: dramaName.value || sourceDetail.value?.dramaName || "",
    remark: episodeCountText.value || (episodes.value.length ? `共 ${episodes.value.length} 集` : ""),
  };
}

function persistCurrentPlaylist(): void {
  savePlaylist({
    dramaName: dramaName.value,
    sourceId: currentSourceId.value,
    episodePanelTitle: episodePanelTitle.value,
    episodeCountText: episodeCountText.value,
    episodes: episodes.value,
  });
}

function hydratePlaylist(
  data: Record<string, unknown>,
  options: { resetEpisode?: boolean; persist?: boolean } = {},
): void {
  const playlist = normalizePlaylist(data);
  dramaName.value = playlist.dramaName;
  episodePanelTitle.value = playlist.episodePanelTitle;
  episodeCountText.value = playlist.episodeCountText;
  episodes.value = playlist.episodes;
  episodeStatusMap.value = {};
  endedAdvancedSrc = null;

  if (data.sourceId) {
    currentSourceId.value = String(data.sourceId);
  }

  if (options.resetEpisode) {
    currentIndex.value = 0;
    saveCurrentEpisode(0);
  }

  if (currentIndex.value >= playlist.episodes.length) {
    currentIndex.value = 0;
    saveCurrentEpisode(0);
  }

  if (options.persist !== false) {
    persistCurrentPlaylist();
  }
}

export function resolveResumePrompt(choice: number | null): void {
  resolveResumeChoice?.(choice);
}

function chooseResumePosition(recentPlay: RecentPlayItem): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (time: number | null) => {
      if (settled) {
        return;
      }
      settled = true;
      resumePrompt.value = null;
      resolveResumeChoice = null;
      cancelResumeSelection = null;
      resolve(time);
    };
    resolveResumeChoice = finish;
    cancelResumeSelection = () => finish(null);
    resumePrompt.value = { progressSeconds: recentPlay.progressSeconds };
  });
}

export async function recordRecentPlay(
  index: number,
  progressSeconds = 0,
  durationSeconds = 0,
  snapshot: PlaybackSession | null = null,
  options: { keepalive?: boolean } = {},
): Promise<void> {
  const episode = snapshot?.episode || episodes.value[index];
  const detailUrl = String(snapshot?.detailUrl || sourceDetail.value?.detailUrl || "");
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  const clearGeneration = getRecentClearGeneration();

  if (!episode || !detailUrl || !sessionToken) {
    return;
  }

  if (
    snapshot
    && (snapshot.token !== sessionToken
      || snapshot.authSerial !== sessionSerial
      || snapshot.clearGeneration !== clearGeneration
      || snapshot.suppressed
      || isPlaybackSuppressedForUrl(detailUrl))
  ) {
    return;
  }

  const payload = {
    detailUrl,
    dramaName: snapshot?.dramaName || dramaName.value,
    sourceId: snapshot?.sourceId ?? currentSourceId.value,
    episodeIndex: index,
    episodeNumber: episode.number,
    episodeTitle: episode.title,
    progressSeconds,
    durationSeconds,
  };

  try {
    await enqueueRecentMutation(async () => {
      if (
        token.value !== sessionToken
        || authSessionSerial.value !== sessionSerial
        || isRecentWriteBlocked(detailUrl, clearGeneration)
        || isPlaybackSuppressedForUrl(detailUrl)
      ) {
        return;
      }

      const data = await apiRequest<{ item?: unknown }>("/api/recent-plays", {
        method: "PUT",
        body: payload,
        keepalive: Boolean(options.keepalive),
      });

      if (
        token.value !== sessionToken
        || authSessionSerial.value !== sessionSerial
        || isRecentWriteBlocked(detailUrl, clearGeneration)
        || !data.item
      ) {
        return;
      }

      commitSyncedRecentPlay(data.item, clearGeneration, detailUrl);
    });
  } catch (error) {
    if (
      token.value === sessionToken
      && authSessionSerial.value === sessionSerial
      && currentIndex.value === index
    ) {
      const err = error as Error;
      setSourceStatus(`播放正常，最近记录同步失败：${err.message}`, "warn");
    }
  }
}

export function savePlaybackProgress({ force = false, keepalive = false } = {}): Promise<void> | undefined {
  const session = playbackSession;
  if (
    !session?.ready
    || session.serial !== resolveSerial
    || session.suppressed
    || isPlaybackSuppressedForUrl(session.detailUrl)
    || session.token !== token.value
    || session.authSerial !== authSessionSerial.value
    || !mediaPlayerEl
  ) {
    return undefined;
  }

  const progress = readPlaybackProgress(mediaPlayerEl);
  if (!progress || mediaPlayerEl.dataset.playbackUrl !== session.mediaUrl) {
    return undefined;
  }

  const now = Date.now();
  if ((!force && now - session.lastSavedAt < 10000) || progress.currentTime === session.lastSavedTime) {
    return undefined;
  }

  session.lastSavedAt = now;
  session.lastSavedTime = progress.currentTime;
  return recordRecentPlay(session.index, progress.currentTime, progress.duration, session, { keepalive });
}

export function cancelPlaybackTasks({ save = true } = {}): Promise<void> | undefined {
  const saved = save ? savePlaybackProgress({ force: true }) : undefined;
  playbackSession?.quality?.dispose();
  playbackSession = null;
  playbackReady.value = false;
  playbackMonitor.stop();
  autoplayCountdown.value = null;
  cancelResumeSelection?.();
  cancelResumeSelection = null;
  resolveResumeChoice = null;
  resumePrompt.value = null;
  return saved;
}

export async function playEpisode(
  index: number,
  shouldAutoplay: boolean,
  options: { resume?: boolean; fromUserSelect?: boolean } = {},
): Promise<void> {
  const episode = episodes.value[index];
  if (!episode || !token.value) {
    return;
  }

  const previousSave = cancelPlaybackTasks();
  activePlaybackFallbackKey = "";
  endedAdvancedSrc = null;
  resolveSerial += 1;
  const requestSerial = resolveSerial;
  activePlaybackController?.abort();
  const playbackController = new AbortController();
  activePlaybackController = playbackController;

  const detailUrl = sourceDetail.value?.detailUrl || "";
  if (options.fromUserSelect !== false && detailUrl) {
    clearPlaybackSuppression(detailUrl);
  }

  const session: PlaybackSession = {
    serial: requestSerial,
    index,
    episode,
    detailUrl,
    dramaName: dramaName.value,
    sourceId: currentSourceId.value,
    token: token.value,
    authSerial: authSessionSerial.value,
    clearGeneration: getRecentClearGeneration(),
    ready: false,
    lastSavedAt: 0,
    lastSavedTime: null,
    autoTicketIssued: false,
  };
  session.quality = createSourceQualitySession({
    apiRequest,
    detailUrl: session.detailUrl,
    sourceId: session.sourceId,
  });
  playbackSession = session;

  currentIndex.value = index;
  saveCurrentEpisode(index);
  clearUnifiedMediaSource(mediaPlayerEl);
  surfaceMode.value = "video";
  iframeSrc.value = "about:blank";
  playbackPhase.value = "resolving";
  nowTitle.value = `${episode.title} · 正在解析`;
  playerStatus.value = "正在解析播放地址…";
  playerStatusState.value = "resolving";
  updateEpisodeStatus(index, "resolving");
  setSourceStatus("正在准备播放…");
  showRecoveryActions.value = false;
  playbackMonitor.start({ session, phase: "播放准备" });

  try {
    await previousSave;
    if (requestSerial !== resolveSerial) {
      return;
    }
    if (!episode.url) {
      throw new Error("本集缺少播放地址，请重新导入片源");
    }

    let recent: RecentPlayItem | undefined;
    if (options.resume !== false && supportsDirectVideo(episode) && session.detailUrl) {
      recent = recentPlays.value.find((item) => item.detailUrl === session.detailUrl);
      try {
        const data = await apiRequest<{ items?: unknown }>("/api/recent-plays", {
          signal: playbackController.signal,
        });
        recent = normalizeRecentPlays(data.items).find((item) => item.detailUrl === session.detailUrl);
      } catch (error) {
        const err = error as Error;
        if (err.name === "AbortError") {
          throw err;
        }
      }
    }

    if (requestSerial !== resolveSerial) {
      return;
    }
    playbackMonitor.stop();

    let startTime = 0;
    let effectiveAutoplay = shouldAutoplay;
    if (recent && shouldShowResumePrompt(recent, index, session.sourceId)) {
      cancelResumeSelection?.();
      const chosenTime = await chooseResumePosition(recent);
      if (chosenTime === null || requestSerial !== resolveSerial || playbackSession !== session) {
        return;
      }
      startTime = chosenTime;
      effectiveAutoplay = true;
    }

    if (requestSerial !== resolveSerial || playbackSession !== session) {
      return;
    }

    nowTitle.value = episode.title;
    playerStatus.value = "已就绪";
    playerStatusState.value = "ready";
    playbackPhase.value = "ready";
    updateEpisodeStatus(index, "ready");
    setSourceStatus("");

    const hlsMediaUrl = getHlsMediaUrl(episode);
    const directVideoUrl = hlsMediaUrl || (isDirectVideoUrl(episode.url) ? episode.url : "");

    if (directVideoUrl) {
      surfaceMode.value = "video";
      playbackMonitor.start({ session, phase: "视频加载" });
      const intent = beginPlaybackIntent();
      void loadUnifiedMediaPlayer().then(
        (playerModule) => {
          if (
            !isCurrentPlaybackIntent(intent)
            || requestSerial !== resolveSerial
            || playbackSession !== session
            || !mediaPlayerEl
          ) {
            return;
          }

          playerModule.setUnifiedMediaSource(mediaPlayerEl, directVideoUrl, {
            autoplay: effectiveAutoplay,
            startTime,
            onReady() {
              if (playbackSession !== session || requestSerial !== resolveSerial) {
                return;
              }
              restorePlaybackRate();
              session.ready = true;
              playbackReady.value = true;
              session.mediaUrl = mediaPlayerEl?.dataset.playbackUrl || "";
              playbackMonitor.stop();
              showRecoveryActions.value = false;
              playbackPhase.value = effectiveAutoplay ? "playing" : "ready";
              const progress = readPlaybackProgress(mediaPlayerEl);
              void recordRecentPlay(index, startTime, progress?.duration || 0, session);
              session.lastSavedAt = Date.now();
              session.lastSavedTime = startTime;
            },
            onError(error) {
              if (mediaPlayerEl?.dataset.playbackUrl !== directVideoUrl) {
                return;
              }
              const message = error.message || "播放失败";
              nowTitle.value = `${episode.title} · ${message}`;
              playerStatus.value = message;
              playerStatusState.value = "error";
              playbackPhase.value = "error";
              updateEpisodeStatus(index, "error");
              clearUnifiedMediaSource(mediaPlayerEl);
              handlePlaybackError({
                episodeUrl: episode.url,
                index,
                mediaUrl: directVideoUrl,
                sourceId: String(currentSourceId.value || ""),
                error,
              });
            },
          });
        },
        (error) => {
          if (!isCurrentPlaybackIntent(intent) || requestSerial !== resolveSerial) {
            return;
          }
          playbackMonitor.stop();
          nowTitle.value = `${episode.title} · 播放器加载失败`;
          playerStatus.value = "播放器加载失败，请检查网络后重试";
          playerStatusState.value = "error";
          playbackPhase.value = "error";
          updateEpisodeStatus(index, "error");
          handlePlaybackError({
            episodeUrl: episode.url,
            index,
            mediaUrl: directVideoUrl,
            sourceId: String(currentSourceId.value || ""),
            error: error as Error & { code?: string },
          });
        },
      );
    } else {
      playbackMonitor.stop();
      surfaceMode.value = "iframe";
      iframeSrc.value = episode.url;
      playbackPhase.value = "playing";
      void recordRecentPlay(index, 0, 0, session);
    }
  } catch (error) {
    const err = error as Error;
    if (requestSerial !== resolveSerial || err.name === "AbortError") {
      return;
    }
    playbackMonitor.stop();
    session.quality?.failure();
    const message = err.message || "播放准备失败";
    playbackPhase.value = "error";
    nowTitle.value = `${episode.title} · ${message}`;
    playerStatus.value = message;
    playerStatusState.value = "error";
    updateEpisodeStatus(index, "error");
    setSourceStatus(message, "warn");
    showRecoveryActions.value = true;
  } finally {
    if (activePlaybackController === playbackController) {
      activePlaybackController = null;
    }
  }
}

export function playEpisodeByOffset(offset: number): void {
  const index = currentIndex.value;
  const total = episodes.value.length;
  const target = index + offset;
  if (switchingSourceId.value || episodesLoading.value
    || !Number.isInteger(index) || index < 0 || index >= total
    || !Number.isInteger(target) || target < 0 || target >= total) {
    return;
  }
  episodeSheetOpen.value = false;
  void playEpisode(target, true, { resume: false });
}

export function playPreviousEpisode(): void {
  playEpisodeByOffset(-1);
}

export function playNextEpisode(): void {
  playEpisodeByOffset(1);
}

export function retryCurrentEpisode(): void {
  void playEpisode(currentIndex.value, true);
}

export function switchToAlternateSource(): void {
  const alternate = sourceDetail.value?.sources.find(
    (item) => String(item.sourceId) !== String(currentSourceId.value),
  );
  if (alternate) {
    void switchSource(alternate.sourceId);
  } else {
    setSourceStatus("暂无其他播放源，请重试本集或返回搜索", "warn");
  }
}

export function handleMediaTimeUpdate(): void {
  const session = playbackSession;
  if (!mediaPlayerEl) {
    return;
  }
  const progress = readPlaybackProgress(mediaPlayerEl);
  if (
    !session?.ready
    || !progress
    || session.serial !== resolveSerial
    || mediaPlayerEl.dataset.playbackUrl !== session.mediaUrl
  ) {
    return;
  }
  const media = (mediaPlayerEl.provider?.video ?? mediaPlayerEl) as HTMLMediaElement | MediaPlayerElement;
  session.quality?.observe({
    ...progress,
    paused: media.paused,
    seeking: "seeking" in media ? Boolean(media.seeking) : false,
    playbackRate: "playbackRate" in media ? Number(media.playbackRate || 1) : 1,
  });
  // 进度到 85% 且时长足够时静默存入本集票根；同剧同集同日由 store 内去重。
  if (
    !session.autoTicketIssued
    && progress.duration >= 60
    && progress.currentTime >= progress.duration * 0.85
  ) {
    session.autoTicketIssued = true;
    const duty = typeof companionDuty !== "undefined" ? companionDuty.value : "dual";
    const moodCounts = typeof getCurrentEpisodeMoods === "function" ? getCurrentEpisodeMoods() : {};
    issueTicket({
      dramaName: session.dramaName,
      episodeTitle: session.episode.title,
      companion: duty,
      moodCounts,
      silent: true,
    });
  }
  void savePlaybackProgress();
}

export function handleMediaPause(): void {
  if (playbackPhase.value === "playing") playbackPhase.value = "ready";
  playbackSession?.quality?.resetObservation();
  void savePlaybackProgress({ force: true });
}

export function handleMediaSeekingOrWaiting(): void {
  playbackSession?.quality?.resetObservation();
}

export function handleMediaPlay(): void {
  autoplayCountdown.value = null;
  if (playbackSession?.ready) {
    playbackPhase.value = "playing";
  }
}

export function confirmAutoplayNext(): void {
  const active = autoplayCountdown.value;
  autoplayCountdown.value = null;
  if (
    !active
    || !playbackSession?.ready
    || playbackSession.serial !== active.sessionSerial
    || playbackSession.serial !== resolveSerial
    || !token.value
    || route.value !== "play"
  ) {
    return;
  }
  void playEpisode(active.nextIndex, true, { resume: false });
}

export function cancelAutoplayCountdown(): void {
  autoplayCountdown.value = null;
  if (playbackSession?.ready) {
    playbackPhase.value = "ready";
  }
}

function celebrateSeriesEnd(): void {
  setSourceStatus("已经是最后一集了", "warn");
  showToast("全剧终啦，这一路的票根都帮你收好了", "ok", {
    durationMs: 6000,
    actionLabel: "查看票根",
    onAction: () => openLibrarySheet("journal"),
  });
  if (!quietMode.value) {
    emitFanBurst({
      palette: ["#ff4f9a", "#9567c7", "#ffd166", "#49a86b"],
      shape: "confetti",
      count: 34,
    });
  }
}

export function handlePlaybackEnded(): void {
  if (playbackPhase.value === "playing") playbackPhase.value = "ready";
  if (!mediaPlayerEl) {
    return;
  }
  const media = (mediaPlayerEl.provider?.video ?? mediaPlayerEl) as HTMLMediaElement | MediaPlayerElement;
  const duration = Number(media.duration);
  const currentTime = Number(media.currentTime);

  if (!Number.isFinite(duration) || duration <= 0) {
    return;
  }
  if (!Number.isFinite(currentTime) || currentTime < duration - 1.5) {
    return;
  }

  const endedSrc =
    ("currentSrc" in media ? media.currentSrc : "")
    || (typeof media.src === "string" ? media.src : "")
    || mediaPlayerEl.dataset.playbackUrl
    || "";
  if (!endedSrc || endedSrc === endedAdvancedSrc) {
    return;
  }
  if (!playbackSession?.ready || playbackSession.serial !== resolveSerial) {
    return;
  }

  void savePlaybackProgress({ force: true });
  const nextIndex = currentIndex.value + 1;
  if (nextIndex >= episodes.value.length) {
    endedAdvancedSrc = endedSrc;
    celebrateSeriesEnd();
    return;
  }

  const nextEpisode = getNextEpisode(currentIndex.value, episodes.value);
  if (!nextEpisode) {
    endedAdvancedSrc = endedSrc;
    celebrateSeriesEnd();
    return;
  }

  endedAdvancedSrc = endedSrc;
  playbackPhase.value = "countdown";
  autoplayCountdown.value = {
    nextIndex,
    nextTitle: nextEpisode.title,
    duration: 5,
    sessionSerial: playbackSession.serial,
  };
}

export function handlePlaybackError(payload: {
  episodeUrl?: string;
  index: number;
  mediaUrl?: string;
  sourceId?: string;
  error?: Error & { code?: string };
}): void {
  const { episodeUrl, index, mediaUrl, sourceId, error } = payload;
  const episode = episodes.value[index];
  if (
    !episode
    || index !== currentIndex.value
    || String(sourceId) !== String(currentSourceId.value)
    || episode.url !== episodeUrl
  ) {
    return;
  }

  if (playbackPhase.value === "playing") playbackPhase.value = "idle";
  playbackReady.value = false;
  playbackSession?.quality?.failure();
  if (playbackSession) {
    playbackSession.ready = false;
  }
  playbackMonitor.stop();
  autoplayCountdown.value = null;
  showRecoveryActions.value = true;

  const fallback = findDyttCloudFallback({
    detailUrl: sourceDetail.value?.detailUrl,
    currentSourceId: currentSourceId.value,
    sources: sourceDetail.value?.sources,
  });

  if (!fallback) {
    const message =
      error?.code === "HLS_SEEK_STALL"
        ? "跳转后长时间未恢复，播放地址可能已失效，请切换播放源或重新选择本集"
        : error?.message || "播放失败，请切换播放源或重新选择本集";
    setSourceStatus(message, "warn");
    return;
  }

  const fallbackKey = [sourceDetail.value?.detailUrl || "", sourceId || "", episode.number, mediaUrl || ""].join(
    "|",
  );
  if (activePlaybackFallbackKey === fallbackKey) {
    return;
  }
  activePlaybackFallbackKey = fallbackKey;

  setSourceStatus("直连播放失败，正在切换电影天堂云…", "warn");
  void switchSource(fallback.sourceId, {
    automatic: true,
    keepEpisode: {
      index,
      number: episode.number,
      title: episode.title,
    },
  });
}

function throwIfImportCancelled(options: { signal?: AbortSignal; isCurrent?: () => boolean }): void {
  if (options.signal?.aborted || options.isCurrent?.() === false) {
    const error = new Error("播放源切换已取消");
    error.name = "AbortError";
    throw error;
  }
}

export function openPlayer(options: { updateHash?: boolean; autoplay?: boolean } = {}): void {
  closeLibrarySheet();
  closeVodSourceSheet();
  setRoute("play", { updateHash: options.updateHash !== false });
  void playEpisode(currentIndex.value, Boolean(options.autoplay));
}

export function openSearchPage(options: { updateHash?: boolean; stop?: boolean } = {}): void {
  if (options.stop !== false) {
    void cancelPlaybackTasks();
    selectionController?.abort();
    activeSourceSwitchController?.abort();
    sourceSwitchSerial += 1;
    resolveSerial += 1;
    activePlaybackController?.abort();
    activePlaybackController = null;
    clearUnifiedMediaSource(mediaPlayerEl);
    iframeSrc.value = "about:blank";
    playbackPhase.value = "idle";
  }
  closeLibrarySheet();
  closeVodSourceSheet();
  episodeSheetOpen.value = false;
  setRoute("search", { updateHash: options.updateHash !== false });
}

export function routeToCurrentHash(options: { updateHash?: boolean } = {}): void {
  if (isPlayHash() && episodes.value.length > 0) {
    if (playbackSession && route.value === "play") {
      return;
    }
    openPlayer({ updateHash: options.updateHash, autoplay: false });
    return;
  }
  openSearchPage({ updateHash: isPlayHash() || options.updateHash === true, stop: true });
}

export function restoreSavedPlayback(): void {
  const detail = restoreSourceDetail(dramaName.value);
  if (detail) {
    sourceDetail.value = detail;
  }
  const savedPlaylist = restorePlaylist();
  if (savedPlaylist && savedPlaylist.episodes.length > 0) {
    hydratePlaylist(savedPlaylist as unknown as Record<string, unknown>, { persist: false });
  }
}

export function resetPlayer(): void {
  void cancelPlaybackTasks({ save: false });
  activeSourceSwitchController?.abort();
  activeSourceSwitchController = null;
  sourceSwitchSerial += 1;
  selectionController?.abort();
  selectionController = null;
  activePlaybackController?.abort();
  activePlaybackController = null;
  resolveSerial += 1;
  clearUnifiedMediaSource(mediaPlayerEl);
  dramaName.value = "";
  episodePanelTitle.value = "选集";
  episodeCountText.value = "";
  episodes.value = [];
  currentIndex.value = 0;
  currentSourceId.value = "";
  sourceDetail.value = null;
  playbackPhase.value = "idle";
  surfaceMode.value = "video";
  iframeSrc.value = "about:blank";
  nowTitle.value = "";
  playerStatus.value = "";
  playerStatusState.value = "";
  sourceStatus.value = { text: "", tone: "" };
  showRecoveryActions.value = false;
  episodesLoading.value = false;
  switchingSourceId.value = "";
  episodeStatusMap.value = {};
  episodeSheetOpen.value = false;
}

export interface ImportSourceOptions {
  resetEpisode?: boolean;
  autoplay?: boolean;
  dramaName?: string;
  keepEpisode?: { index: number; number?: number; title?: string };
  requireEpisodeMatch?: boolean;
  sourceDetail?: SourceDetail | null;
  fromPlayer?: boolean;
  fromRecent?: boolean;
  fromWatchlist?: boolean;
  signal?: AbortSignal;
  isCurrent?: () => boolean;
}

export async function importSource(
  detailUrl: string,
  sourceId: string,
  options: ImportSourceOptions = {},
): Promise<void> {
  throwIfImportCancelled(options);
  playbackPhase.value = "importing";
  const savedDetail = sourceDetail.value?.detailUrl === detailUrl ? sourceDetail.value : null;
  const normalizedDetail = normalizeSourceDetail(
    (options.sourceDetail || savedDetail) as Record<string, unknown> | null,
    dramaName.value,
  );
  const requestedDramaName = options.dramaName || normalizedDetail?.dramaName || "";
  if (normalizedDetail) {
    sourceDetail.value = normalizedDetail;
    saveSourceDetail(normalizedDetail);
  }

  if (options.fromPlayer) {
    setSourceStatus("正在载入播放源目录…");
  } else if (options.fromRecent) {
    recentMessage.value = { text: "正在载入选集…", tone: "" };
  } else if (options.fromWatchlist) {
    watchlistMessage.value = { text: "正在载入选集…", tone: "" };
  } else {
    setSearchStatus("正在读取详情与播放源目录…");
  }

  try {
    const data = await apiRequest<Record<string, unknown>>(
      buildImportPath(detailUrl, sourceId, requestedDramaName),
      { signal: options.signal },
    );
    throwIfImportCancelled(options);

    const nextEpisodes = Array.isArray(data.episodes) ? (data.episodes as Episode[]) : [];
    let keptEpisodeIndex = -1;
    if (options.keepEpisode) {
      keptEpisodeIndex = findMatchingEpisodeIndex(nextEpisodes, options.keepEpisode);
      if (keptEpisodeIndex < 0 && options.requireEpisodeMatch) {
        throw new Error(
          `电影天堂云没有第 ${options.keepEpisode.number || options.keepEpisode.index + 1} 集`,
        );
      }
    }

    void cancelPlaybackTasks();
    const importedDetail = normalizeSourceDetail(data, String(data.dramaName || ""));
    if (importedDetail) {
      sourceDetail.value = importedDetail;
      saveSourceDetail(importedDetail);
    }

    currentSourceId.value = String(data.sourceId || sourceId);

    if (Number.isInteger(keptEpisodeIndex) && keptEpisodeIndex >= 0) {
      currentIndex.value = keptEpisodeIndex;
      saveCurrentEpisode(keptEpisodeIndex);
    } else if (options.keepEpisode) {
      const clampedIndex = Math.min(options.keepEpisode.index, Math.max(nextEpisodes.length - 1, 0));
      currentIndex.value = clampedIndex;
      saveCurrentEpisode(clampedIndex);
    }

    hydratePlaylist(data, { resetEpisode: Boolean(options.resetEpisode) });
    openPlayer({ autoplay: options.autoplay !== false });

    if (options.fromPlayer) {
      setSourceStatus("已切换，正在解析当前集…", "ok");
    } else if (options.fromRecent) {
      recentMessage.value = { text: "已接上，正在播放", tone: "ok" };
    } else if (options.fromWatchlist) {
      watchlistMessage.value = { text: "已打开，正在播放", tone: "ok" };
    } else {
      setSearchStatus(
        `已载入 ${String(data.dramaName || "")} ${String(data.episodeCountText || "")}，正在解析当前集…`,
        "ok",
      );
    }
  } catch (error) {
    const err = error as Error;
    if (err.name === "AbortError") {
      throw err;
    }
    if (options.fromPlayer) {
      setSourceStatus(err.message || "切换失败", "warn");
    } else if (options.fromRecent) {
      recentMessage.value = { text: err.message || "续播失败", tone: "warn" };
    } else if (options.fromWatchlist) {
      watchlistMessage.value = { text: err.message || "打开待看失败", tone: "warn" };
    } else {
      setSearchStatus(err.message || "导入失败", "warn");
    }
    throw err;
  }
}

export async function switchSource(
  sourceId: string,
  options: {
    automatic?: boolean;
    keepEpisode?: { index: number; number?: number; title?: string };
  } = {},
): Promise<void> {
  if (!sourceDetail.value?.detailUrl) {
    setSourceStatus("缺少播放源信息，请返回搜索重新选择", "warn");
    return;
  }
  if (String(sourceId) === String(currentSourceId.value)) {
    return;
  }

  void cancelPlaybackTasks();
  const activeIdx = currentIndex.value;
  const keepEpisode = options.keepEpisode || {
    index: activeIdx,
    number: episodes.value[activeIdx]?.number,
    title: episodes.value[activeIdx]?.title,
  };
  sourceSwitchSerial += 1;
  const requestSerial = sourceSwitchSerial;
  activeSourceSwitchController?.abort();
  const controller = new AbortController();
  activeSourceSwitchController = controller;
  resolveSerial += 1;
  activePlaybackController?.abort();
  activePlaybackController = null;

  switchingSourceId.value = String(sourceId);
  episodesLoading.value = true;
  episodesLoadingMessage.value = options.automatic
    ? "直连播放失败，正在加载云播放源…"
    : "正在加载新播放源选集…";
  setSourceStatus(
    options.automatic ? "正在切换电影天堂云，会保留当前集数…" : "正在切换播放源，会保留当前集数…",
  );

  try {
    await importSource(sourceDetail.value.detailUrl, sourceId, {
      resetEpisode: false,
      autoplay: true,
      dramaName: dramaName.value,
      keepEpisode,
      requireEpisodeMatch: Boolean(options.automatic),
      sourceDetail: sourceDetail.value,
      fromPlayer: true,
      signal: controller.signal,
      isCurrent: () => requestSerial === sourceSwitchSerial,
    });
  } catch (error) {
    const err = error as Error;
    if (err.name === "AbortError" || requestSerial !== sourceSwitchSerial) {
      return;
    }
    setSourceStatus(err.message || "切换失败", "warn");
  } finally {
    if (activeSourceSwitchController === controller) {
      activeSourceSwitchController = null;
      switchingSourceId.value = "";
      episodesLoading.value = false;
    }
  }
}

export async function selectSearchResult(item: Pick<SearchResultItem, "detailUrl" | "title">): Promise<void> {
  let controller: AbortController | null = null;
  selectedResultDetailUrl.value = item.detailUrl;
  setSearchStatus(`正在解析 ${item.title || "选中结果"} 播放源…`);
  clearPlaybackSuppression(item.detailUrl);

  try {
    selectionController?.abort();
    controller = new AbortController();
    selectionController = controller;
    await importSource(item.detailUrl, "", {
      resetEpisode: true,
      autoplay: true,
      dramaName: item.title,
      signal: controller.signal,
    });
  } catch (error) {
    const err = error as Error;
    if (err.name === "AbortError") {
      return;
    }
    setSearchStatus(err.message || "详情解析失败", "warn");
    if (searchMessage.value.text === err.message) {
      // keep message visible
    }
  } finally {
    if (selectionController === controller) {
      selectionController = null;
      if (route.value !== "play") {
        selectedResultDetailUrl.value = "";
      }
    }
  }
}

export async function selectRecentPlay(item: RecentPlayItem): Promise<void> {
  let controller: AbortController | null = null;
  recentBusyId.value = item.id;
  recentMessage.value = { text: `正在接上 ${item.dramaName}…`, tone: "" };
  clearPlaybackSuppression(item.detailUrl);
  closeLibrarySheet();

  try {
    selectionController?.abort();
    controller = new AbortController();
    selectionController = controller;
    await importSource(item.detailUrl, item.sourceId, {
      autoplay: true,
      dramaName: item.dramaName,
      fromRecent: true,
      keepEpisode: {
        index: item.episodeIndex,
        number: item.episodeNumber,
        title: item.episodeTitle,
      },
      resetEpisode: false,
      signal: controller.signal,
    });
  } catch (error) {
    const err = error as Error;
    if (err.name !== "AbortError") {
      recentMessage.value = { text: err.message || "续播失败", tone: "warn" };
    }
  } finally {
    if (selectionController === controller) {
      selectionController = null;
      recentBusyId.value = "";
    }
  }
}

export async function selectWatchlistItem(item: WatchlistItem): Promise<void> {
  let controller: AbortController | null = null;
  watchlistBusyId.value = item.id;
  watchlistMessage.value = { text: `正在打开 ${item.dramaName}…`, tone: "" };
  clearPlaybackSuppression(item.detailUrl);
  closeLibrarySheet();

  try {
    selectionController?.abort();
    controller = new AbortController();
    selectionController = controller;
    await importSource(item.detailUrl, "", {
      resetEpisode: true,
      autoplay: true,
      dramaName: item.dramaName,
      fromWatchlist: true,
      signal: controller.signal,
    });
  } catch (error) {
    const err = error as Error;
    if (err.name !== "AbortError") {
      watchlistMessage.value = { text: err.message || "打开待看失败", tone: "warn" };
    }
  } finally {
    if (selectionController === controller) {
      selectionController = null;
      watchlistBusyId.value = "";
    }
  }
}
