import { ROUTES } from "./core/constants.js?v=auth-message-fix-20260705";
import { renderAppShell } from "./templates/app-shell.js?v=chat-result-scroll-20260816";
import { collectDom, dom } from "./core/dom.js?v=recent-plays-20260804";
import { normalizePlaylist, normalizeResolvedEpisode, normalizeSourceDetail } from "./core/normalizers.js?v=auth-message-fix-20260705";
import { mergeRecentPlay, normalizeRecentPlays } from "./core/recent-plays.js?v=recent-plays-20260804";
import { createSerialTaskQueue } from "./core/serial-task-queue.js?v=recent-plays-20260804";
import { state } from "./core/state.js?v=chat-result-scroll-20260816";
import { buildImportPath, createApiClient } from "./services/api-client.js?v=chat-result-scroll-20260816";
import { mountMascotChat } from "./features/mascot-chat.js?v=chat-result-scroll-20260816";
import { mountMascotInteractions } from "./features/mascot-interactions.js?v=chat-result-scroll-20260816";
import { mountSceneEffects } from "./features/scene-effects.js?v=immersive-stage-20260728";
import { mountUpdateAnnouncement } from "./features/update-announcement.js?v=announcement-db-20260805";
import {
  clearPlaybackCache,
  clearToken,
  restorePlaylist,
  restoreSourceDetail,
  saveCurrentEpisode,
  savePlaylist,
  saveSourceDetail,
  saveToken,
} from "./services/storage.js?v=auth-message-fix-20260705";
import {
  setLoginMessage,
  setPlayerSourceStatus,
  setSearchMessage,
  showLogin,
  showPlayerPage,
  showSearchPage,
} from "./views/ui-view.js?v=hls-buffer-120s-20260817";
import {
  animateRecentRemoval,
  renderRecentError,
  renderRecentLoading,
  renderRecentPlays,
  setRecentBusy,
  setRecentStatus,
  unlockRecent,
} from "./views/recent-view.js?v=recent-remove-motion-20260805";
import {
  renderSearchResults,
  resetSearchUi,
  setResultButtonsBusy,
  setSearchResultsBusy,
  unlockResultButtons,
} from "./views/search-view.js?v=search-pagination-20260728";
import {
  playEpisode as renderPlayback,
  refreshActiveEpisode,
  renderEpisodes,
  renderEpisodesLoading,
  renderPlayerSources,
  setPlaybackError,
  setPlaybackResolving,
  setSourceButtonsBusy,
} from "./views/player-view.js?v=hls-buffer-120s-20260817";

const apiRequest = createApiClient(() => state.token);
const pendingEpisodeResolves = new Map();
let activeEpisodeResolveController = null;
let searchController = null;
let activeSearchKey = "";
let selectionController = null;
let recentLoadSerial = 0;
let authSessionSerial = 0;
let recentClearGeneration = 0;
let recentClearPending = false;
let recentRemovalSerial = 0;
let updateAnnouncement = null;
let mascotChat = null;
const pendingRecentRemovalUrls = new Map();
const enqueueRecentMutation = createSerialTaskQueue();

function requestEpisodeResolve(playUrl, signal) {
  const pending = pendingEpisodeResolves.get(playUrl);
  if (pending && !pending.signal?.aborted) {
    return pending.promise;
  }
  pendingEpisodeResolves.delete(playUrl);

  const entry = { promise: null, signal };
  entry.promise = apiRequest(`/api/resolve?playUrl=${encodeURIComponent(playUrl)}`, { signal }).finally(() => {
    if (pendingEpisodeResolves.get(playUrl) === entry) {
      pendingEpisodeResolves.delete(playUrl);
    }
  });
  pendingEpisodeResolves.set(playUrl, entry);
  return entry.promise;
}

function setSearch(text, type) {
  setSearchMessage(dom, text, type);
}

function setSourceStatus(text, type) {
  setPlayerSourceStatus(dom, text, type);
}

function renderRecent() {
  renderRecentPlays(dom, state.recentPlays, selectRecentPlay, removeRecentPlay);
}

async function loadRecentPlays({ loading = state.recentPlays.length === 0 } = {}) {
  const requestSerial = recentLoadSerial + 1;
  recentLoadSerial = requestSerial;

  if (loading) {
    renderRecentLoading(dom);
  }

  try {
    const data = await apiRequest("/api/recent-plays");
    if (requestSerial !== recentLoadSerial) {
      return;
    }
    state.recentPlays = normalizeRecentPlays(data.items);
    renderRecent();
  } catch (error) {
    if (requestSerial !== recentLoadSerial) {
      return;
    }
    if (state.recentPlays.length > 0) {
      renderRecent();
      setRecentStatus(dom, error.message || "最近播放暂时没同步上", "warn");
    } else {
      renderRecentError(dom, error.message || "最近播放暂时没同步上");
    }
  }
}

function recordRecentPlay(index) {
  const episode = state.episodes[index];
  const detailUrl = String(state.sourceDetail?.detailUrl || "");
  const sessionToken = state.token;
  const sessionSerial = authSessionSerial;
  const clearGeneration = recentClearGeneration;

  if (!episode || !detailUrl || !sessionToken) {
    return;
  }

  const payload = {
    detailUrl,
    dramaName: state.dramaName,
    sourceId: state.currentSourceId,
    episodeIndex: index,
    episodeNumber: episode.number,
    episodeTitle: episode.title,
  };

  enqueueRecentMutation(async () => {
    if (
      state.token !== sessionToken ||
      authSessionSerial !== sessionSerial ||
      recentClearGeneration !== clearGeneration ||
      pendingRecentRemovalUrls.has(detailUrl)
    ) {
      return;
    }

    const data = await apiRequest("/api/recent-plays", {
      method: "PUT",
      body: payload,
    });

    if (
      state.token !== sessionToken ||
      authSessionSerial !== sessionSerial ||
      recentClearGeneration !== clearGeneration ||
      recentClearPending ||
      pendingRecentRemovalUrls.has(detailUrl) ||
      !data.item
    ) {
      return;
    }
    recentLoadSerial += 1;
    state.recentPlays = mergeRecentPlay(state.recentPlays, data.item);
    renderRecent();
  })
    .catch((error) => {
      if (state.token === sessionToken && authSessionSerial === sessionSerial && state.currentIndex === index) {
        setSourceStatus(`播放正常，最近记录同步失败：${error.message}`, "warn");
      }
    });
}

async function selectRecentPlay(item, activeRow) {
  let controller = null;
  setRecentBusy(dom, activeRow);
  setRecentStatus(dom, `正在接上 ${item.dramaName}…`);

  try {
    selectionController?.abort();
    controller = new AbortController();
    selectionController = controller;
    await importSource(item.detailUrl, item.sourceId, {
      autoplay: true,
      dramaName: item.dramaName,
      fromRecent: true,
      keepEpisodeIndex: item.episodeIndex,
      resetEpisode: false,
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name !== "AbortError") {
      setRecentStatus(dom, error.message || "续播失败", "warn");
    }
  } finally {
    if (selectionController === controller) {
      selectionController = null;
      unlockRecent(dom);
    }
  }
}

async function removeRecentPlay(item, activeRow) {
  const sessionToken = state.token;
  const sessionSerial = authSessionSerial;
  const removalId = recentRemovalSerial + 1;
  recentRemovalSerial = removalId;
  recentLoadSerial += 1;
  pendingRecentRemovalUrls.set(item.detailUrl, removalId);
  setRecentBusy(dom, activeRow);
  try {
    const completed = await enqueueRecentMutation(async () => {
      if (state.token !== sessionToken || authSessionSerial !== sessionSerial) {
        return false;
      }
      setRecentBusy(dom, activeRow);
      await apiRequest(`/api/recent-plays/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      return true;
    });

    if (!completed || state.token !== sessionToken || authSessionSerial !== sessionSerial) {
      return;
    }

    const renderedRow = Array.from(dom.recentList.querySelectorAll(".recent-item")).find(
      (row) => row.dataset.recentId === item.id,
    );
    await animateRecentRemoval(renderedRow || activeRow);

    if (state.token !== sessionToken || authSessionSerial !== sessionSerial) {
      return;
    }
    recentLoadSerial += 1;
    state.recentPlays = state.recentPlays.filter((current) => current.id !== item.id);
    renderRecent();
  } catch (error) {
    if (state.token === sessionToken && authSessionSerial === sessionSerial) {
      setRecentStatus(dom, error.message || "删除失败", "warn");
      unlockRecent(dom);
    }
  } finally {
    if (pendingRecentRemovalUrls.get(item.detailUrl) === removalId) {
      pendingRecentRemovalUrls.delete(item.detailUrl);
    }
  }
}

async function clearRecentPlays() {
  if (!window.confirm("清空所有设备同步的最近播放记录？")) {
    return;
  }

  const sessionToken = state.token;
  const sessionSerial = authSessionSerial;
  recentLoadSerial += 1;
  recentClearGeneration += 1;
  const clearGeneration = recentClearGeneration;
  recentClearPending = true;
  setRecentBusy(dom);
  try {
    const completed = await enqueueRecentMutation(async () => {
      if (state.token !== sessionToken || authSessionSerial !== sessionSerial) {
        return false;
      }
      setRecentBusy(dom);
      await apiRequest("/api/recent-plays", { method: "DELETE" });
      return true;
    });

    if (!completed || state.token !== sessionToken || authSessionSerial !== sessionSerial) {
      return;
    }
    recentLoadSerial += 1;
    state.recentPlays = [];
    renderRecent();
  } catch (error) {
    if (state.token === sessionToken && authSessionSerial === sessionSerial) {
      setRecentStatus(dom, error.message || "清空失败", "warn");
      unlockRecent(dom);
    }
  } finally {
    if (recentClearGeneration === clearGeneration) {
      recentClearPending = false;
    }
  }
}

function openSearchPage(options = {}) {
  if (options.stop !== false) {
    state.resolveSerial += 1;
    activeEpisodeResolveController?.abort();
    activeEpisodeResolveController = null;
  }
  showSearchPage(dom, options);
  void loadRecentPlays({ loading: state.recentPlays.length === 0 });
}

function persistCurrentPlaylist() {
  savePlaylist({
    dramaName: state.dramaName,
    sourceId: state.currentSourceId,
    episodePanelTitle: state.episodePanelTitle,
    episodeCountText: state.episodeCountText,
    lazyResolve: true,
    episodes: state.episodes,
  });
}

function markCurrentEpisode(index) {
  state.currentIndex = index;
  saveCurrentEpisode(index);
  refreshActiveEpisode(dom, state);
}

function renderSources() {
  renderPlayerSources(dom, state, switchSource, setSourceStatus);
}

function lockSourceListToHorizontalScroll(event) {
  if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) {
    return;
  }

  const nextScrollLeft = dom.playerSourceList.scrollLeft + event.deltaY;
  const maxScrollLeft = dom.playerSourceList.scrollWidth - dom.playerSourceList.clientWidth;

  if (maxScrollLeft <= 0) {
    return;
  }

  event.preventDefault();
  dom.playerSourceList.scrollLeft = Math.max(0, Math.min(nextScrollLeft, maxScrollLeft));
}

function scrollSourceListByKeyboard(event) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
    return;
  }

  event.preventDefault();
  const delta = event.key === "ArrowLeft" ? -180 : 180;
  dom.playerSourceList.scrollBy({ left: delta, behavior: "smooth" });
}

function hydratePlaylist(data, options = {}) {
  const playlist = normalizePlaylist(data);

  state.dramaName = playlist.dramaName;
  state.episodePanelTitle = playlist.episodePanelTitle;
  state.episodeCountText = playlist.episodeCountText;
  state.episodes = playlist.episodes;

  if (data.sourceId) {
    state.currentSourceId = String(data.sourceId);
  }

  if (options.resetEpisode) {
    state.currentIndex = 0;
    saveCurrentEpisode(0);
  }

  if (state.currentIndex >= state.episodes.length) {
    state.currentIndex = 0;
    saveCurrentEpisode(0);
  }

  if (options.persist !== false) {
    persistCurrentPlaylist();
  }
}

async function resolveEpisodeIfNeeded(index, requestSerial, signal) {
  const episode = state.episodes[index];

  if (!episode) {
    throw new Error("没有找到当前选集");
  }

  if (episode.url) {
    return episode;
  }

  if (!episode.playUrl) {
    throw new Error("本集缺少播放页地址");
  }

  const data = await requestEpisodeResolve(episode.playUrl, signal);

  if (requestSerial !== state.resolveSerial || state.episodes[index] !== episode) {
    return null;
  }

  const resolvedEpisode = normalizeResolvedEpisode(episode, data);
  resolvedEpisode.index = index;
  state.episodes[index] = resolvedEpisode;
  persistCurrentPlaylist();
  return resolvedEpisode;
}

async function playEpisode(index, shouldAutoplay) {
  const episode = state.episodes[index];

  if (!episode) {
    return;
  }

  const requestSerial = state.resolveSerial + 1;
  state.resolveSerial = requestSerial;
  activeEpisodeResolveController?.abort();
  const resolveController = new AbortController();
  activeEpisodeResolveController = resolveController;
  markCurrentEpisode(index);

  if (!episode.url) {
    setPlaybackResolving(dom, state, index);
    setSourceStatus("正在解析当前选集…");
  }

  try {
    const resolvedEpisode = await resolveEpisodeIfNeeded(index, requestSerial, resolveController.signal);

    if (!resolvedEpisode || requestSerial !== state.resolveSerial) {
      return;
    }

    renderPlayback(dom, state, saveCurrentEpisode, index, shouldAutoplay);
    setSourceStatus(episode.url ? "" : "已解析", episode.url ? "" : "ok");
    recordRecentPlay(index);
  } catch (error) {
    if (requestSerial !== state.resolveSerial) {
      return;
    }

    const message = error.message || "解析失败";
    setPlaybackError(dom, state, index, message);
    setSourceStatus(message, "warn");
  } finally {
    if (activeEpisodeResolveController === resolveController) {
      activeEpisodeResolveController = null;
    }
  }
}

function playPrev() {
  if (state.currentIndex > 0) {
    playEpisode(state.currentIndex - 1, true);
  }
}

function playNext() {
  if (state.currentIndex < state.episodes.length - 1) {
    playEpisode(state.currentIndex + 1, true);
  }
}

function isEditableTarget(target) {
  if (!(target instanceof Element)) {
    return false;
  }

  return Boolean(target.closest("input, textarea, select, [contenteditable=\"true\"], dialog[open]"));
}

function handlePlayerKeydown(event) {
  const targetNode = event.target instanceof Node ? event.target : null;

  if (
    dom.playerPanel.classList.contains("hidden") ||
    event.defaultPrevented ||
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    isEditableTarget(event.target) ||
    event.target === dom.player ||
    event.target === dom.webPlayer ||
    (targetNode && dom.playerSourceList.contains(targetNode))
  ) {
    return;
  }

  const actions = {
    ArrowLeft: playPrev,
    "[": playPrev,
    ArrowRight: playNext,
    "]": playNext,
    Home: () => playEpisode(0, true),
    End: () => playEpisode(Math.max(state.episodes.length - 1, 0), true),
  };
  const action = actions[event.key];

  if (!action || state.episodes.length === 0) {
    return;
  }

  event.preventDefault();
  action();
}

function openPlayer(options = {}) {
  renderEpisodes(dom, state, playEpisode);
  renderSources();
  showPlayerPage(dom, state.dramaName, { updateHash: options.updateHash !== false });
  playEpisode(state.currentIndex, Boolean(options.autoplay));
}

function applyPlaylist(data, options = {}) {
  hydratePlaylist(data, options);
  openPlayer(options);
}

async function login() {
  const token = dom.tokenInput.value.trim();

  if (!token) {
    setLoginMessage(dom, "先报暗号！", "warn");
    return;
  }

  authSessionSerial += 1;
  const sessionSerial = authSessionSerial;
  state.token = token;
  dom.loginButton.disabled = true;
  setLoginMessage(dom, "");

  try {
    const data = await apiRequest("/api/verify");
    if (authSessionSerial !== sessionSerial || state.token !== token) {
      return;
    }
    state.aiChatEnabled = Boolean(data.aiChatEnabled);
    saveToken(token);
    openSearchPage();
    updateAnnouncement?.showAfterAuth(data.announcement);
  } catch (error) {
    if (authSessionSerial !== sessionSerial || state.token !== token) {
      return;
    }
    state.token = "";
    clearToken();
    setLoginMessage(dom, error.message || "暗号错误, 拒绝接收！", "warn");
  } finally {
    dom.loginButton.disabled = false;
  }
}

function logout() {
  mascotChat?.reset();
  updateAnnouncement?.reset();
  authSessionSerial += 1;
  recentClearGeneration += 1;
  recentClearPending = false;
  pendingRecentRemovalUrls.clear();
  searchController?.abort();
  selectionController?.abort();
  activeEpisodeResolveController?.abort();
  activeEpisodeResolveController = null;
  searchController = null;
  selectionController = null;
  state.token = "";
  state.episodes = [];
  state.sourceDetail = null;
  state.currentSourceId = "";
  state.recentPlays = [];
  state.aiChatEnabled = false;
  state.resolveSerial += 1;
  recentLoadSerial += 1;
  clearToken();
  clearPlaybackCache();
  showLogin(dom);
}

async function searchDrama(options = {}) {
  const keyword = String(options.keyword || dom.searchInput.value).trim();
  const page = Number.isSafeInteger(options.page) && options.page > 0 ? options.page : 1;
  const pageUrl = String(options.url || "");
  const requestKey = `${keyword}\n${pageUrl}`;
  const isPageChange = Boolean(pageUrl);
  let controller = null;

  if (!keyword) {
    setSearch("片名、演员都可以哦！", "warn");
    return;
  }

  if (searchController && activeSearchKey === requestKey) {
    return;
  }

  if (isPageChange) {
    dom.searchInput.value = keyword;
  }

  dom.searchButton.disabled = true;
  setSearch(isPageChange ? `正在捞第 ${page} 页…` : "正在片库里翻箱倒柜…");
  if (isPageChange) {
    setSearchResultsBusy(dom, true);
  } else {
    dom.searchResults.classList.add("hidden");
  }

  try {
    searchController?.abort();
    controller = new AbortController();
    searchController = controller;
    activeSearchKey = requestKey;
    const params = new URLSearchParams({ wd: keyword });
    if (pageUrl) {
      params.set("page", String(page));
      params.set("pageUrl", pageUrl);
    }
    const data = await apiRequest(`/api/search?${params.toString()}`, { signal: controller.signal });
    renderSearchResults(
      dom,
      data.results || [],
      data.pagination || {},
      selectSearchResult,
      (target) => searchDrama({ keyword, ...target }),
      setSearch,
    );
  } catch (error) {
    if (error.name === "AbortError") {
      return;
    }
    setSearch(error.message || "搜索失败", "warn");
  } finally {
    if (searchController === controller) {
      searchController = null;
      activeSearchKey = "";
      dom.searchButton.disabled = false;
      setSearchResultsBusy(dom, false);
    }
  }
}

async function selectSearchResult(item, activeButton) {
  let controller = null;
  setSearch(`正在解析 ${item.title || "选中结果"} 播放源…`);
  setResultButtonsBusy(activeButton);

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
    if (error.name === "AbortError") {
      return;
    }
    setSearch(error.message || "详情解析失败", "warn");
  } finally {
    if (selectionController === controller) {
      selectionController = null;
    }

    if (selectionController === null && dom.playerPanel.classList.contains("hidden")) {
      unlockResultButtons();
    }
  }
}

async function switchSource(sourceId, activeButton) {
  if (!state.sourceDetail || !state.sourceDetail.detailUrl) {
    setSourceStatus("缺少播放源信息，请返回搜索重新选择", "warn");
    return;
  }

  if (String(sourceId) === String(state.currentSourceId)) {
    return;
  }

  const currentEpisode = state.currentIndex;
  state.resolveSerial += 1;
  activeEpisodeResolveController?.abort();
  activeEpisodeResolveController = null;
  setSourceButtonsBusy(activeButton);
  renderEpisodesLoading(dom, "正在加载新播放源选集…");
  setSourceStatus("正在切换播放源，会保留当前集数…");

  try {
    await importSource(state.sourceDetail.detailUrl, sourceId, {
      resetEpisode: false,
      autoplay: true,
      dramaName: state.dramaName,
      keepEpisodeIndex: currentEpisode,
      sourceDetail: state.sourceDetail,
      fromPlayer: true,
    });
  } catch (error) {
    setSourceStatus(error.message || "切换失败", "warn");
    renderEpisodes(dom, state, playEpisode);
    renderSources();
  }
}

async function importSource(detailUrl, sourceId, options = {}) {
  const savedDetail = state.sourceDetail?.detailUrl === detailUrl ? state.sourceDetail : null;
  const sourceDetail = normalizeSourceDetail(options.sourceDetail || savedDetail, state.dramaName);
  const requestedDramaName = options.dramaName || sourceDetail?.dramaName || "";
  if (sourceDetail) {
    state.sourceDetail = sourceDetail;
    saveSourceDetail(sourceDetail);
  }

  if (options.fromPlayer) {
    setSourceStatus("正在载入播放源目录…");
  } else if (options.fromRecent) {
    setRecentStatus(dom, "正在载入选集…");
  } else {
    setSearch("正在解析详情与播放源目录，不会预解析全集…");
  }

  try {
    const data = await apiRequest(buildImportPath(detailUrl, sourceId, requestedDramaName), {
      signal: options.signal,
    });

    const importedSourceDetail = normalizeSourceDetail(data, data.dramaName);
    if (importedSourceDetail) {
      state.sourceDetail = importedSourceDetail;
      saveSourceDetail(importedSourceDetail);
    }

    state.currentSourceId = String(data.sourceId || sourceId);

    if (Number.isInteger(options.keepEpisodeIndex)) {
      state.currentIndex = Math.min(options.keepEpisodeIndex, Math.max((data.episodes || []).length - 1, 0));
      saveCurrentEpisode(state.currentIndex);
    }

    applyPlaylist(data, {
      resetEpisode: Boolean(options.resetEpisode),
      autoplay: options.autoplay !== false,
    });

    if (options.fromPlayer) {
      setSourceStatus("已切换，正在解析当前集…", "ok");
    } else if (options.fromRecent) {
      setRecentStatus(dom, "已接上，正在播放", "ok");
    } else {
      setSearch(`已载入 ${data.dramaName} ${data.episodeCountText || ""}，正在解析当前集…`, "ok");
    }
  } catch (error) {
    if (options.fromPlayer) {
      setSourceStatus(error.message || "切换失败", "warn");
    } else if (options.fromRecent) {
      setRecentStatus(dom, error.message || "续播失败", "warn");
    } else {
      setSearch(error.message || "导入失败", "warn");
    }
    throw error;
  }
}

function routeToCurrentHash({ updateHash = false } = {}) {
  if (window.location.hash === ROUTES.play && state.episodes.length > 0) {
    openPlayer({ updateHash, autoplay: false });
    return;
  }

  openSearchPage({ updateHash: window.location.hash !== ROUTES.search, stop: true });
}

async function boot() {
  if (!state.token) {
    showLogin(dom);
    return;
  }

  const sessionToken = state.token;
  const sessionSerial = authSessionSerial;

  try {
    const data = await apiRequest("/api/verify");
    if (authSessionSerial !== sessionSerial || state.token !== sessionToken) {
      return;
    }
    state.sourceDetail = restoreSourceDetail(state.dramaName);
    state.aiChatEnabled = Boolean(data.aiChatEnabled);
    const savedPlaylist = restorePlaylist();

    if (savedPlaylist && savedPlaylist.episodes.length > 0) {
      hydratePlaylist(savedPlaylist, { persist: false });
    }

    routeToCurrentHash();
    updateAnnouncement?.showAfterAuth(data.announcement);
  } catch {
    if (authSessionSerial !== sessionSerial || state.token !== sessionToken) {
      return;
    }
    state.token = "";
    clearToken();
    showLogin(dom);
  }
}

export function mountApp() {
  renderAppShell();
  updateAnnouncement = mountUpdateAnnouncement(document);
  collectDom(document);
  mascotChat = mountMascotChat({
    root: document,
    apiRequest,
    canOpen: () => Boolean(state.token),
  });
  mountMascotInteractions(document);
  mountSceneEffects(document);
  document.addEventListener("mascot:chat-request", (event) => {
    if (!state.token || !state.aiChatEnabled) {
      return;
    }
    mascotChat.open(event.detail?.mascot);
  });
  // 角色对话框的搜片结果已有详情地址，直接导入播放源。
  document.addEventListener("play:request", (event) => {
    const detailUrl = String(event.detail?.detailUrl || "").trim();
    const title = String(event.detail?.title || "").trim();
    if (!state.token || !detailUrl) {
      return;
    }
    void selectSearchResult({ detailUrl, title });
  });
  dom.playerSourceList.addEventListener("wheel", lockSourceListToHorizontalScroll, { passive: false });
  dom.playerSourceList.addEventListener("keydown", scrollSourceListByKeyboard);
  dom.loginButton.addEventListener("click", login);
  dom.logoutButton.addEventListener("click", logout);
  dom.backSearchButton.addEventListener("click", () => openSearchPage());
  dom.prevButton.addEventListener("click", playPrev);
  dom.nextButton.addEventListener("click", playNext);
  window.addEventListener("keydown", handlePlayerKeydown);
  dom.searchButton.addEventListener("click", () => searchDrama());
  dom.retryRecentButton.addEventListener("click", () => loadRecentPlays());
  dom.clearRecentButton.addEventListener("click", clearRecentPlays);
  dom.clearSearchButton.addEventListener("click", () => {
    searchController?.abort();
    dom.searchInput.value = "";
    resetSearchUi(dom, setSearch);
  });
  dom.tokenInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      login();
    }
  });
  dom.searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      searchDrama();
    }
  });
  window.addEventListener("hashchange", () => {
    if (!state.token) {
      return;
    }

    routeToCurrentHash({ updateHash: false });
  });

  boot();
}
