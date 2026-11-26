import { PAGE_COPY, STORAGE_KEYS } from "./constants.js?v=auth-message-fix-20260705";

function safeReadStorage(key, fallback = "") {
  try {
    return globalThis.localStorage?.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

const storedEpisode = Number(safeReadStorage(STORAGE_KEYS.currentEpisode, "0"));

export const state = {
  token: safeReadStorage(STORAGE_KEYS.token, ""),
  dramaName: PAGE_COPY.loginTitle,
  episodePanelTitle: "选集",
  episodeCountText: "0 集",
  episodes: [],
  currentIndex: Number.isInteger(storedEpisode) && storedEpisode >= 0 ? storedEpisode : 0,
  sourceDetail: null,
  currentSourceId: "",
  recentPlays: [],
  watchlist: [],
  resolveSerial: 0,
  aiChatEnabled: false,
};
