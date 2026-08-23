import "../vendor/vidstack-1.15.6/define/vidstack-player.js";
import "../vendor/vidstack-1.15.6/define/vidstack-player-default-layout.js";
import "../vendor/vidstack-1.15.6/define/vidstack-player-ui.js";
import {
  HLS_BUFFER_CONFIG,
  HLS_CONSTRUCTOR,
  isHlsUrl,
} from "./hls-playback.js?v=vidstack-1.15.6-20260823";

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

function mountPlayer(player, onError) {
  if (!player) {
    return null;
  }

  const existing = player.__unifiedMediaPlayer;
  if (existing) {
    existing.onError = onError;
    return existing;
  }

  const controller = {
    onError,
    autoplayCleanup: null,
  };

  const handleProviderChange = (event) => {
    const provider = event.detail;
    if (provider?.type !== "hls") {
      return;
    }

    // 复用项目已自托管的 hls.js，避免 Vidstack 默认从公网 CDN 拉取脚本。
    provider.library = HLS_CONSTRUCTOR;
    provider.config = { ...HLS_BUFFER_CONFIG };
  };

  const handlePlayerError = (event) => {
    if (!player.dataset.playbackUrl) {
      return;
    }

    controller.onError?.(new Error(getErrorMessage(event)));
  };

  player.addEventListener("provider-change", handleProviderChange);
  player.addEventListener("error", handlePlayerError);
  player.addEventListener("hls-lib-load-error", handlePlayerError);
  controller.dispose = () => {
    controller.autoplayCleanup?.();
    player.removeEventListener("provider-change", handleProviderChange);
    player.removeEventListener("error", handlePlayerError);
    player.removeEventListener("hls-lib-load-error", handlePlayerError);
    delete player.__unifiedMediaPlayer;
  };

  player.__unifiedMediaPlayer = controller;
  return controller;
}

function scheduleAutoplay(player, controller, url) {
  controller.autoplayCleanup?.();

  const play = () => {
    if (player.dataset.playbackUrl !== url) {
      return;
    }

    player.play().catch(() => {
      // 浏览器可能阻止自动播放，用户点击播放器后仍可继续。
    });
  };

  player.addEventListener("can-play", play, { once: true });
  controller.autoplayCleanup = () => player.removeEventListener("can-play", play);
}

export function setUnifiedMediaSource(player, url, { autoplay = false, onError } = {}) {
  const controller = mountPlayer(player, onError);
  if (!controller) {
    return;
  }

  applyPlayerTranslations(player);
  controller.onError = onError;
  player.dataset.playbackUrl = url;
  player.autoPlay = Boolean(autoplay);
  player.autoplay = Boolean(autoplay);

  if (autoplay) {
    scheduleAutoplay(player, controller, url);
  } else {
    controller.autoplayCleanup?.();
    controller.autoplayCleanup = null;
  }

  player.src = {
    src: url,
    type: inferMediaType(url),
  };
}

export function clearUnifiedMediaSource(player) {
  if (!player) {
    return;
  }

  const controller = player.__unifiedMediaPlayer;
  controller?.autoplayCleanup?.();
  if (controller) {
    controller.autoplayCleanup = null;
    controller.onError = null;
  }

  try {
    player.pause();
  } catch {
    // 播放器尚未完成初始化时，暂停可能抛错；清理仍需继续。
  }

  try {
    player.provider?.destroy?.();
  } catch {
    // Vidstack 会在 source 清空时再次销毁 provider，重复销毁应保持幂等。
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
