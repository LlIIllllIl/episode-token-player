import { STORAGE_KEYS } from "../core/constants.js?v=auth-message-fix-20260705";
import { normalizePlaylist, normalizeSourceDetail } from "../core/normalizers.js?v=vod-only-20261024";

export function saveToken(token) {
  localStorage.setItem(STORAGE_KEYS.token, token);
}

export function clearToken() {
  localStorage.removeItem(STORAGE_KEYS.token);
}

export function saveCurrentEpisode(index) {
  localStorage.setItem(STORAGE_KEYS.currentEpisode, String(index));
}

export function clearCurrentEpisode() {
  localStorage.removeItem(STORAGE_KEYS.currentEpisode);
}

export function savePlaylist(playlist) {
  localStorage.setItem(STORAGE_KEYS.playlist, JSON.stringify(playlist));
}

export function restorePlaylist() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.playlist);
    return raw ? normalizePlaylist(JSON.parse(raw)) : null;
  } catch {
    localStorage.removeItem(STORAGE_KEYS.playlist);
    return null;
  }
}

export function saveSourceDetail(detail) {
  if (!detail) {
    localStorage.removeItem(STORAGE_KEYS.sourceDetail);
    return;
  }

  localStorage.setItem(STORAGE_KEYS.sourceDetail, JSON.stringify(detail));
}

export function restoreSourceDetail(fallbackDramaName) {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.sourceDetail);
    return raw ? normalizeSourceDetail(JSON.parse(raw), fallbackDramaName) : null;
  } catch {
    localStorage.removeItem(STORAGE_KEYS.sourceDetail);
    return null;
  }
}

export function clearPlaybackCache() {
  clearCurrentEpisode();
  localStorage.removeItem(STORAGE_KEYS.playlist);
  localStorage.removeItem(STORAGE_KEYS.sourceDetail);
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
