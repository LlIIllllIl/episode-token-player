import { ROUTES } from "./core/constants.js?v=auth-message-fix-20260705";
import { renderAppShell } from "./templates/app-shell.js?v=vod-source-manager-20260828";
import { collectDom, dom } from "./core/dom.js?v=library-drawer-20260823";
import { resolveEpisodePlayback } from "./core/episode-resolution.js?v=force-episode-resolve-20260828";
import { normalizePlaylist, normalizeSourceDetail } from "./core/normalizers.js?v=auth-message-fix-20260705";
import {
  findDyttCloudFallback,
  findMatchingEpisodeIndex,
} from "./core/playback-fallback.js?v=player-recovery-20260828";
import { mergeRecentPlay, normalizeRecentPlays } from "./core/recent-plays.js?v=library-layout-20260823";
import {
  canonicalWatchlistUrl,
  findWatchlistItem,
  mergeWatchlistItem,
  normalizeWatchlistItems,
} from "./core/watchlist.js?v=library-layout-20260823";
import { createSerialTaskQueue } from "./core/serial-task-queue.js?v=recent-plays-20260804";
import { state } from "./core/state.js?v=watchlist-20260823";
import { buildImportPath, createApiClient } from "./services/api-client.js?v=chat-result-scroll-20260816";
import { mountMascotChat } from "./features/mascot-chat.js?v=chat-image-upload-20260904";
import { mountLibraryDrawer } from "./features/library-drawer.js?v=library-lazy-load-20260828";
import { mountVodSourceDrawer } from "./features/vod-source-drawer.js?v=vod-source-manager-20260828";
import { mountMascotInteractions } from "./features/mascot-interactions.js?v=chat-result-scroll-20260816";
import { mountSceneEffects } from "./features/scene-effects.js?v=scene-pause-on-playback-20260901";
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
} from "./views/ui-view.js?v=lazy-player-frontflush-20260901";
import {
  animateRecentRemoval,
  renderRecentError,
  renderRecentLoading,
  renderRecentPlays,
  setRecentBusy,
  setRecentStatus,
  unlockRecent,
} from "./views/recent-view.js?v=library-layout-20260823";
import {
  renderSearchResults,
  resetSearchUi,
  setResultButtonsBusy,
  setSearchResultsBusy,
  unlockResultButtons,
} from "./views/search-view.js?v=watchlist-20260823";
import {
  animateWatchlistRemoval,
  renderWatchlistError,
  renderWatchlistItems,
  renderWatchlistLoading,
  renderWatchlistToggle,
  setWatchlistBusy,
  setWatchlistStatus,
  unlockWatchlist,
} from "./views/watchlist-view.js?v=library-layout-20260823";
import {
  mountEpisodeControls,
  playEpisode as renderPlayback,
  refreshActiveEpisode,
  renderEpisodes,
  renderEpisodesLoading,
  renderPlayerSources,
  setPlaybackError,
  setPlaybackResolving,
  setSourceButtonsBusy,
} from "./views/player-view.js?v=episode-autoplay-20260901";

const apiRequest = createApiClient(() => state.token);
const pendingEpisodeResolves = new Map();
let activeEpisodeResolveController = null;
let activeSourceSwitchController = null;
let sourceSwitchSerial = 0;
let activePlaybackFallbackKey = "";
// 已因“自然播完”推进过的媒体源，用于吞掉同一集重复派发的 ended。
// 不能记集号：playEpisode 会同步改 state.currentIndex，第二次 ended 读到的已是新集。
let endedAdvancedSrc = null;
let searchController = null;
let activeSearchKey = "";
let selectionController = null;
let recentLoadSerial = 0;
let watchlistLoadSerial = 0;
let authSessionSerial = 0;
let recentClearGeneration = 0;
let recentClearPending = false;
let recentRemovalSerial = 0;
let watchlistRemovalSerial = 0;
let watchlistClearGeneration = 0;
let watchlistClearPending = false;
let activeLibraryTab = "recent";
let libraryTabSelectedByUser = false;
let recentLibraryLoadSettled = false;
let watchlistLibraryLoadSettled = false;
let initialLibraryTabResolved = false;
let updateAnnouncement = null;
let mascotChat = null;
let libraryDrawer = null;
let vodSourceDrawer = null;
const pendingRecentRemovalUrls = new Map();
const pendingWatchlistRemovalUrls = new Map();
const enqueueRecentMutation = createSerialTaskQueue();
// 待看写入独立排队，避免收藏操作拖慢播放进度同步。
const enqueueWatchlistMutation = createSerialTaskQueue();
const LIBRARY_TABS = ["recent", "watchlist"];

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

function syncLibraryTabs({ preferPopulated = false } = {}) {
  if (
    preferPopulated
    && !libraryTabSelectedByUser
    && initialLibraryTabResolved
    && state.recentPlays.length > 0
  ) {
    activeLibraryTab = "recent";
  }

  if (
    preferPopulated
    && !libraryTabSelectedByUser
    && !initialLibraryTabResolved
    && recentLibraryLoadSettled
    && watchlistLibraryLoadSettled
  ) {
    activeLibraryTab = state.recentPlays.length > 0 || state.watchlist.length === 0
      ? "recent"
      : "watchlist";
    initialLibraryTabResolved = true;
  }

  const recentActive = activeLibraryTab === "recent";
  const libraryTotal = state.recentPlays.length + state.watchlist.length;
  dom.recentCount.textContent = String(state.recentPlays.length);
  dom.watchlistCount.textContent = String(state.watchlist.length);
  dom.openLibraryButton.setAttribute(
    "aria-label",
    libraryTotal > 0
      ? `打开我的片单，继续观看 ${state.recentPlays.length} 部，待看 ${state.watchlist.length} 部`
      : "打开我的片单",
  );
  dom.recentTab.classList.toggle("is-active", recentActive);
  dom.recentTab.setAttribute("aria-selected", String(recentActive));
  dom.recentTab.tabIndex = recentActive ? 0 : -1;
  dom.recentSection.classList.toggle("is-tab-hidden", !recentActive);
  dom.recentSection.setAttribute("aria-hidden", String(!recentActive));
  dom.watchlistTab.classList.toggle("is-active", !recentActive);
  dom.watchlistTab.setAttribute("aria-selected", String(!recentActive));
  dom.watchlistTab.tabIndex = recentActive ? -1 : 0;
  dom.watchlistSection.classList.toggle("is-tab-hidden", recentActive);
  dom.watchlistSection.setAttribute("aria-hidden", String(recentActive));
}

function setLibraryTab(tab, { userInitiated = false, focus = false } = {}) {
  activeLibraryTab = tab === "watchlist" ? "watchlist" : "recent";
  libraryTabSelectedByUser ||= userInitiated;
  syncLibraryTabs();

  if (focus) {
    (activeLibraryTab === "recent" ? dom.recentTab : dom.watchlistTab).focus();
  }
}

function handleLibraryTabKeydown(event) {
  const currentIndex = LIBRARY_TABS.indexOf(activeLibraryTab);
  let nextIndex = currentIndex;

  if (event.key === "ArrowLeft") {
    nextIndex = (currentIndex - 1 + LIBRARY_TABS.length) % LIBRARY_TABS.length;
  } else if (event.key === "ArrowRight") {
    nextIndex = (currentIndex + 1) % LIBRARY_TABS.length;
  } else if (event.key === "Home") {
    nextIndex = 0;
  } else if (event.key === "End") {
    nextIndex = LIBRARY_TABS.length - 1;
  } else {
    return;
  }

  event.preventDefault();
  setLibraryTab(LIBRARY_TABS[nextIndex], { userInitiated: true, focus: true });
}

function renderRecent() {
  renderRecentPlays(dom, state.recentPlays, selectRecentPlay, removeRecentPlay);
  syncLibraryTabs({ preferPopulated: true });
}

function getWatchlistCandidate(item = {}) {
  return {
    detailUrl: String(item.detailUrl || state.sourceDetail?.detailUrl || "").trim(),
    dramaName: String(item.dramaName || item.title || state.dramaName || "").trim(),
    cover: String(item.cover || "").trim(),
    remark: String(item.remark || "").trim(),
    meta: String(item.meta || "").trim(),
    actors: String(item.actors || "").trim(),
  };
}

function isWatchlisted(detailUrl) {
  return Boolean(findWatchlistItem(state.watchlist, detailUrl));
}

function renderPlayerWatchlistButton() {
  const detailUrl = String(state.sourceDetail?.detailUrl || "").trim();
  const button = dom.watchlistButton;
  button.classList.toggle("hidden", !detailUrl);
  if (!detailUrl) {
    return;
  }
  renderWatchlistToggle(button, isWatchlisted(detailUrl), button.dataset.watchlistBusy === "true");
}

function refreshWatchlistButtons() {
  document.querySelectorAll(".result-watchlist-toggle").forEach((button) => {
    renderWatchlistToggle(
      button,
      isWatchlisted(button.dataset.watchlistUrl),
      button.dataset.watchlistBusy === "true",
    );
  });
  renderPlayerWatchlistButton();
}

function renderWatchlist() {
  renderWatchlistItems(dom, state.watchlist, selectWatchlistItem, removeWatchlistItem);
  syncLibraryTabs({ preferPopulated: true });
  refreshWatchlistButtons();
}

async function loadWatchlist({ loading = state.watchlist.length === 0 } = {}) {
  const requestSerial = watchlistLoadSerial + 1;
  watchlistLoadSerial = requestSerial;
  const sessionToken = state.token;
  const sessionSerial = authSessionSerial;

  if (loading) {
    renderWatchlistLoading(dom);
    syncLibraryTabs();
  }

  try {
    const data = await apiRequest("/api/watchlist");
    if (
      requestSerial !== watchlistLoadSerial
      || state.token !== sessionToken
      || authSessionSerial !== sessionSerial
    ) {
      return;
    }
    state.watchlist = normalizeWatchlistItems(data.items);
    watchlistLibraryLoadSettled = true;
    renderWatchlist();
  } catch (error) {
    if (
      requestSerial !== watchlistLoadSerial
      || state.token !== sessionToken
      || authSessionSerial !== sessionSerial
    ) {
      return;
    }
    if (state.watchlist.length > 0) {
      watchlistLibraryLoadSettled = true;
      renderWatchlist();
      setWatchlistStatus(dom, error.message || "待看清单暂时没同步上", "warn");
    } else {
      watchlistLibraryLoadSettled = true;
      renderWatchlistError(dom, error.message || "待看清单暂时没同步上");
      syncLibraryTabs({ preferPopulated: true });
    }
  }
}

async function toggleWatchlist(item, activeButton = null) {
  const candidate = getWatchlistCandidate(item);
  const detailUrl = canonicalWatchlistUrl(candidate.detailUrl);
  const button = activeButton || dom.watchlistButton;
  const sessionToken = state.token;
  const sessionSerial = authSessionSerial;

  if (!detailUrl || !candidate.dramaName || !sessionToken || !button) {
    return;
  }

  button.dataset.watchlistBusy = "true";
  renderWatchlistToggle(button, isWatchlisted(detailUrl), true);

  try {
    const result = await enqueueWatchlistMutation(async () => {
      if (
        state.token !== sessionToken
        || authSessionSerial !== sessionSerial
        || watchlistClearPending
        || pendingWatchlistRemovalUrls.has(detailUrl)
      ) {
        return null;
      }

      const existing = findWatchlistItem(state.watchlist, detailUrl);
      if (existing) {
        await apiRequest(`/api/watchlist/${encodeURIComponent(existing.id)}`, { method: "DELETE" });
        return { removed: true };
      }

      const data = await apiRequest("/api/watchlist", {
        method: "PUT",
        body: { ...candidate, detailUrl },
      });
      if (!data.item) {
        throw new Error("待看响应缺少条目");
      }
      return { removed: false, item: data.item };
    });

    if (
      !result
      || state.token !== sessionToken
      || authSessionSerial !== sessionSerial
    ) {
      return;
    }

    watchlistLoadSerial += 1;
    if (result.removed) {
      state.watchlist = state.watchlist.filter((current) => current.detailUrl !== detailUrl);
    } else if (result.item) {
      state.watchlist = mergeWatchlistItem(state.watchlist, result.item);
    }
    renderWatchlist();
    const message = result.removed ? "已移出待看" : "已加入待看";
    if (button === dom.watchlistButton) {
      setSourceStatus(message, "ok");
    } else {
      setSearch(message, "ok");
    }
  } catch (error) {
    if (state.token === sessionToken && authSessionSerial === sessionSerial) {
      if (button === dom.watchlistButton) {
        setSourceStatus(error.message || "待看操作失败", "warn");
      } else {
        setSearch(error.message || "待看操作失败", "warn");
      }
    }
  } finally {
    if (state.token === sessionToken && authSessionSerial === sessionSerial) {
      delete button.dataset.watchlistBusy;
      renderWatchlistToggle(button, isWatchlisted(detailUrl), false);
    }
  }
}

async function selectWatchlistItem(item, activeRow) {
  let controller = null;
  setWatchlistBusy(dom, activeRow);
  setWatchlistStatus(dom, `正在打开 ${item.dramaName}…`);
  libraryDrawer?.close({ restoreFocus: false, immediate: true });

  try {
    selectionController?.abort();
    controller = new AbortController();
    selectionController = controller;
    await importSource(item.detailUrl, "", {
      autoplay: true,
      dramaName: item.dramaName,
      fromWatchlist: true,
      resetEpisode: true,
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name !== "AbortError") {
      setWatchlistStatus(dom, error.message || "打开待看失败", "warn");
    }
  } finally {
    if (selectionController === controller) {
      selectionController = null;
      unlockWatchlist(dom);
    }
  }
}

async function removeWatchlistItem(item, activeRow) {
  const sessionToken = state.token;
  const sessionSerial = authSessionSerial;
  const removalId = watchlistRemovalSerial + 1;
  watchlistRemovalSerial = removalId;
  watchlistLoadSerial += 1;
  pendingWatchlistRemovalUrls.set(item.detailUrl, removalId);
  setWatchlistBusy(dom, activeRow);

  try {
    const completed = await enqueueWatchlistMutation(async () => {
      if (state.token !== sessionToken || authSessionSerial !== sessionSerial) {
        return false;
      }
      await apiRequest(`/api/watchlist/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      return true;
    });

    if (!completed || state.token !== sessionToken || authSessionSerial !== sessionSerial) {
      return;
    }

    await animateWatchlistRemoval(activeRow);
    if (state.token !== sessionToken || authSessionSerial !== sessionSerial) {
      return;
    }
    watchlistLoadSerial += 1;
    state.watchlist = state.watchlist.filter((current) => current.id !== item.id);
    renderWatchlist();
  } catch (error) {
    if (state.token === sessionToken && authSessionSerial === sessionSerial) {
      setWatchlistStatus(dom, error.message || "移除失败", "warn");
      unlockWatchlist(dom);
    }
  } finally {
    if (pendingWatchlistRemovalUrls.get(item.detailUrl) === removalId) {
      pendingWatchlistRemovalUrls.delete(item.detailUrl);
    }
  }
}

async function clearWatchlist() {
  if (!window.confirm("清空所有设备同步的待看清单？")) {
    return;
  }

  const sessionToken = state.token;
  const sessionSerial = authSessionSerial;
  watchlistLoadSerial += 1;
  watchlistClearGeneration += 1;
  const clearGeneration = watchlistClearGeneration;
  watchlistClearPending = true;
  setWatchlistBusy(dom);

  try {
    const completed = await enqueueWatchlistMutation(async () => {
      if (state.token !== sessionToken || authSessionSerial !== sessionSerial) {
        return false;
      }
      await apiRequest("/api/watchlist", { method: "DELETE" });
      return true;
    });

    if (!completed || state.token !== sessionToken || authSessionSerial !== sessionSerial) {
      return;
    }
    watchlistLoadSerial += 1;
    state.watchlist = [];
    renderWatchlist();
  } catch (error) {
    if (state.token === sessionToken && authSessionSerial === sessionSerial) {
      setWatchlistStatus(dom, error.message || "清空失败", "warn");
      unlockWatchlist(dom);
    }
  } finally {
    if (watchlistClearGeneration === clearGeneration) {
      watchlistClearPending = false;
    }
  }
}

async function loadRecentPlays({ loading = state.recentPlays.length === 0 } = {}) {
  const requestSerial = recentLoadSerial + 1;
  recentLoadSerial = requestSerial;

  if (loading) {
    renderRecentLoading(dom);
    syncLibraryTabs();
  }

  try {
    const data = await apiRequest("/api/recent-plays");
    if (requestSerial !== recentLoadSerial) {
      return;
    }
    state.recentPlays = normalizeRecentPlays(data.items);
    recentLibraryLoadSettled = true;
    renderRecent();
  } catch (error) {
    if (requestSerial !== recentLoadSerial) {
      return;
    }
    if (state.recentPlays.length > 0) {
      recentLibraryLoadSettled = true;
      renderRecent();
      setRecentStatus(dom, error.message || "最近播放暂时没同步上", "warn");
    } else {
      recentLibraryLoadSettled = true;
      renderRecentError(dom, error.message || "最近播放暂时没同步上");
      syncLibraryTabs({ preferPopulated: true });
    }
  }
}

function loadLibraryOnOpen() {
  void loadWatchlist({ loading: state.watchlist.length === 0 });
  void loadRecentPlays({ loading: state.recentPlays.length === 0 });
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
  libraryDrawer?.close({ restoreFocus: false, immediate: true });

  try {
    selectionController?.abort();
    controller = new AbortController();
    selectionController = controller;
    await importSource(item.detailUrl, item.sourceId, {
      autoplay: true,
      dramaName: item.dramaName,
      fromRecent: true,
      // importSource 只认 keepEpisode 对象（与 switchSource 同形），按集号匹配、
      // 找不到再退回索引。此前误传 keepEpisodeIndex 无人读取，currentIndex 原样
      // 保留上一部剧的值，续播变成「从上一部停下的那一集开始」。
      keepEpisode: {
        index: item.episodeIndex,
        number: item.episodeNumber,
        title: item.episodeTitle,
      },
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
  libraryDrawer?.close({ restoreFocus: false, immediate: true });
  vodSourceDrawer?.close({ restoreFocus: false, immediate: true });
  if (options.stop !== false) {
    state.resolveSerial += 1;
    activeEpisodeResolveController?.abort();
    activeEpisodeResolveController = null;
  }
  showSearchPage(dom, options);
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
  const result = await resolveEpisodePlayback(
    episode,
    (playUrl) => requestEpisodeResolve(playUrl, signal),
  );

  if (!result.didResolve) {
    return result.episode;
  }

  if (requestSerial !== state.resolveSerial || state.episodes[index] !== episode) {
    return null;
  }

  const resolvedEpisode = result.episode;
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

  activePlaybackFallbackKey = "";
  endedAdvancedSrc = null;

  const requestSerial = state.resolveSerial + 1;
  state.resolveSerial = requestSerial;
  activeEpisodeResolveController?.abort();
  const resolveController = new AbortController();
  activeEpisodeResolveController = resolveController;
  markCurrentEpisode(index);
  const shouldResolve = Boolean(episode.playUrl);

  if (shouldResolve) {
    setPlaybackResolving(dom, state, index);
    setSourceStatus("正在解析当前选集…");
  }

  try {
    const resolvedEpisode = await resolveEpisodeIfNeeded(index, requestSerial, resolveController.signal);

    if (!resolvedEpisode || requestSerial !== state.resolveSerial) {
      return;
    }

    renderPlayback(dom, state, saveCurrentEpisode, index, shouldAutoplay, handlePlaybackError);
    setSourceStatus(shouldResolve ? "已解析" : "", shouldResolve ? "ok" : "");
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

function playEpisodeByOffset(offset) {
  const target = state.currentIndex + offset;
  if (target < 0 || target >= state.episodes.length) {
    return;
  }

  void playEpisode(target, true);
}

// 连播只认自然播完。播放失败不在这里处理——handlePlaybackError 已负责换源兜底，
// 再叠加自动跳集会掩盖真实故障，整源挂掉时还会连环跳过所有选集。
function handlePlaybackEnded() {
  // 换源后 media-player 上的 duration/currentTime 会停在旧值（实测卡在 0.0196s），
  // 而底层 <video> 是准的。读错对象会让守卫恒真，第二次 ended 直接多跳一集。
  const media = dom.player.provider?.video ?? dom.player;
  const duration = Number(media.duration);
  const currentTime = Number(media.currentTime);

  // seek 恢复会重挂 source，个别情况下也会冒出 ended；只有确实播到尾部才推进。
  if (!Number.isFinite(duration) || duration <= 0) {
    return;
  }
  if (!Number.isFinite(currentTime) || currentTime < duration - 1.5) {
    return;
  }

  // 一次自然播完会连发两次 ended，去重后才不会跳过中间那集。
  const endedSrc = media.currentSrc || media.src || "";
  if (!endedSrc || endedSrc === endedAdvancedSrc) {
    return;
  }
  const nextIndex = state.currentIndex + 1;
  if (nextIndex >= state.episodes.length) {
    endedAdvancedSrc = endedSrc;
    setSourceStatus("已经是最后一集了", "warn");
    return;
  }

  void playEpisode(nextIndex, true);
  // playEpisode 已把去重键清空好接手动重播，这里补写回来：同一次播完的第二个
  // ended 还在后面，放过去就会连跳两集。
  endedAdvancedSrc = endedSrc;
}

function handlePlaybackError({ episodeUrl, index, mediaUrl, sourceId, error } = {}) {
  const episode = state.episodes[index];
  if (
    !episode
    || index !== state.currentIndex
    || String(sourceId) !== String(state.currentSourceId)
    || episode.url !== episodeUrl
  ) {
    return;
  }

  const fallback = findDyttCloudFallback({
    detailUrl: state.sourceDetail?.detailUrl,
    currentSourceId: state.currentSourceId,
    sources: state.sourceDetail?.sources,
  });
  if (!fallback) {
    const message = error?.code === "HLS_SEEK_STALL"
      ? "跳转后长时间未恢复，播放地址可能已失效，请切换播放源或重新选择本集"
      : error?.message || "播放失败，请切换播放源或重新选择本集";
    setSourceStatus(message, "warn");
    return;
  }

  const fallbackKey = [state.sourceDetail.detailUrl, sourceId, episode.number, mediaUrl].join("|");
  if (activePlaybackFallbackKey === fallbackKey) {
    return;
  }
  activePlaybackFallbackKey = fallbackKey;

  setSourceStatus("直连播放失败，正在切换电影天堂云…", "warn");
  void switchSource(fallback.sourceId, null, {
    automatic: true,
    keepEpisode: {
      index,
      number: episode.number,
      title: episode.title,
    },
  });
}

function openPlayer(options = {}) {
  libraryDrawer?.close({ restoreFocus: false, immediate: true });
  vodSourceDrawer?.close({ restoreFocus: false, immediate: true });
  renderEpisodes(dom, state, playEpisode);
  renderSources();
  showPlayerPage(dom, state.dramaName, { updateHash: options.updateHash !== false });
  renderPlayerWatchlistButton();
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
  libraryDrawer?.reset();
  vodSourceDrawer?.reset();
  authSessionSerial += 1;
  recentClearGeneration += 1;
  recentClearPending = false;
  watchlistClearGeneration += 1;
  watchlistClearPending = false;
  pendingRecentRemovalUrls.clear();
  pendingWatchlistRemovalUrls.clear();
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
  state.watchlist = [];
  activeLibraryTab = "recent";
  libraryTabSelectedByUser = false;
  recentLibraryLoadSettled = false;
  watchlistLibraryLoadSettled = false;
  initialLibraryTabResolved = false;
  state.aiChatEnabled = false;
  delete dom.watchlistButton.dataset.watchlistBusy;
  dom.watchlistButton.disabled = false;
  document.querySelectorAll(".result-watchlist-toggle").forEach((button) => {
    delete button.dataset.watchlistBusy;
    button.disabled = false;
  });
  state.resolveSerial += 1;
  recentLoadSerial += 1;
  watchlistLoadSerial += 1;
  syncLibraryTabs();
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
      {
        isWatchlisted,
        onToggleWatchlist: toggleWatchlist,
      },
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

async function switchSource(sourceId, activeButton, options = {}) {
  if (!state.sourceDetail || !state.sourceDetail.detailUrl) {
    setSourceStatus("缺少播放源信息，请返回搜索重新选择", "warn");
    return;
  }

  if (String(sourceId) === String(state.currentSourceId)) {
    return;
  }

  const currentEpisode = state.currentIndex;
  const keepEpisode = options.keepEpisode || {
    index: currentEpisode,
    number: state.episodes[currentEpisode]?.number,
    title: state.episodes[currentEpisode]?.title,
  };
  const requestSerial = sourceSwitchSerial + 1;
  sourceSwitchSerial = requestSerial;
  activeSourceSwitchController?.abort();
  const controller = new AbortController();
  activeSourceSwitchController = controller;
  state.resolveSerial += 1;
  activeEpisodeResolveController?.abort();
  activeEpisodeResolveController = null;
  setSourceButtonsBusy(activeButton);
  renderEpisodesLoading(
    dom,
    options.automatic ? "直连播放失败，正在加载云播放源…" : "正在加载新播放源选集…",
  );
  setSourceStatus(
    options.automatic ? "正在切换电影天堂云，会保留当前集数…" : "正在切换播放源，会保留当前集数…",
  );

  try {
    await importSource(state.sourceDetail.detailUrl, sourceId, {
      resetEpisode: false,
      autoplay: true,
      dramaName: state.dramaName,
      keepEpisode,
      requireEpisodeMatch: Boolean(options.automatic),
      sourceDetail: state.sourceDetail,
      fromPlayer: true,
      signal: controller.signal,
      isCurrent: () => requestSerial === sourceSwitchSerial,
    });
  } catch (error) {
    if (error.name === "AbortError" || requestSerial !== sourceSwitchSerial) {
      return;
    }
    setSourceStatus(error.message || "切换失败", "warn");
    renderEpisodes(dom, state, playEpisode);
    renderSources();
  } finally {
    if (activeSourceSwitchController === controller) {
      activeSourceSwitchController = null;
    }
  }
}

function throwIfImportCancelled(options) {
  if (options.signal?.aborted || options.isCurrent?.() === false) {
    const error = new Error("播放源切换已取消");
    error.name = "AbortError";
    throw error;
  }
}

async function importSource(detailUrl, sourceId, options = {}) {
  throwIfImportCancelled(options);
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
  } else if (options.fromWatchlist) {
    setWatchlistStatus(dom, "正在载入选集…");
  } else {
    setSearch("正在解析详情与播放源目录，不会预解析全集…");
  }

  try {
    const data = await apiRequest(buildImportPath(detailUrl, sourceId, requestedDramaName), {
      signal: options.signal,
    });
    throwIfImportCancelled(options);

    let keptEpisodeIndex = null;
    if (options.keepEpisode) {
      keptEpisodeIndex = findMatchingEpisodeIndex(data.episodes || [], options.keepEpisode);
      if (keptEpisodeIndex < 0 && options.requireEpisodeMatch) {
        throw new Error(`电影天堂云没有第 ${options.keepEpisode.number || options.keepEpisode.index + 1} 集`);
      }
    }

    const importedSourceDetail = normalizeSourceDetail(data, data.dramaName);
    if (importedSourceDetail) {
      state.sourceDetail = importedSourceDetail;
      saveSourceDetail(importedSourceDetail);
    }

    state.currentSourceId = String(data.sourceId || sourceId);

    if (Number.isInteger(keptEpisodeIndex) && keptEpisodeIndex >= 0) {
      state.currentIndex = keptEpisodeIndex;
      saveCurrentEpisode(state.currentIndex);
    } else if (options.keepEpisode) {
      state.currentIndex = Math.min(
        options.keepEpisode.index,
        Math.max((data.episodes || []).length - 1, 0),
      );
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
    } else if (options.fromWatchlist) {
      setWatchlistStatus(dom, "已打开，正在播放", "ok");
    } else {
      setSearch(`已载入 ${data.dramaName} ${data.episodeCountText || ""}，正在解析当前集…`, "ok");
    }
  } catch (error) {
    if (error.name === "AbortError") {
      throw error;
    }
    if (options.fromPlayer) {
      setSourceStatus(error.message || "切换失败", "warn");
    } else if (options.fromRecent) {
      setRecentStatus(dom, error.message || "续播失败", "warn");
    } else if (options.fromWatchlist) {
      setWatchlistStatus(dom, error.message || "打开待看失败", "warn");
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
  libraryDrawer = mountLibraryDrawer(document, { onOpen: loadLibraryOnOpen });
  vodSourceDrawer = mountVodSourceDrawer(document, { apiRequest });
  syncLibraryTabs();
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
  // 上/下集按钮注入控制条内部，全屏时才可见可点。
  mountEpisodeControls(dom, {
    onPrev: () => playEpisodeByOffset(-1),
    onNext: () => playEpisodeByOffset(1),
  });
  dom.player.addEventListener("ended", handlePlaybackEnded);
  dom.loginButton.addEventListener("click", login);
  dom.logoutButton.addEventListener("click", logout);
  dom.backSearchButton.addEventListener("click", () => openSearchPage());
  dom.watchlistButton.addEventListener("click", () => toggleWatchlist(getWatchlistCandidate()));
  dom.searchButton.addEventListener("click", () => searchDrama());
  dom.recentTab.addEventListener("click", () => setLibraryTab("recent", { userInitiated: true }));
  dom.watchlistTab.addEventListener("click", () => setLibraryTab("watchlist", { userInitiated: true }));
  dom.recentTab.addEventListener("keydown", handleLibraryTabKeydown);
  dom.watchlistTab.addEventListener("keydown", handleLibraryTabKeydown);
  dom.retryWatchlistButton.addEventListener("click", () => loadWatchlist());
  dom.clearWatchlistButton.addEventListener("click", clearWatchlist);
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
