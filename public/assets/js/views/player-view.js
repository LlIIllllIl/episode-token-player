import { getHlsMediaUrl } from "../services/hls-url.js?v=lazy-player-frontflush-20260901";
import { mountPlayerEpisodeControls } from "../services/player-episode-controls.js?v=episode-autoplay-20260901";
import {
  beginPlaybackIntent,
  clearUnifiedMediaSource,
  isCurrentPlaybackIntent,
  loadUnifiedMediaPlayer,
} from "../services/unified-media-player-loader.js?v=vod-only-20261024";

import { mountVirtualEpisodeList } from "../features/virtual-episode-list.js?v=ui-enhancements-20260918";
import { createDeviceWatchedStore, mountContextMenu, safeActionUrl, shareEpisodeAddress } from "../features/context-menu.js?v=ui-enhancements-20260908";

let episodeControls = null;
const episodeLists = new WeakMap();
const watchedStores = new WeakMap();

export function mountEpisodeControls(dom, { onPrev, onNext } = {}) {
  episodeControls?.dispose();
  episodeControls = mountPlayerEpisodeControls(dom.player, { onPrev, onNext });
  return episodeControls;
}

export function syncEpisodeControls(state) {
  const total = state.episodes.length;
  const index = state.currentIndex;
  episodeControls?.sync({
    hasPrev: total > 0 && index > 0,
    hasNext: total > 0 && index < total - 1,
  });
}

function showUnifiedPlaybackSurface(dom) {
  dom.player.classList.remove("hidden");
  dom.webPlayer.classList.add("hidden");
  dom.webPlayer.src = "about:blank";
}

function resetPlaybackSurface(dom) {
  clearUnifiedMediaSource(dom.player);
  showUnifiedPlaybackSurface(dom);
}

export function destroyEpisodeList(dom) {
  const lifecycle = episodeLists.get(dom.episodeList);
  lifecycle?.menu.destroy();
  lifecycle?.controller.destroy();
  episodeLists.delete(dom.episodeList);
}

export function refreshEpisodeLayout(dom, { reveal = true } = {}) {
  episodeLists.get(dom.episodeList)?.controller.refresh({ reveal });
}

export function renderEpisodes(dom, state, onPlayEpisode, options = {}) {
  destroyEpisodeList(dom);
  dom.episodeList.removeAttribute("aria-busy");
  dom.episodeList.classList.remove("is-loading");
  dom.episodeList.innerHTML = "";
  dom.episodeCount.textContent = `${state.episodes.length || 0} 集`;
  const doc = dom.episodeList.ownerDocument;
  if (!watchedStores.has(doc)) watchedStores.set(doc, createDeviceWatchedStore(doc.defaultView));
  const watched = watchedStores.get(doc);
  const statuses = new Map();
  // Capture the list identity; async menu actions must not mark a different
  // source if the application replaces state while sharing is in flight.
  const episodes = state.episodes;
  const detailUrl = String(state.sourceDetail?.detailUrl || "");
  const sourceId = String(state.currentSourceId || "");
  const watchedKey = index => detailUrl ? JSON.stringify([detailUrl, sourceId, index]) : "";
  const controller = mountVirtualEpisodeList(dom.episodeList, {
    count: episodes.length,
    activeIndex: state.currentIndex,
    onActivate: index => onPlayEpisode(index, true),
    createItem(index) {
      const episode = episodes[index];
      const button = doc.createElement("button");
      const number = doc.createElement("small");
      const title = doc.createElement("span");
      button.type = "button";
      button.className = "episode-button";
      button.setAttribute("role", "option");
      number.textContent = String(episode.number || index + 1).padStart(Math.max(2, String(episodes.length).length), "0");
      title.textContent = episode.title;
      button.append(number, title);
      return button;
    },
    updateItem(button, index) {
      const episode = episodes[index];
      const isActive = index === state.currentIndex;
      const marked = watched.has(watchedKey(index));
      const status = statuses.get(index) || (episode.url ? "ready" : "idle");
      if (!isActive && status === "resolving") statuses.delete(index);
      updateEpisodeButton(button, episode, index, !isActive && status === "resolving" ? (episode.url ? "ready" : "idle") : status);
      button.classList.toggle("is-active", isActive);
      button.classList.toggle("is-device-watched", marked);
      button.dataset.watched = String(marked);
      button.setAttribute("aria-selected", String(isActive));
      if (isActive) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
      if (marked) button.setAttribute("aria-label", `${button.getAttribute("aria-label")}，本设备已看`);
    },
  });
  const message = text => options.onMessage ? options.onMessage(text) : setPlayerStatus(dom, text);
  const menu = mountContextMenu(dom.episodeList, {
    selector: ".episode-button[data-index]",
    isEnabled: button => !button.disabled && dom.episodeList.getAttribute("aria-busy") !== "true",
    onMessage: message,
    onError: error => message(error.message || "操作失败"),
    getItems(button) {
      const index = Number(button.dataset.index);
      const episode = episodes[index];
      const key = watchedKey(index);
      const marked = watched.has(key);
      const url = safeActionUrl(options.getEpisodeShareUrl?.(episode, index) || episode.url);
      return [
        {
          label: "分享本集", disabled: !url && !options.onShareEpisode,
          run: async () => {
            if (options.onShareEpisode) return options.onShareEpisode(episode, index, { detailUrl, sourceId, url });
            const result = await shareEpisodeAddress({ url, title: `${state.dramaName || ""} ${episode.title}`.trim() }, doc);
            return result === "copied" ? "本集地址已复制" : undefined;
          },
        },
        {
          label: marked ? "取消本设备已看" : "标记本设备已看", disabled: !key,
          run: () => {
            watched.set(key, !marked);
            controller.update(index);
            options.onWatchedChange?.({ episode, index, watched: !marked, detailUrl, sourceId });
            return marked ? "已取消本设备已看标记" : "已标记为本设备已看";
          },
        },
      ];
    },
  });
  episodeLists.set(dom.episodeList, { controller, statuses, menu });
  refreshActiveEpisode(dom, state);
}

export function renderEpisodesLoading(dom, message = "正在加载选集…") {
  destroyEpisodeList(dom);
  dom.episodeCount.textContent = "选集加载中";
  dom.episodeList.innerHTML = "";
  dom.episodeList.classList.add("is-loading");
  dom.episodeList.setAttribute("aria-busy", "true");

  // 切换播放源时旧选集已经失效，先清空并展示加载态，避免用户误点旧数据。
  const loading = document.createElement("div");
  const spinner = document.createElement("span");
  const text = document.createElement("span");

  loading.className = "episode-loading";
  loading.setAttribute("role", "status");
  loading.setAttribute("aria-live", "polite");
  spinner.className = "episode-loading-spinner";
  spinner.setAttribute("aria-hidden", "true");
  text.textContent = message;

  loading.append(spinner, text);
  const skeletons = document.createElement("div");
  skeletons.className = "episode-skeleton-grid";
  skeletons.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 12; index += 1) {
    const cell = document.createElement("span");
    cell.className = "episode-skeleton";
    skeletons.appendChild(cell);
  }
  dom.episodeList.append(loading, skeletons);
}

export function refreshActiveEpisode(dom, state) {
  // 所有切集路径都会经过这里，控制条按钮的可用性统一在此同步。
  syncEpisodeControls(state);
  const lifecycle = episodeLists.get(dom.episodeList);
  if (lifecycle) {
    lifecycle.statuses.forEach((status, index) => {
      if (status === "resolving" && index !== state.currentIndex) lifecycle.statuses.delete(index);
    });
    lifecycle.controller.setActive(state.currentIndex);
    return;
  }
  dom.episodeList.querySelectorAll(".episode-button").forEach(button => {
    const index = Number(button.dataset.index);
    const isActive = index === state.currentIndex;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-selected", String(isActive));
    if (isActive) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  });
}

function updateEpisodeButton(button, episode, index, status) {
  const episodeNumber = episode.number || index + 1;
  const statusLabel = status === "resolving" ? "，正在解析" : status === "error" ? "，解析失败" : "";
  button.dataset.resolved = episode.url ? "true" : "false";
  button.dataset.state = status;
  button.classList.toggle("is-resolving", status === "resolving");
  button.classList.toggle("error", status === "error");
  button.setAttribute("aria-label", `第 ${episodeNumber} 集 ${episode.title}${statusLabel}`);
  button.title = `第 ${episodeNumber} 集：${episode.title}`;
}

function updateEpisodeState(dom, state, index, status) {
  const episode = state.episodes[index];
  const lifecycle = episodeLists.get(dom.episodeList);
  if (episode && lifecycle) {
    lifecycle.statuses.set(index, status);
    lifecycle.controller.update(index);
    return;
  }
  const button = dom.episodeList.querySelector(`.episode-button[data-index="${CSS.escape(String(index))}"]`);
  if (episode && button) updateEpisodeButton(button, episode, index, status);
}

function setPlayerStatus(dom, text, status = "idle") {
  dom.playerStatus.textContent = text;
  dom.playerStatus.dataset.state = status;
}

function isDirectVideoUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return /\.(mp4|webm|ogg|ogv|mov)(?:$|\?)/i.test(parsed.pathname + parsed.search);
  } catch {
    return false;
  }
}

export function supportsPlaybackProgress(episode = {}) {
  return Boolean(getHlsMediaUrl(episode) || isDirectVideoUrl(episode.url));
}

function useUnifiedVideo(dom, url, episodeTitle, shouldAutoplay, onPlaybackError, playbackContext, options) {
  // 直接替换 Vidstack source，由它的 source-change 生命周期清理旧错误与 provider。
  showUnifiedPlaybackSurface(dom);
  // 播放器模块是动态导入的，首次播放要等一次网络往返；意图序号保证等待期间
  // 的切集或离页会丢弃这次请求，不会在搜索页突然出声。
  const intent = beginPlaybackIntent();
  void loadUnifiedMediaPlayer().then(
    (player) => {
      if (!isCurrentPlaybackIntent(intent)) {
        return;
      }
      attachUnifiedSource(player, dom, url, episodeTitle, shouldAutoplay, onPlaybackError, playbackContext, options);
    },
    (error) => {
      if (!isCurrentPlaybackIntent(intent)) {
        return;
      }
      dom.nowTitle.textContent = `${episodeTitle} · 播放器加载失败`;
      setPlayerStatus(dom, "播放器加载失败，请检查网络后重试", "error");
      onPlaybackError?.({ ...playbackContext, error, mediaUrl: url });
      options?.onError?.(error);
    },
  );
}

function attachUnifiedSource(player, dom, url, episodeTitle, shouldAutoplay, onPlaybackError, playbackContext, options = {}) {
  player.setUnifiedMediaSource(dom.player, url, {
    ...options,
    autoplay: shouldAutoplay,
    startTime: options.startTime || 0,
    onReady: options.onReady,
    onError(error) {
      if (dom.player.dataset.playbackUrl !== url) {
        return;
      }
      const message = error.message || "播放失败";
      const payload = {
        ...playbackContext,
        error,
        mediaUrl: url,
      };
      dom.nowTitle.textContent = `${episodeTitle} · ${message}`;
      dom.playerStatus.textContent = message;
      dom.playerStatus.dataset.state = "error";
      clearUnifiedMediaSource(dom.player);
      onPlaybackError?.(payload);
      options.onError?.(error);
    },
  });
}

function useWebPlayer(dom, url) {
  resetPlaybackSurface(dom);
  dom.player.classList.add("hidden");

  dom.webPlayer.classList.remove("hidden");
  dom.webPlayer.src = url;
}

export function setPlaybackResolving(dom, state, index) {
  const episode = state.episodes[index];

  if (!episode) {
    return;
  }

  resetPlaybackSurface(dom);
  dom.nowTitle.textContent = `${episode.title} · 正在解析`;
  setPlayerStatus(dom, "正在解析播放地址…", "resolving");
  updateEpisodeState(dom, state, index, "resolving");
  refreshActiveEpisode(dom, state);
}

export function setPlaybackError(dom, state, index, message) {
  const episode = state.episodes[index];

  if (!episode) {
    return;
  }

  resetPlaybackSurface(dom);
  dom.nowTitle.textContent = `${episode.title} · ${message || "解析失败"}`;
  setPlayerStatus(dom, message || "解析失败", "error");
  updateEpisodeState(dom, state, index, "error");
  refreshActiveEpisode(dom, state);
}

export function playEpisode(dom, state, saveCurrentEpisode, index, shouldAutoplay, onPlaybackError, options = {}) {
  const episode = state.episodes[index];

  if (!episode || !episode.url) {
    return;
  }

  state.currentIndex = index;
  saveCurrentEpisode(index);

  dom.nowTitle.textContent = episode.title;
  setPlayerStatus(dom, "已就绪", "ready");
  updateEpisodeState(dom, state, index, "ready");
  const hlsMediaUrl = getHlsMediaUrl(episode);
  const directVideoUrl = hlsMediaUrl || (isDirectVideoUrl(episode.url) ? episode.url : "");

  if (directVideoUrl) {
    useUnifiedVideo(dom, directVideoUrl, episode.title, shouldAutoplay, onPlaybackError, {
      episodeUrl: episode.url,
      index,
      sourceId: String(state.currentSourceId || ""),
    }, options);
  } else {
    // 第三方解析页或 share 地址本质是网页播放器，不能直接塞给 <video>。
    useWebPlayer(dom, episode.url);
  }

  refreshActiveEpisode(dom, state);
}

export function renderPlayerSources(dom, state, onSwitchSource, setPlayerSourceStatus) {
  dom.playerSourceList.innerHTML = "";
  setPlayerSourceStatus("");

  const detail = state.sourceDetail;
  if (!detail || !detail.sources.length) {
    return;
  }

  detail.sources.forEach((source) => {
    const button = document.createElement("button");
    const isActive = String(source.sourceId) === String(state.currentSourceId);

    button.type = "button";
    button.className = "source-switch";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(isActive));
    button.classList.toggle("is-active", isActive);
    button.textContent = `${source.sourceName || `播放${source.sourceId}`} · ${source.count} 集`;
    button.title = isActive ? "当前播放源" : `切换到${source.sourceName || `播放${source.sourceId}`}`;
    button.addEventListener("click", () => onSwitchSource(source.sourceId, button));
    dom.playerSourceList.appendChild(button);
  });
}

export function setSourceButtonsBusy(activeButton) {
  document.querySelectorAll(".source-switch").forEach((button) => {
    button.disabled = true;
    button.classList.toggle("is-loading", button === activeButton);
  });
}
