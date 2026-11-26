declare module "@legacy/core/constants.js" {
  export const ROUTES: { search: string; play: string };
  export const STORAGE_KEYS: {
    token: string;
    currentEpisode: string;
    playlist: string;
    sourceDetail: string;
    volume: string;
    muted: string;
  };
  export const PAGE_COPY: {
    loginTitle: string;
    searchTitle: string;
    loginHint: string;
    searchHint: string;
    playerHint: string;
  };
}

declare module "@legacy/core/normalizers.js" {
  import type { PlaylistData, SourceDetail } from "../types";
  export function normalizePlaylist(data?: Record<string, unknown>): PlaylistData;
  export function normalizeSourceDetail(detail?: Record<string, unknown> | null, fallbackDramaName?: string): SourceDetail | null;
}

declare module "@legacy/core/playback-fallback.js" {
  import type { Episode, SourceOption } from "../types";
  export function findDyttCloudFallback(options?: {
    detailUrl?: string;
    currentSourceId?: string;
    sources?: SourceOption[];
  }): SourceOption | null;
  export function findMatchingEpisodeIndex(
    episodes: Episode[],
    target?: { index?: number; number?: number; title?: string },
  ): number;
}

declare module "@legacy/core/playback-progress.js" {
  export function readPlaybackProgress(
    player: unknown,
    detail?: { currentTime?: number },
  ): { currentTime: number; duration: number } | null;
}

declare module "@legacy/core/recent-plays.js" {
  import type { RecentPlayItem } from "../types";
  export function normalizeRecentPlay(item?: unknown): RecentPlayItem | null;
  export function normalizeRecentPlays(items?: unknown): RecentPlayItem[];
  export function mergeRecentPlay(items: RecentPlayItem[], item: unknown, maxItems?: number): RecentPlayItem[];
}

declare module "@legacy/core/watchlist.js" {
  import type { WatchlistItem } from "../types";
  export function canonicalWatchlistUrl(value?: string): string;
  export function normalizeWatchlistItem(item?: unknown): WatchlistItem | null;
  export function normalizeWatchlistItems(items?: unknown): WatchlistItem[];
  export function mergeWatchlistItem(items: WatchlistItem[], item: unknown): WatchlistItem[];
  export function findWatchlistItem(items: WatchlistItem[], detailUrl?: string): WatchlistItem | null;
}

declare module "@legacy/core/serial-task-queue.js" {
  export function createSerialTaskQueue(): <T>(task: () => Promise<T>) => Promise<T>;
}

declare module "@legacy/core/sse-stream.js" {
  export function consumeSse(
    response: Response,
    handlers: Record<string, (data: Record<string, any>) => void>,
  ): Promise<void>;
}

declare module "@legacy/core/timeout-monitor.js" {
  export function createTimeoutMonitor<T>(
    timeoutMs: number,
    onTimeout: (context: T) => void,
  ): { start(context: T): void; stop(): void };
}

declare module "@legacy/services/api-client.js" {
  export interface ApiRequestOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
    signal?: AbortSignal;
    timeoutMs?: number;
    rawResponse?: boolean;
    keepalive?: boolean;
  }
  export function createApiClient(
    getToken: () => string,
  ): <T = any>(path: string, options?: ApiRequestOptions) => Promise<T>;
  export function buildImportPath(detailUrl: string, sourceId?: string, dramaName?: string): string;
}

declare module "@legacy/services/hls-url.js" {
  export function isHlsUrl(rawUrl?: string): boolean;
  export function getHlsMediaUrl(episode?: { url?: string; mediaUrl?: string }): string;
}

declare module "@legacy/services/storage.js" {
  import type { PlaylistData, SourceDetail } from "../types";
  export function saveToken(token: string): void;
  export function clearToken(): void;
  export function saveCurrentEpisode(index: number): void;
  export function clearCurrentEpisode(): void;
  export function savePlaylist(playlist: Record<string, unknown>): void;
  export function restorePlaylist(): PlaylistData | null;
  export function saveSourceDetail(detail: SourceDetail | null): void;
  export function restoreSourceDetail(fallbackDramaName?: string): SourceDetail | null;
  export function clearPlaybackCache(): void;
}

declare module "@legacy/services/source-quality.js" {
  export function createSourceQualitySession(options?: {
    apiRequest?: (path: string, options?: any) => Promise<unknown>;
    detailUrl?: string;
    sourceId?: string;
  }): {
    observe(progress: Record<string, unknown>): number;
    failure(): boolean;
    resetObservation(): void;
    dispose(): void;
    sessionId: string;
  };
}

declare module "@legacy/services/player-episode-controls.js" {
  export function mountPlayerEpisodeControls(
    player: HTMLElement | null,
    handlers?: { onPrev?: () => void; onNext?: () => void },
  ): { sync(next?: { hasPrev?: boolean; hasNext?: boolean }): void; dispose(): void };
}

declare module "@legacy/services/unified-media-player.js" {
  export function setUnifiedMediaSource(
    player: HTMLElement | null,
    url: string,
    options?: {
      autoplay?: boolean;
      startTime?: number;
      onReady?: () => void;
      onError?: (error: Error & { code?: string }) => void;
    },
  ): void;
  export function clearUnifiedMediaSource(player: HTMLElement | null): void;
  export function destroyUnifiedMediaPlayer(player: HTMLElement | null): void;
}

declare module "@legacy/features/touch-gestures.js" {
  export function mountTouchGestures(
    player: HTMLElement,
    options?: {
      onSeek?: (nextTime: number, detail: { delta: number; trigger: Event }) => void;
      threshold?: number;
      isEnabled?: () => boolean;
    },
  ): { destroy(): void };
}

declare module "@legacy/features/context-menu.js" {
  export function safeActionUrl(value?: string, base?: string): string;
  export function copyAddress(value: string, doc?: Document): Promise<void>;
  export function shareEpisodeAddress(payload: { url: string; title: string }, doc?: Document): Promise<string>;
  export function createDeviceWatchedStore(win?: Window): {
    has(key: string): boolean;
    set(key: string, value: boolean): void;
  };
}

declare module "@legacy/features/virtual-episode-list.js" {
  export function mountVirtualEpisodeList(
    list: HTMLElement,
    options?: {
      count: number;
      createItem: (index: number) => HTMLElement;
      updateItem?: (button: HTMLElement, index: number) => void;
      onActivate?: (index: number) => void;
      activeIndex?: number;
      threshold?: number;
      overscan?: number;
      scrollElement?: HTMLElement;
    },
  ): {
    refresh(opts?: { reveal?: boolean }): void;
    setActive(index: number): void;
    update(index: number): void;
    destroy(): void;
  };
}

declare module "@legacy/features/mascot-markdown.js" {
  export function renderMarkdownInto(element: HTMLElement, text: string): HTMLElement;
}

declare module "@legacy/features/mascot-speech.js" {
  export function toSpeechText(markdown: string): string;
  export function createSpeechController(options?: {
    windowRef?: Window & typeof globalThis;
    onStateChange?: (speaking: boolean) => void;
  }): {
    dispose(): void;
    isSpeaking(): boolean;
    isSupported(): boolean;
    speak(markdown: string): boolean;
    stop(): void;
  };
}

declare module "@legacy/features/mascot-image-processor.js" {
  export function processImageFile(
    file: File,
    options: { maxSizeBytes: number; maxDataUrlChars: number },
  ): Promise<{ id: string; dataUrl: string }>;
}

declare module "@legacy/features/mascot-search-results.js" {
  import type { PaginationData } from "../types";
  export function normalizeChatPagination(value: unknown): PaginationData | null;
}

declare module "@legacy/features/mascot-chat.js" {
  export function normalizeHistory(
    input: unknown,
  ): Array<{ role: "user" | "assistant"; content: string; images?: string[] }>;
}

declare module "@legacy/features/resume-prompt.js" {
  import type { RecentPlayItem } from "../types";
  export function shouldShowResumePrompt(
    recentPlay: RecentPlayItem | null | undefined,
    currentEpisodeIndex: number,
    sourceId?: string,
  ): boolean;
}

declare module "@legacy/features/autoplay-countdown.js" {
  import type { Episode } from "../types";
  export function getNextEpisode(
    currentIndex: number,
    episodes: Episode[],
  ): { index: number; title: string; number?: number } | null;
}

declare module "@legacy/features/update-announcement.js" {
  import type { UpdateAnnouncement } from "../types";
  export function normalizeUpdateAnnouncement(input: unknown): UpdateAnnouncement | null;
  export function hasSeenUpdateAnnouncement(cookieText: string, announcementId: string): boolean;
  export function createUpdateAnnouncementCookie(
    announcementId: string,
    options?: { secure?: boolean },
  ): string;
}

declare module "@legacy-css/vendor/vidstack-1.15.6/default/theme.css";
declare module "@legacy-css/vendor/vidstack-1.15.6/default/layouts/video.css";
