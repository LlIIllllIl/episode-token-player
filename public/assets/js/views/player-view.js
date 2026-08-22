import {
  attachHlsPlayback,
  destroyHlsPlayback,
  getHlsMediaUrl,
} from "../services/hls-playback.js?v=hls-buffer-120s-20260817";

function resetPlaybackSurface(dom) {
  destroyHlsPlayback(dom.player);
  dom.player.pause();
  dom.player.removeAttribute("src");
  dom.player.preload = "metadata";
  delete dom.player.dataset.playbackUrl;
  dom.player.load();
  dom.player.classList.remove("hidden");
  dom.webPlayer.classList.add("hidden");
  dom.webPlayer.src = "about:blank";
}

export function renderEpisodes(dom, state, onPlayEpisode) {
  dom.episodeList.removeAttribute("aria-busy");
  dom.episodeList.classList.remove("is-loading");
  dom.episodeList.innerHTML = "";
  dom.episodeCount.textContent = `${state.episodes.length || 0} 集`;

  state.episodes.forEach((episode, index) => {
    const button = document.createElement("button");
    const number = document.createElement("small");
    const title = document.createElement("span");

    button.type = "button";
    button.className = "episode-button";
    button.setAttribute("role", "option");
    number.textContent = String(episode.number || index + 1).padStart(
      Math.max(2, String(state.episodes.length).length),
      "0",
    );
    title.textContent = episode.title;
    button.append(number, title);
    updateEpisodeButton(button, episode, index, episode.url ? "ready" : "idle");
    button.addEventListener("click", () => onPlayEpisode(index, true));
    dom.episodeList.appendChild(button);
  });

  refreshActiveEpisode(dom, state);
}

export function renderEpisodesLoading(dom, message = "正在加载选集…") {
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
  dom.episodeList.appendChild(loading);
}

export function refreshActiveEpisode(dom, state) {
  dom.episodeList.querySelectorAll(".episode-button").forEach((button, index) => {
    const isActive = index === state.currentIndex;
    const episode = state.episodes[index];
    if (episode && !isActive && button.dataset.state === "resolving") {
      updateEpisodeButton(button, episode, index, episode.url ? "ready" : "idle");
    }
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-selected", String(isActive));
    if (isActive) {
      button.setAttribute("aria-current", "true");
    } else {
      button.removeAttribute("aria-current");
    }
  });

  dom.prevButton.disabled = state.currentIndex <= 0;
  dom.nextButton.disabled = state.currentIndex >= state.episodes.length - 1;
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
  const button = dom.episodeList.querySelectorAll(".episode-button")[index];

  if (episode && button) {
    updateEpisodeButton(button, episode, index, status);
  }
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

function useNativeVideo(dom, url) {
  // 每次切集都先卸载旧媒体，避免旧解码器或 iframe 继续保留缓冲。
  resetPlaybackSurface(dom);

  dom.player.classList.remove("hidden");
  dom.player.dataset.playbackUrl = url;
  dom.player.src = url;
  dom.player.load();
}

function useHlsVideo(dom, url, episodeTitle, shouldAutoplay) {
  resetPlaybackSurface(dom);
  dom.player.classList.remove("hidden");
  dom.player.dataset.playbackUrl = url;

  attachHlsPlayback(dom.player, url, {
    autoplay: shouldAutoplay,
    onError(error) {
      if (dom.player.dataset.playbackUrl !== url) {
        return;
      }
      dom.nowTitle.textContent = `${episodeTitle} · ${error.message || "播放失败"}`;
      dom.playerStatus.textContent = error.message || "播放失败";
      dom.playerStatus.dataset.state = "error";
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

export function playEpisode(dom, state, saveCurrentEpisode, index, shouldAutoplay) {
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
  const shouldUseNativeVideo = isDirectVideoUrl(episode.url);

  if (hlsMediaUrl) {
    useHlsVideo(dom, hlsMediaUrl, episode.title, shouldAutoplay);
  } else if (shouldUseNativeVideo) {
    useNativeVideo(dom, episode.url);
  } else {
    // 第三方解析页或 share 地址本质是网页播放器，不能直接塞给 <video>。
    useWebPlayer(dom, episode.url);
  }

  if (shouldAutoplay && shouldUseNativeVideo && !hlsMediaUrl) {
    dom.player.play().catch(() => {
      // 浏览器可能阻止自动播放，这是正常行为。
    });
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
