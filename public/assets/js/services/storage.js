import { STORAGE_KEYS } from "../core/constants.js?v=auth-message-fix-20260705";
import { normalizePlaylist, normalizeSourceDetail } from "../core/normalizers.js?v=vod-only-20261024";

function safeSetItem(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 移动端隐私模式或存储配额已满时降级为内存运行，不阻断播放和鉴权。
  }
}

function safeRemoveItem(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // 忽略存储不可用异常。
  }
}

export function saveToken(token) {
  safeSetItem(STORAGE_KEYS.token, token);
}

export function clearToken() {
  safeRemoveItem(STORAGE_KEYS.token);
}

export function saveCurrentEpisode(index) {
  safeSetItem(STORAGE_KEYS.currentEpisode, String(index));
}

export function clearCurrentEpisode() {
  safeRemoveItem(STORAGE_KEYS.currentEpisode);
}

export function savePlaylist(playlist) {
  try {
    localStorage.setItem(STORAGE_KEYS.playlist, JSON.stringify(playlist));
  } catch {
    // 长选集列表超限时避免抛错中断播放。
  }
}

export function restorePlaylist() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.playlist);
    return raw ? normalizePlaylist(JSON.parse(raw)) : null;
  } catch {
    safeRemoveItem(STORAGE_KEYS.playlist);
    return null;
  }
}

export function saveSourceDetail(detail) {
  if (!detail) {
    safeRemoveItem(STORAGE_KEYS.sourceDetail);
    return;
  }

  try {
    localStorage.setItem(STORAGE_KEYS.sourceDetail, JSON.stringify(detail));
  } catch {
    // 存储不可用时仅依赖内存中的 sourceDetail。
  }
}

export function restoreSourceDetail(fallbackDramaName) {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.sourceDetail);
    return raw ? normalizeSourceDetail(JSON.parse(raw), fallbackDramaName) : null;
  } catch {
    safeRemoveItem(STORAGE_KEYS.sourceDetail);
    return null;
  }
}

export function clearPlaybackCache() {
  clearCurrentEpisode();
  safeRemoveItem(STORAGE_KEYS.playlist);
  safeRemoveItem(STORAGE_KEYS.sourceDetail);
}

export function saveVolume(volume) {
  if (typeof volume === "number" && volume >= 0 && volume <= 1) {
    try {
      localStorage.setItem(STORAGE_KEYS.volume, String(volume));
    } catch {
      // 隐私模式或存储配额不足不能打断播放。
    }
  }
}

export function restoreVolume() {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.volume);
    if (saved === null) {
      return null;
    }
    const volume = Number(saved);
    return Number.isFinite(volume) && volume >= 0 && volume <= 1 ? volume : null;
  } catch {
    return null;
  }
}

export function saveMuted(muted) {
  try {
    localStorage.setItem(STORAGE_KEYS.muted, muted ? "1" : "0");
  } catch {
    // 存储不可用时仍保留当前播放器中的设置。
  }
}

export function restoreMuted() {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.muted);
    return saved === "1";
  } catch {
    return false;
  }
}
