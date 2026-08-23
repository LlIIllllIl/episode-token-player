import { PAGE_COPY, STORAGE_KEYS } from "./constants.js?v=auth-message-fix-20260705";

export const state = {
  token: localStorage.getItem(STORAGE_KEYS.token) || "",
  dramaName: PAGE_COPY.loginTitle,
  episodePanelTitle: "选集",
  episodeCountText: "0 集",
  episodes: [],
  currentIndex: Number(localStorage.getItem(STORAGE_KEYS.currentEpisode) || 0),
  sourceDetail: null,
  currentSourceId: "",
  recentPlays: [],
  watchlist: [],
  resolveSerial: 0,
  aiChatEnabled: false,
};
