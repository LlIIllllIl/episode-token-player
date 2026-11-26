import { PAGE_COPY, ROUTES } from "../core/constants.js?v=auth-message-fix-20260705";
import {
  clearUnifiedMediaSource,
  preloadUnifiedMediaPlayer,
} from "../services/unified-media-player-loader.js?v=mobile-p0-20261120";

const MESSAGE_TYPES = ["warn", "error", "ok", "success"];

function setMessageState(element, text, type = "") {
  element.textContent = text || "";
  element.dataset.type = type || "";
  element.classList.remove(...MESSAGE_TYPES);
  // #playerSourceStatus 在模板里自带 hidden 且此前无人摘除，导致播放页所有状态
  // 提示（解析中、已解析、已经是最后一集了）全部隐形。按有无文本切换才是本意；
  // loginMessage/searchMessage 模板里没有 hidden，空文本时本就不显示，行为不变。
  element.classList.toggle("hidden", !text);

  if (type) {
    element.classList.add(type);
  }
}

function setHeroVisible(dom, visible) {
  const hero = dom.pageTitle.closest(".hero");

  if (hero) {
    hero.classList.toggle("hidden", !visible);
  }
}

export function setLoginMessage(dom, text, type = "") {
  setMessageState(dom.loginMessage, text, type);
}

export function setSearchMessage(dom, text, type = "") {
  setMessageState(dom.searchMessage, text, type);
}

export function setPlayerSourceStatus(dom, text, type = "") {
  setMessageState(dom.playerSourceStatus, text, type);
}

export function setHero(dom, title, hint) {
  dom.pageTitle.textContent = title;
  dom.heroHint.textContent = hint || "";
  dom.heroHint.classList.toggle("hidden", !hint);
}

export function stopPlayback(dom) {
  clearUnifiedMediaSource(dom.player);
  dom.webPlayer.src = "about:blank";
}

export function showLogin(dom) {
  stopPlayback(dom);
  dom.logoutButton.classList.add("hidden");
  dom.backSearchButton.classList.add("hidden");
  dom.backSearchButton.disabled = true;
  setHeroVisible(dom, true);
  setHero(dom, PAGE_COPY.loginTitle, PAGE_COPY.loginHint);
  dom.loginPanel.classList.remove("hidden");
  dom.searchPage.classList.add("hidden");
  dom.playerPanel.classList.add("hidden");
}

export function showSearchPage(dom, { updateHash = true, stop = true } = {}) {
  if (stop) {
    stopPlayback(dom);
  }

  unlockSearchActions(dom);
  dom.logoutButton.classList.remove("hidden");
  dom.backSearchButton.classList.remove("hidden");
  dom.backSearchButton.disabled = true;
  setHeroVisible(dom, true);
  setHero(dom, PAGE_COPY.searchTitle, PAGE_COPY.searchHint);
  dom.loginPanel.classList.add("hidden");
  dom.searchPage.classList.remove("hidden");
  dom.playerPanel.classList.add("hidden");

  if (updateHash && window.location.hash !== ROUTES.search) {
    window.location.hash = ROUTES.search;
  }

  // 仅桌面细指针设备自动聚焦搜索框，避免移动端返回搜索页时意外弹起软键盘遮挡页面。
  if (!window.matchMedia?.("(pointer: coarse)").matches) {
    setTimeout(() => dom.searchInput.focus({ preventScroll: true }), 60);
  }
}

export function showPlayerPage(dom, dramaName, { updateHash = true } = {}) {
  // 进入播放页就开始拉播放器模块，与选集解析的网络往返并行，掩盖首次导入延迟。
  preloadUnifiedMediaPlayer();
  dom.logoutButton.classList.remove("hidden");
  dom.backSearchButton.classList.remove("hidden");
  dom.backSearchButton.disabled = false;
  setHeroVisible(dom, false);
  dom.playerDramaTitle.textContent = dramaName || PAGE_COPY.loginTitle;
  dom.loginPanel.classList.add("hidden");
  dom.searchPage.classList.add("hidden");
  dom.playerPanel.classList.remove("hidden");

  if (updateHash && window.location.hash !== ROUTES.play) {
    window.location.hash = ROUTES.play;
  }
}

export function unlockSearchActions(dom) {
  dom.searchButton.disabled = false;
  dom.clearSearchButton.disabled = false;
  document.querySelectorAll(".result-item button, .source-switch").forEach((button) => {
    button.disabled = button.dataset.watchlistBusy === "true";
  });
}
