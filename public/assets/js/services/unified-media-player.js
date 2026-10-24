import "../vendor/vidstack-1.15.6/define/vidstack-player.js";
import "../vendor/vidstack-1.15.6/define/vidstack-player-default-layout.js";
import "../vendor/vidstack-1.15.6/define/vidstack-player-ui.js";
import {
  HLS_BUFFER_CONFIG,
  HLS_CONSTRUCTOR,
} from "./hls-playback.js?v=lazy-player-frontflush-20260901";
import { isHlsUrl } from "./hls-url.js?v=lazy-player-frontflush-20260901";
import {
  createHlsSeekRecoveryMonitor,
  createManagedMediaSourceSeekRecovery,
  forceReloadMediaSource,
} from "./hls-seek-recovery.js?v=safari-mms-seek-callback-20260831";
import { restoreMuted, restoreVolume, saveMuted, saveVolume } from "./storage.js?v=vod-only-20261024";

const HLS_MIME_TYPE = "application/x-mpegurl";
const VIDEO_MIME_TYPES = Object.freeze({
  mp4: "video/mp4",
  webm: "video/webm",
  ogg: "video/ogg",
  ogv: "video/ogg",
  mov: "video/quicktime",
});

const PLAYER_TRANSLATIONS = Object.freeze({
  Announcements: "公告",
  Accessibility: "无障碍",
  AirPlay: "隔空播放",
  Audio: "音频",
  Auto: "自动",
  Boost: "增强",
  Captions: "字幕",
  "Caption Styles": "字幕样式",
  "Captions look like this": "字幕示例",
  Chapters: "章节",
  "Closed-Captions Off": "关闭字幕",
  "Closed-Captions On": "开启字幕",
  Connected: "已连接",
  Continue: "继续",
  Connecting: "连接中",
  Default: "默认",
  Disabled: "已禁用",
  Disconnected: "未连接",
  "Display Background": "显示背景",
  Download: "下载",
  "Enter Fullscreen": "进入全屏",
  "Enter PiP": "进入画中画",
  "Exit Fullscreen": "退出全屏",
  "Exit PiP": "退出画中画",
  Font: "字体",
  Family: "字体系列",
  Fullscreen: "全屏",
  "Google Cast": "投放",
  "Keyboard Animations": "键盘动画",
  LIVE: "直播",
  Loop: "循环",
  Mute: "静音",
  Normal: "正常",
  Off: "关闭",
  Pause: "暂停",
  Play: "播放",
  Playback: "播放",
  PiP: "画中画",
  Quality: "清晰度",
  Replay: "重播",
  Reset: "重置",
  "Seek Backward": "后退",
  "Seek Forward": "前进",
  Seek: "跳转",
  Settings: "设置",
  "Skip To Live": "跳至直播",
  Speed: "倍速",
  Size: "大小",
  Color: "颜色",
  Opacity: "不透明度",
  Shadow: "阴影",
  Text: "文本",
  "Text Background": "文本背景",
  Track: "音轨",
  Unmute: "取消静音",
  Volume: "音量",
});

function inferMediaType(url) {
  if (isHlsUrl(url)) {
    return HLS_MIME_TYPE;
  }

  try {
    const pathname = new URL(url).pathname;
    const extension = pathname.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || "";
    return VIDEO_MIME_TYPES[extension] || "video/mp4";
  } catch {
    return "video/mp4";
  }
}

function getErrorMessage(event) {
  const detail = event?.detail;

  if (detail?.error?.message) {
    return detail.error.message;
  }

  if (detail?.message) {
    return detail.message;
  }

  if (typeof detail === "string" && detail) {
    return detail;
  }

  return "播放失败";
}

function applyPlayerTranslations(player) {
  player.querySelectorAll("media-video-layout, media-audio-layout").forEach((layout) => {
    layout.translations = PLAYER_TRANSLATIONS;
  });
}

function bindHlsSeekRecovery(controller, instance) {
  if (instance === controller.hlsSeekRecoveryInstance) {
    return;
  }

  controller.hlsSeekRecovery?.dispose();
  controller.hlsSeekRecovery = null;
  controller.hlsSeekRecoveryInstance = instance || null;
  if (instance) {
    controller.hlsSeekRecovery = createManagedMediaSourceSeekRecovery(instance);
  }
}

function mountPlayer(player) {
  if (!player) {
    return null;
  }

  const existing = player.__unifiedMediaPlayer;
  if (existing) {
    return existing;
  }

  const controller = {
    onError: null,
    autoplayCleanup: null,
    reloadCleanup: null,
    generation: 0,
    session: null,
    hlsInstance: null,
    hlsSeekRecovery: null,
    hlsSeekRecoveryInstance: null,
    acceptedProvider: null,
    awaitingHlsInstance: false,
    providerInstanceCleanup: null,
    seekMedia: null,
    seekMediaCleanup: null,
    recoveryPlaybackIntended: false,
    terminalReported: false,
  };

  const reportError = (error, session = controller.session) => {
    if (
      !session
      || session !== controller.session
      || player.dataset.playbackUrl !== session.url
      || controller.terminalReported
    ) {
      return;
    }

    controller.terminalReported = true;
    controller.monitor.deactivate();
    controller.hlsInstance?.stopLoad?.();
    try {
      player.pause();
    } catch {
      // provider 已失效时 pause() 可能抛错，仍需继续上报并切换兜底。
    }
    const onError = controller.onError;
    if (typeof onError === "function") {
      onError(error);
    } else {
      controller.terminalReported = false;
    }
  };

  controller.monitor = createHlsSeekRecoveryMonitor({
    target: player,
    readState() {
      return {
        currentTime: Number(player.currentTime) || 0,
        duration: Number(player.duration),
        paused: Boolean(player.paused),
        ended: Boolean(player.ended),
        seeking: Boolean(player.provider?.media?.seeking),
        hasHls: Boolean(controller.hlsInstance),
        bufferingEnabled: controller.hlsInstance?.bufferingEnabled,
      };
    },
    onStartLoad(instance) {
      instance?.startLoad?.();
    },
    onReload() {
      forceReloadMediaSource(player, controller);
    },
    onError(error) {
      reportError(error);
    },
    restartLoad({ time, session }) {
      if (session !== controller.session || !controller.hlsInstance) {
        return false;
      }

      // MMS endstreaming 暂停通常已在 seek 同步阶段恢复；看门狗只处理仍启用
      // buffering 的网络停滞。若此刻仍为 false，暂停来自 interstitial/业务逻辑；
      // startLoad() 会隐式 resumeBuffering()，因此本轮保持静默而不是越权恢复。
      if (controller.hlsInstance.bufferingEnabled === false) {
        return "suppressed";
      }
      controller.hlsInstance.startLoad(time);
      return true;
    },
    async reloadSource({ time, shouldResume, session }) {
      if (session !== controller.session || controller.terminalReported) {
        return false;
      }

      const source = { ...session.source };
      controller.autoplayCleanup?.();
      controller.autoplayCleanup = null;
      controller.reloadCleanup?.();
      controller.providerInstanceCleanup?.();
      controller.reloadCleanup = null;
      controller.providerInstanceCleanup = null;
      controller.hlsInstance = null;
      bindHlsSeekRecovery(controller, null);
      controller.acceptedProvider = null;
      controller.awaitingHlsInstance = false;
      controller.recoveryPlaybackIntended = shouldResume;
      const cleanup = await forceReloadMediaSource(player, {
        source,
        time,
        shouldResume,
        isCurrent: () => (
          session === controller.session
          && player.dataset.playbackUrl === session.url
          && !controller.terminalReported
        ),
        shouldResumeNow: () => (
          session === controller.session
          && player.dataset.playbackUrl === session.url
          && !controller.terminalReported
          && controller.recoveryPlaybackIntended
          && document.visibilityState !== "hidden"
        ),
      });
      if (session !== controller.session || !cleanup) {
        cleanup?.();
        return false;
      }

      controller.reloadCleanup = cleanup;
      return true;
    },
    onExhausted(error, session) {
      reportError(error, session);
    },
    onDebug(message) {
      // 浏览器端没有 process；用可覆盖的全局开关控制调试输出。
      if (globalThis.__HLS_RECOVERY_DEBUG__) {
        console.info("[hls-recovery]", message);
      }
    },
    visible: typeof document === "undefined" || document.visibilityState !== "hidden",
  });

  const handleSeekStart = () => {
    controller.hlsSeekRecovery?.resumeForSeek();
  };
  const bindSeekMedia = (provider) => {
    const media = provider?.media || null;
    if (media === controller.seekMedia) {
      return;
    }

    controller.seekMediaCleanup?.();
    controller.seekMedia = media;
    controller.seekMediaCleanup = null;
    if (media?.addEventListener) {
      // provider-change/hls-instance 阶段先于 hls.js attachMedia：直接监听底层
      // seeking，保证恢复发生在 hls.js onMediaSeeking → tickImmediate 之前。
      media.addEventListener("seeking", handleSeekStart);
      controller.seekMediaCleanup = () => media.removeEventListener("seeking", handleSeekStart);
    }
  };
  const handleProviderChange = (event) => {
    const provider = event.detail;
    if (!controller.session && provider != null) {
      return;
    }
    if (provider === controller.acceptedProvider) {
      return;
    }

    controller.providerInstanceCleanup?.();
    controller.providerInstanceCleanup = null;
    controller.acceptedProvider = provider || null;
    controller.hlsInstance = null;
    if (provider?.type !== "hls") {
      bindHlsSeekRecovery(controller, null);
    }
    controller.awaitingHlsInstance = provider?.type === "hls";
    bindSeekMedia(provider?.type === "hls" ? provider : null);
    if (provider?.type !== "hls") {
      return;
    }

    // 复用项目已自托管的 hls.js，避免 Vidstack 默认从公网 CDN 拉取脚本。
    provider.library = HLS_CONSTRUCTOR;
    provider.config = { ...HLS_BUFFER_CONFIG };
    controller.providerInstanceCleanup = provider.onInstance?.((instance) => {
      if (controller.acceptedProvider !== provider) {
        return;
      }
      controller.hlsInstance = instance;
      bindHlsSeekRecovery(controller, instance);
      controller.awaitingHlsInstance = false;
    }) || null;
  };
  const handleHlsInstance = (event) => {
    if (!controller.session || !isHlsUrl(controller.session.url)) {
      return;
    }

    // hls→hls 换源时 Vidstack 复用 provider 实例、不重跑 setup()，
    // 也不会再发 provider-change；hls-instance 是唯一可靠的实例信号。
    // 只要实例确实来自当前 provider 就接受，不再依赖 awaitingHlsInstance 标志。
    const instance = event.detail || null;
    if (controller.acceptedProvider?.instance === instance) {
      bindSeekMedia(controller.acceptedProvider);
      controller.hlsInstance = instance;
      bindHlsSeekRecovery(controller, instance);
      controller.awaitingHlsInstance = false;
    }
  };
  const handlePlayerError = (event) => {
    if (!controller.session || !player.dataset.playbackUrl) {
      return;
    }

    reportError(new Error(getErrorMessage(event)));
  };
  const handleVisibilityChange = () => {
    controller.monitor.setVisible(document.visibilityState !== "hidden");
  };
  const handlePauseIntent = () => {
    controller.recoveryPlaybackIntended = false;
  };
  const handlePlayIntent = () => {
    controller.recoveryPlaybackIntended = true;
  };
  const handleNativePauseIntent = (event) => {
    if (event.isTrusted) {
      handlePauseIntent();
    }
  };
  const handleNativePlayIntent = (event) => {
    if (event.isTrusted) {
      handlePlayIntent();
    }
  };

  const savedVolume = restoreVolume();
  if (savedVolume !== null) player.volume = savedVolume;
  player.muted = restoreMuted();
  const handleVolumeChange = (event) => {
    const detail = event.detail;
    saveVolume(Number(detail?.volume ?? player.volume));
    saveMuted(Boolean(detail?.muted ?? player.muted));
  };
  player.addEventListener("volume-change", handleVolumeChange);
  player.addEventListener("media-seek-request", handleSeekStart, { capture: true });
  player.addEventListener("media-live-edge-request", handleSeekStart, { capture: true });
  player.addEventListener("provider-change", handleProviderChange);
  player.addEventListener("hls-instance", handleHlsInstance);
  player.addEventListener("media-pause-request", handlePauseIntent);
  player.addEventListener("media-play-request", handlePlayIntent);
  player.addEventListener("pause", handleNativePauseIntent);
  player.addEventListener("play", handleNativePlayIntent);
  player.addEventListener("error", handlePlayerError);
  player.addEventListener("hls-lib-load-error", handlePlayerError);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  controller.dispose = () => {
    controller.autoplayCleanup?.();
    controller.reloadCleanup?.();
    controller.providerInstanceCleanup?.();
    bindHlsSeekRecovery(controller, null);
    controller.seekMediaCleanup?.();
    controller.seekMediaCleanup = null;
    controller.seekMedia = null;
    controller.monitor.dispose();
    player.removeEventListener("volume-change", handleVolumeChange);
    player.removeEventListener("media-seek-request", handleSeekStart, { capture: true });
    player.removeEventListener("media-live-edge-request", handleSeekStart, { capture: true });
    player.removeEventListener("provider-change", handleProviderChange);
    player.removeEventListener("hls-instance", handleHlsInstance);
    player.removeEventListener("media-pause-request", handlePauseIntent);
    player.removeEventListener("media-play-request", handlePlayIntent);
    player.removeEventListener("pause", handleNativePauseIntent);
    player.removeEventListener("play", handleNativePlayIntent);
    player.removeEventListener("error", handlePlayerError);
    player.removeEventListener("hls-lib-load-error", handlePlayerError);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    delete player.__unifiedMediaPlayer;
  };

  player.__unifiedMediaPlayer = controller;
  return controller;
}

function schedulePlaybackReady(player, controller, session, { autoplay, startTime, onReady }) {
  controller.autoplayCleanup?.();
  const ready = () => {
    if (controller.session !== session || player.dataset.playbackUrl !== session.url) return;
    const media = player.provider?.video || player;
    const duration = Number(media.duration);
    if (Number.isFinite(startTime) && startTime > 0 && Number.isFinite(duration) && duration > 0) {
      player.currentTime = Math.min(startTime, Math.max(0, duration - 1));
    }
    onReady?.();
    if (autoplay) {
      player.play().catch(() => {
        // 浏览器可能阻止自动播放，用户点击播放器后仍可继续。
      });
    }
  };
  player.addEventListener("can-play", ready, { once: true });
  controller.autoplayCleanup = () => player.removeEventListener("can-play", ready);
}

export function setUnifiedMediaSource(player, url, { autoplay = false, startTime = 0, onReady, onError } = {}) {
  const controller = mountPlayer(player);
  if (!controller) {
    return;
  }

  applyPlayerTranslations(player);
  // source setter 同步阶段先忽略旧 provider 的尾部事件，避免污染新选集。
  controller.onError = null;
  controller.monitor.deactivate();
  controller.autoplayCleanup?.();
  controller.reloadCleanup?.();
  controller.providerInstanceCleanup?.();
  controller.autoplayCleanup = null;
  controller.reloadCleanup = null;
  controller.providerInstanceCleanup = null;
  controller.hlsInstance = null;
  controller.acceptedProvider = null;
  controller.awaitingHlsInstance = false;
  controller.recoveryPlaybackIntended = Boolean(autoplay);
  controller.generation += 1;
  controller.terminalReported = false;

  const source = {
    src: url,
    type: inferMediaType(url),
  };
  const session = Object.freeze({
    generation: controller.generation,
    source: Object.freeze({ ...source }),
    url,
  });
  controller.session = session;
  player.dataset.playbackUrl = url;
  player.autoPlay = Boolean(autoplay);
  player.autoplay = Boolean(autoplay);

  schedulePlaybackReady(player, controller, session, { autoplay, startTime, onReady });

  player.src = source;
  rebindProviderInstance(player, controller);
  controller.onError = onError;
  if (isHlsUrl(url)) {
    controller.monitor.activate(session);
  }
}

// hls→hls 换源时 Vidstack 复用 provider 实例：不重跑 setup()、不发
// provider-change，src setter 之后 provider.instance 仍是旧的活实例。
// 此时必须在挂新 source 后同步把实例重新绑定到 controller，否则
// hlsInstance 永久为 null，seek 恢复监控因 hasHls=false 整体失效，
// 拖动卡死时既不恢复也不报错。provider-change（provider 真正更换）
// 路径里已有等价逻辑，这里是复用路径的镜像。
function rebindProviderInstance(player, controller) {
  const provider = controller.session && isHlsUrl(controller.session.url)
    ? player.provider
    : null;

  if (!provider || provider.type !== "hls") {
    return;
  }

  controller.acceptedProvider = provider;
  provider.library = HLS_CONSTRUCTOR;
  provider.config = { ...HLS_BUFFER_CONFIG };
  controller.hlsInstance = provider.instance || null;
  bindHlsSeekRecovery(controller, controller.hlsInstance);
  controller.awaitingHlsInstance = !controller.hlsInstance;
  controller.providerInstanceCleanup = provider.onInstance?.((instance) => {
    if (controller.acceptedProvider !== provider) {
      return;
    }
    controller.hlsInstance = instance;
    bindHlsSeekRecovery(controller, instance);
    controller.awaitingHlsInstance = false;
  }) || null;
}

export function clearUnifiedMediaSource(player) {
  if (!player) {
    return;
  }

  const controller = player.__unifiedMediaPlayer;
  controller?.autoplayCleanup?.();
  controller?.reloadCleanup?.();
  controller?.providerInstanceCleanup?.();
  if (controller) {
    controller.generation += 1;
    controller.session = null;
    controller.hlsInstance = null;
    bindHlsSeekRecovery(controller, null);
    controller.acceptedProvider = null;
    controller.awaitingHlsInstance = false;
    controller.recoveryPlaybackIntended = false;
    controller.terminalReported = false;
    controller.monitor.deactivate();
    controller.autoplayCleanup = null;
    controller.reloadCleanup = null;
    controller.providerInstanceCleanup = null;
    controller.onError = null;
  }

  try {
    player.pause();
  } catch {
    // 播放器尚未完成初始化时，暂停可能抛错；清理仍需继续。
  }

  player.src = "";
  player.autoPlay = false;
  player.autoplay = false;
  delete player.dataset.playbackUrl;
}

export function destroyUnifiedMediaPlayer(player) {
  if (!player) {
    return;
  }

  clearUnifiedMediaSource(player);
  const controller = player.__unifiedMediaPlayer;
  controller?.dispose?.();
  player.destroy?.();
}
