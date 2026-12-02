import { getHlsBufferConfig } from "./hlsConfig";
import {
  createHlsSeekRecoveryMonitor,
  createManagedMediaSourceSeekRecovery,
  type HlsSeekRecoveryMonitor,
  type ManagedMediaSourceSeekRecovery,
} from "./hlsSeekRecovery";
import { getHlsMediaUrl, isDirectPlayableVideo } from "./hlsUrl";

export type VideoEngineMode = "hls" | "native-hls" | "direct";

export interface EpisodeSurfaceSource {
  mediaUrl?: string;
  url?: string;
}

export interface EpisodePlaybackSurface {
  mode: "video" | "iframe";
  src: string;
  hls: boolean;
  playable: boolean;
}

function safeIframeUrl(rawUrl: unknown): string {
  const text = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!text || /[\u0000-\u001f\u007f]/.test(text)) {
    return "";
  }
  if (text.startsWith("/") && !text.startsWith("//")) {
    return text;
  }
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

/**
 * 平台策略矩阵：
 * - 真实 HLS 地址 → hls.js（若支持）→ 旧 iOS 原生 HLS → 失败。
 * - m3u8/mp4/webm/mov/ogg 直链 → <video>。
 * - 其他（网页播放器/包装页）→ 沙箱 iframe，仅保留原生网页控件。
 */
export function resolveEpisodeSurface(episode: EpisodeSurfaceSource = {}): EpisodePlaybackSurface {
  const hlsSrc = getHlsMediaUrl(episode);
  if (hlsSrc) {
    return { mode: "video", src: hlsSrc, hls: true, playable: true };
  }

  const directSrc = [episode.mediaUrl, episode.url].find((candidate) => isDirectPlayableVideo(candidate));
  if (directSrc) {
    return { mode: "video", src: directSrc, hls: false, playable: true };
  }

  const iframeSrc = safeIframeUrl(episode.url);
  if (iframeSrc) {
    return { mode: "iframe", src: iframeSrc, hls: false, playable: true };
  }

  return { mode: "iframe", src: "about:blank", hls: false, playable: false };
}

export interface VideoEngineError {
  message: string;
  code: string;
  fatal: boolean;
}

export interface VideoEngineOptions {
  video: HTMLVideoElement;
  src: string;
  hls: boolean;
  startTime?: number;
  autoplay?: boolean;
  onReady?: (mode: VideoEngineMode) => void;
  onError?: (error: VideoEngineError) => void;
  onSeekStall?: (error: VideoEngineError) => void;
  onAutoplayBlocked?: () => void;
}

export interface VideoEngine {
  readonly mode: VideoEngineMode;
  play: () => Promise<void>;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  destroy: () => void;
}

interface HlsLibrary {
  isSupported: () => boolean;
  Events: Record<string, string>;
  ErrorTypes?: Record<string, string>;
}

type HlsInstance = Record<string, any>;

class TheaterVideoEngine implements VideoEngine {
  mode: VideoEngineMode = "direct";

  private readonly video: HTMLVideoElement;
  private readonly src: string;
  private readonly wantsHls: boolean;
  private readonly callbacks: Pick<VideoEngineOptions, "onReady" | "onError" | "onSeekStall" | "onAutoplayBlocked">;
  private shouldAutoplay: boolean;
  private startTime: number;
  private startApplied = false;
  private readyNotified = false;
  private autoplayBlockedNotified = false;
  private disposed = false;

  private hlsLibrary: HlsLibrary | null = null;
  private hls: HlsInstance | null = null;
  private recovery: ManagedMediaSourceSeekRecovery | null = null;
  private monitor: HlsSeekRecoveryMonitor | null = null;
  private hlsReloadResolve: ((ok: boolean) => void) | null = null;
  private hlsReloadTimer: ReturnType<typeof setTimeout> | null = null;
  private mediaRecoveryAttempted = false;
  private nativeStallTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly handleLoadedMetadata = () => {
    this.applyStartTime();
    this.notifyReady();
  };
  private readonly handleCanPlay = () => {
    this.applyStartTime();
    this.notifyReady();
    if (this.shouldAutoplay) {
      this.safePlay();
    }
  };
  private readonly handlePlaying = () => {
    this.clearNativeStallTimer();
    this.autoplayBlockedNotified = false;
  };
  private readonly handleWaiting = () => {
    if (this.mode !== "native-hls" || this.disposed) {
      return;
    }
    this.clearNativeStallTimer();
    const resumeAt = this.video.currentTime;
    this.nativeStallTimer = setTimeout(() => {
      this.nativeStallTimer = null;
      if (this.disposed || this.video.paused || this.video.readyState >= 3) {
        return;
      }
      try {
        this.video.load();
        if (Number.isFinite(resumeAt) && resumeAt > 0) {
          this.video.currentTime = resumeAt;
        }
        this.safePlay();
      } catch {
        // 原生 HLS 的 load() 失败会继续交给 error 事件与上层兜底。
      }
    }, 8_000);
  };
  private readonly handleNativeError = () => {
    if (this.disposed || this.mode === "hls") {
      return;
    }
    const mediaError = this.video.error;
    this.fail(mediaError?.message || "视频加载失败，请切换播放源", "MEDIA_ERROR");
  };
  private readonly handleSeekingForRecovery = () => {
    if (this.mode === "hls") {
      this.recovery?.resumeForSeek();
    }
  };
  private readonly handleVisibilityChange = () => {
    this.monitor?.setVisible(document.visibilityState !== "hidden");
  };

  constructor(options: VideoEngineOptions) {
    this.video = options.video;
    this.src = options.src;
    this.wantsHls = Boolean(options.hls);
    this.shouldAutoplay = options.autoplay !== false;
    this.startTime = Number.isFinite(options.startTime) ? Math.max(0, Number(options.startTime)) : 0;
    this.callbacks = {
      onReady: options.onReady,
      onError: options.onError,
      onSeekStall: options.onSeekStall,
      onAutoplayBlocked: options.onAutoplayBlocked,
    };
  }

  async initialize(): Promise<void> {
    this.video.playsInline = true;
    this.video.preload = this.wantsHls ? "metadata" : "metadata";
    this.video.addEventListener("loadedmetadata", this.handleLoadedMetadata);
    this.video.addEventListener("canplay", this.handleCanPlay);
    this.video.addEventListener("playing", this.handlePlaying);
    this.video.addEventListener("waiting", this.handleWaiting);
    this.video.addEventListener("error", this.handleNativeError);
    this.video.addEventListener("seeking", this.handleSeekingForRecovery);

    if (!this.wantsHls) {
      this.startNative("direct");
      return;
    }

    try {
      const module = await import("hls.js");
      const Hls = ((module as unknown as { default?: HlsLibrary }).default
        || (module as unknown as HlsLibrary)) as HlsLibrary;
      this.hlsLibrary = Hls;
      if (this.disposed) {
        return;
      }
      if (!Hls.isSupported()) {
        if (this.video.canPlayType("application/vnd.apple.mpegurl")) {
          this.startNative("native-hls");
          return;
        }
        throw Object.assign(new Error("当前浏览器不支持 HLS 播放"), { code: "HLS_UNSUPPORTED" });
      }
      this.setupHlsInstance();
      this.installSeekMonitor();
    } catch (error) {
      if (this.disposed) {
        return;
      }
      if (this.video.canPlayType("application/vnd.apple.mpegurl")) {
        this.startNative("native-hls");
        return;
      }
      this.fail(
        (error as Error)?.message || "HLS 播放内核加载失败",
        (error as Error & { code?: string })?.code || "HLS_LOAD_FAILED",
      );
    }
  }

  private startNative(mode: "direct" | "native-hls"): void {
    this.mode = mode;
    this.video.src = this.src;
    this.video.load();
  }

  private setupHlsInstance(): boolean {
    if (!this.hlsLibrary || this.disposed) {
      return false;
    }
    this.cleanupHlsInstance();
    this.mode = "hls";
    this.startApplied = false;
    this.readyNotified = false;
    this.mediaRecoveryAttempted = false;

    const hls = new (this.hlsLibrary as unknown as new (config: Record<string, unknown>) => HlsInstance)({
      ...getHlsBufferConfig(),
    });
    this.hls = hls;
    const events = this.hlsLibrary.Events;

    hls.on(events.MANIFEST_PARSED, () => {
      this.applyStartTime();
      this.notifyReady();
      if (this.shouldAutoplay) {
        this.safePlay();
      }
      this.resolveHlsReload(true);
    });
    hls.on(events.FRAG_LOADED, (_event: unknown, data: any) => {
      this.dispatchCustom("hls-frag-loaded", { frag: data?.frag });
    });
    hls.on(events.ERROR, (_event: unknown, data: any) => {
      this.dispatchCustom("hls-error", { fatal: data?.fatal, details: data?.details });
      if (!data?.fatal) {
        return;
      }
      this.resolveHlsReload(false);
      if (data?.type === this.hlsLibrary?.ErrorTypes?.MEDIA_ERROR && !this.mediaRecoveryAttempted) {
        this.mediaRecoveryAttempted = true;
        try {
          hls.recoverMediaError();
          return;
        } catch {
          // 恢复失败后按终端错误交给切源兜底。
        }
      }
      this.fail(
        data?.details === "bufferStalledError"
          ? "视频缓冲停滞，播放地址可能已失效"
          : "视频线路加载失败，请切换播放源",
        String(data?.details || "HLS_FATAL_ERROR"),
      );
    });

    this.recovery = createManagedMediaSourceSeekRecovery(hls);
    hls.attachMedia(this.video);
    hls.loadSource(this.src);
    return true;
  }

  private installSeekMonitor(): void {
    this.monitor = createHlsSeekRecoveryMonitor({
      target: this.video,
      readState: () => ({
        currentTime: Number(this.video.currentTime) || 0,
        duration: Number(this.video.duration) || 0,
        paused: this.video.paused,
        ended: this.video.ended,
        seeking: this.video.seeking,
        hasHls: this.mode === "hls" && Boolean(this.hls),
        bufferingEnabled: this.hls?.bufferingEnabled !== false,
      }),
      restartLoad: ({ time, shouldResume }) => {
        if (!this.hls || this.disposed) {
          return false;
        }
        if (this.hls.bufferingEnabled === false) {
          return "suppressed";
        }
        try {
          this.hls.startLoad(Math.max(0, Number(time) || 0));
        } catch {
          return false;
        }
        this.shouldAutoplay = Boolean(shouldResume);
        if (shouldResume) {
          this.safePlay();
        }
        return true;
      },
      reloadSource: ({ time, shouldResume }) => this.reloadHls(Number(time) || 0, Boolean(shouldResume)),
      onExhausted: (error) => {
        this.callbacks.onSeekStall?.({
          message: error.message,
          code: error.code || "HLS_SEEK_STALL",
          fatal: true,
        });
      },
      onDebug: () => {
        // 播放恢复调试信息保留在模块边界，不向生产控制台输出噪声。
      },
    });
    this.monitor.activate(`hls:${this.src}`);
    if (typeof document !== "undefined") {
      this.monitor.setVisible(document.visibilityState !== "hidden");
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }

  private reloadHls(time: number, shouldResume: boolean): Promise<boolean> {
    if (this.disposed || !this.hlsLibrary) {
      return Promise.resolve(false);
    }
    this.shouldAutoplay = shouldResume;
    this.startTime = Math.max(0, time);
    this.startApplied = false;
    return new Promise<boolean>((resolve) => {
      this.resolveHlsReload(false);
      this.hlsReloadResolve = resolve;
      this.hlsReloadTimer = setTimeout(() => {
        this.hlsReloadTimer = null;
        this.resolveHlsReload(false);
      }, 12_000);
      if (!this.setupHlsInstance()) {
        this.resolveHlsReload(false);
      }
    });
  }

  private resolveHlsReload(ok: boolean): void {
    if (!this.hlsReloadResolve) {
      return;
    }
    const resolve = this.hlsReloadResolve;
    this.hlsReloadResolve = null;
    if (this.hlsReloadTimer !== null) {
      clearTimeout(this.hlsReloadTimer);
      this.hlsReloadTimer = null;
    }
    resolve(ok);
  }

  private applyStartTime(): void {
    if (this.startApplied || this.startTime <= 0 || this.video.readyState < 1) {
      return;
    }
    try {
      const duration = Number(this.video.duration);
      const upperBound = Number.isFinite(duration) && duration > 0
        ? Math.max(0, duration - 0.5)
        : Infinity;
      this.video.currentTime = Math.min(upperBound, Math.max(0, this.startTime));
      this.startApplied = true;
    } catch {
      // 元数据尚未接受 seek 时，留给下一次 canplay 再恢复。
    }
  }

  private notifyReady(): void {
    if (this.readyNotified || this.disposed) {
      return;
    }
    this.readyNotified = true;
    this.callbacks.onReady?.(this.mode);
  }

  private safePlay(): void {
    if (this.disposed) {
      return;
    }
    try {
      const result = this.video.play();
      if (result && typeof result.catch === "function") {
        result.catch((error: DOMException) => {
          if (this.disposed) {
            return;
          }
          if (error?.name === "NotAllowedError") {
            if (!this.autoplayBlockedNotified) {
              this.autoplayBlockedNotified = true;
              this.callbacks.onAutoplayBlocked?.();
            }
            return;
          }
          if (error?.name !== "AbortError") {
            this.fail("自动播放启动失败，请点击画面播放", "PLAY_FAILED");
          }
        });
      }
    } catch {
      this.callbacks.onAutoplayBlocked?.();
    }
  }

  private dispatchCustom(type: string, detail: unknown): void {
    try {
      this.video.dispatchEvent(new CustomEvent(type, { detail }) as Event);
    } catch {
      // 极旧环境不支持 CustomEvent 时，仅失去 seek 看门狗的分片续期证据。
    }
  }

  private fail(message: string, code: string): void {
    if (this.disposed) {
      return;
    }
    this.resolveHlsReload(false);
    this.callbacks.onError?.({ message, code, fatal: true });
  }

  private clearNativeStallTimer(): void {
    if (this.nativeStallTimer !== null) {
      clearTimeout(this.nativeStallTimer);
      this.nativeStallTimer = null;
    }
  }

  private cleanupHlsInstance(): void {
    this.recovery?.dispose();
    this.recovery = null;
    if (this.hls) {
      try {
        this.hls.destroy();
      } catch {
        // hls.js 销毁期间可能已 detach，忽略重复释放。
      }
      this.hls = null;
    }
  }

  private cleanupHls(): void {
    this.resolveHlsReload(false);
    this.monitor?.dispose();
    this.monitor = null;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
    this.cleanupHlsInstance();
  }

  play(): Promise<void> {
    this.shouldAutoplay = true;
    return this.video.play();
  }

  pause(): void {
    this.shouldAutoplay = false;
    try {
      this.video.pause();
    } catch {
      // 元素已销毁时 pause 可能抛错。
    }
  }

  seekTo(seconds: number): void {
    if (this.disposed || !Number.isFinite(seconds)) {
      return;
    }
    const duration = Number(this.video.duration);
    const upperBound = Number.isFinite(duration) && duration > 0
      ? Math.max(0, duration - 0.25)
      : Infinity;
    const target = Math.min(upperBound, Math.max(0, seconds));
    if (this.mode === "hls") {
      this.recovery?.resumeForSeek();
    }
    this.dispatchCustom("media-seek-request", target);
    try {
      this.video.currentTime = target;
    } catch {
      // 媒体尚未 ready 时忽略；播放入口会在 canplay 后重新播放。
    }
  }

  setPlaybackRate(rate: number): void {
    const normalized = Number(rate);
    if (!Number.isFinite(normalized)) {
      return;
    }
    const clamped = Math.min(2.5, Math.max(0.5, normalized));
    try {
      this.video.playbackRate = clamped;
    } catch {
      // 部分原生播放器会暂时拒绝写倍速。
    }
  }

  destroy(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.clearNativeStallTimer();
    this.cleanupHls();
    this.video.removeEventListener("loadedmetadata", this.handleLoadedMetadata);
    this.video.removeEventListener("canplay", this.handleCanPlay);
    this.video.removeEventListener("playing", this.handlePlaying);
    this.video.removeEventListener("waiting", this.handleWaiting);
    this.video.removeEventListener("error", this.handleNativeError);
    this.video.removeEventListener("seeking", this.handleSeekingForRecovery);
    try {
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
    } catch {
      // 清理失败不阻断下一集挂载。
    }
  }
}

export async function createVideoEngine(options: VideoEngineOptions): Promise<VideoEngine> {
  const engine = new TheaterVideoEngine(options);
  await engine.initialize();
  return engine;
}

