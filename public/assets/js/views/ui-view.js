import { PAGE_COPY, ROUTES } from "../core/constants.js?v=auth-message-fix-20260705";
import { destroyHlsPlayback } from "../services/hls-playback.js?v=hls-buffer-120s-20260817";

const MESSAGE_TYPES = ["warn", "error", "ok", "success"];

function setMessageState(element, text, type = "") {
  element.textContent = text || "";
  element.dataset.type = type || "";
  element.classList.remove(...MESSAGE_TYPES);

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
  destroyHlsPlayback(dom.player);
  dom.player.pause();
  dom.player.removeAttribute("src");
  dom.player.preload = "metadata";
  delete dom.player.dataset.playbackUrl;
  dom.player.load();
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

  setTimeout(() => dom.searchInput.focus({ preventScroll: true }), 60);
}

export function showPlayerPage(dom, dramaName, { updateHash = true } = {}) {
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
  document.querySelectorAll(".result-item, .source-switch").forEach((button) => {
    button.disabled = false;
  });
}
