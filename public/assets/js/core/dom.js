const SELECTORS = {
  pageTitle: "#pageTitle",
  heroHint: "#heroHint",
  loginPanel: "#loginPanel",
  searchPage: "#searchPage",
  playerPanel: "#playerPanel",
  playerDramaTitle: "#playerDramaTitle",
  tokenInput: "#tokenInput",
  loginButton: "#loginButton",
  loginMessage: "#loginMessage",
  logoutButton: "#logoutButton",
  backSearchButton: "#backSearchButton",
  prevButton: "#prevButton",
  nextButton: "#nextButton",
  player: "#player",
  webPlayer: "#webPlayer",
  nowTitle: "#nowTitle",
  playerStatus: "#playerStatus",
  episodeList: "#episodeList",
  episodeCount: "#episodeCount",
  searchInput: "#searchInput",
  searchButton: "#searchButton",
  clearSearchButton: "#clearSearchButton",
  searchMessage: "#searchMessage",
  searchResults: "#searchResults",
  openLibraryButton: "#openLibraryButton",
  libraryTotalCount: "#libraryTotalCount",
  librarySection: "#librarySection",
  recentTab: "#recentTab",
  recentCount: "#recentCount",
  watchlistTab: "#watchlistTab",
  watchlistCount: "#watchlistCount",
  watchlistSection: "#watchlistSection",
  watchlistMessage: "#watchlistMessage",
  watchlistList: "#watchlistList",
  retryWatchlistButton: "#retryWatchlistButton",
  clearWatchlistButton: "#clearWatchlistButton",
  watchlistButton: "#watchlistButton",
  recentSection: "#recentSection",
  recentMessage: "#recentMessage",
  recentList: "#recentList",
  retryRecentButton: "#retryRecentButton",
  clearRecentButton: "#clearRecentButton",
  playerSourceList: "#playerSourceList",
  playerSourceStatus: "#playerSourceStatus",
};

export const dom = {};

function findRequiredElement(root, name, selector) {
  const element = root.querySelector(selector);

  if (!element) {
    throw new Error(`页面模板缺少必要节点：${name} (${selector})`);
  }

  return element;
}

export function collectDom(root = document) {
  Object.entries(SELECTORS).forEach(([name, selector]) => {
    dom[name] = findRequiredElement(root, name, selector);
  });

  return dom;
}
