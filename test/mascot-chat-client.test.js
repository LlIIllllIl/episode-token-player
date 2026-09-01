"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

test("聊天搜片卡片直接携带详情地址进入播放，并截断过长主演", async () => {
  const [chatSource, appSource, styleSource, searchViewSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/features/mascot-chat.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/css/mascot-chat.css"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/search-view.js"), "utf8"),
  ]);

  assert.match(chatSource, /new CustomEvent\("play:request", \{ detail: \{ detailUrl, title \} \}\)/);
  assert.doesNotMatch(chatSource, /search:request/);
  assert.match(appSource, /document\.addEventListener\("play:request"/);
  assert.match(appSource, /selectSearchResult\(\{ detailUrl, title \}\)/);
  assert.match(styleSource, /\.mascot-chat-result-card[\s\S]*?align-items: center;[\s\S]*?min-height: 82px;/);
  assert.match(styleSource, /\.mascot-chat-result-actors[\s\S]*?text-overflow: ellipsis;[\s\S]*?white-space: nowrap;/);
  assert.match(styleSource, /\.mascot-chat-result-list[\s\S]*?overflow-y: auto;/);
  assert.match(chatSource, /const MAX_HISTORY_RESULTS = 50;/);
  assert.match(chatSource, /const MAX_HISTORY_IMAGE_CHARS = 12 \* 1024 \* 1024;/);
  assert.match(chatSource, /const MAX_SSE_BUFFER_CHARS = 10 \* 1024 \* 1024;/);
  assert.match(chatSource, /entry\.channelName \|\| entry\.sourceName/);
  assert.match(searchViewSource, /item\.channelName \|\| item\.sourceName/);
  assert.match(chatSource, /messages: normalizeHistory\(histories\.get\(requestPersona\)\)/);
  assert.match(chatSource, /function scheduleInputUi\(\)/);
  assert.match(chatSource, /input\.addEventListener\("compositionstart"/);
  assert.match(chatSource, /input\.addEventListener\("compositionend"/);
  assert.match(chatSource, /const usesCompactComposer = Boolean\(windowRef\.matchMedia/);
  assert.match(chatSource, /if \(sendButton\.disabled !== sendDisabled\)/);
});

test("聊天搜片结果保留助手历史并支持弹窗内翻页", async () => {
  const [chatSource, styleSource, apiSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/features/mascot-chat.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/css/mascot-chat.css"), "utf8"),
    fs.readFile(path.join(__dirname, "../src/server/http/api-handler.js"), "utf8"),
  ]);

  assert.match(chatSource, /function commitAssistantMessage\(\)/);
  assert.match(chatSource, /createHistoryResults\(assistantMessage, commitAssistantMessage\)/);
  assert.match(chatSource, /message\.pagination = data\.pagination \|\| null/);
  assert.match(chatSource, /pageUrl: target\.url/);
  assert.match(styleSource, /\.mascot-chat-pagination/);
  assert.match(styleSource, /button\.mascot-chat-page-button/);
  assert.match(apiSource, /event\.pagination/);
  assert.match(apiSource, /event\.keyword/);
});

test("移动端聊天输入暂停背景合成并移除弹窗 transform", async () => {
  const [chatSource, sceneSource, chatStyleSource, sceneStyleSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/features/mascot-chat.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/features/scene-effects.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/css/mascot-chat.css"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/css/immersive.css"), "utf8"),
  ]);

  assert.match(chatSource, /mascot:chat-visibility/);
  // 聊天打开时暂停 rAF 的条件已并入 isCovered()，与播放中暂停共用同一判定。
  assert.match(sceneSource, /function isCovered\(\) \{\s*return isChatOpen \|\| isPlaying;\s*\}/);
  assert.match(sceneSource, /if \(isCovered\(\)\) \{[\s\S]*?return;/);
  assert.match(sceneSource, /root\.addEventListener\("mascot:chat-visibility"/);
  assert.match(chatStyleSource, /\.mascot-chat\.is-open \.mascot-chat-dialog[\s\S]*?transform: none;/);
  assert.match(sceneStyleSource, /body\.mascot-chat-open \.shell \* \{[\s\S]*?animation-play-state: paused;/);
  assert.match(sceneStyleSource, /body\.mascot-chat-open #ambientCanvas \{[\s\S]*?visibility: hidden;/);
});

test("原生搜索结果使用 Safari 稳定布局，分页控件不随卡片被裁切", async () => {
  const styleSource = await fs.readFile(path.join(__dirname, "../public/assets/css/search.css"), "utf8");
  const resultListRule = styleSource.match(/\.result-list\s*\{([^}]*)\}/)?.[1] || "";
  const resultItemRule = styleSource.match(/\.result-item\s*\{([^}]*)\}/)?.[1] || "";
  const resultPlayRule = styleSource.match(/button\.result-play\s*\{([^}]*)\}/)?.[1] || "";

  assert.match(resultListRule, /max-height: min\(620px, 56dvh\);/);
  assert.match(resultListRule, /overflow-y: auto;/);
  assert.doesNotMatch(resultListRule, /-webkit-overflow-scrolling/);
  assert.match(resultItemRule, /display: flex;/);
  assert.doesNotMatch(resultItemRule, /grid-template-columns/);
  assert.match(resultPlayRule, /flex: 1 1 auto;/);
  assert.match(resultPlayRule, /align-self: stretch;/);
  assert.match(styleSource, /\.result-pagination/);
});

test("移动端首屏收紧舞台并使用稳定的搜索控件栅格", async () => {
  const [styleSource, searchTemplateSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/css/immersive.css"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/templates/search-template.js"), "utf8"),
  ]);
  const mobileStart = styleSource.indexOf("@media (max-width: 760px)");
  const narrowStart = styleSource.indexOf("@media (max-width: 430px)");
  const mobileSource = styleSource.slice(mobileStart, narrowStart);

  assert.notEqual(mobileStart, -1);
  assert.notEqual(narrowStart, -1);
  assert.match(mobileSource, /\.hero\s*\{[\s\S]*?margin-bottom: 8px;/);
  assert.doesNotMatch(mobileSource, /\.hero\s*\{[^}]*margin-bottom:\s*-/);
  assert.match(mobileSource, /\.hero-stage\s*\{[\s\S]*?min-height: 142px;/);
  assert.match(mobileSource, /\.search-card > \.card-sticker\s*\{[\s\S]*?display: none;/);
  assert.match(mobileSource, /\.search-head\s*\{[\s\S]*?display: grid;[\s\S]*?grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(mobileSource, /\.page-actions\s*\{[\s\S]*?grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(mobileSource, /\.search-row\s*\{[\s\S]*?flex-direction: row;[\s\S]*?gap: 8px;/);
  assert.match(mobileSource, /#searchButton\s*\{[\s\S]*?min-width: 84px;[\s\S]*?min-height: 48px;/);
  assert.doesNotMatch(searchTemplateSource, /素龙负责找|胖宝陪你看|search-subtitle/);
});

test("移动端搜索结果使用竖版海报卡片并支持横向滑动", async () => {
  const styleSource = await fs.readFile(path.join(__dirname, "../public/assets/css/immersive.css"), "utf8");
  const mobileStart = styleSource.indexOf("@media (max-width: 760px)");
  const narrowStart = styleSource.indexOf("@media (max-width: 430px)");
  const mobileSource = styleSource.slice(mobileStart, narrowStart);

  assert.match(mobileSource, /\.result-list\s*\{[\s\S]*?overflow-x: auto;[\s\S]*?overflow-y: hidden;/);
  assert.match(mobileSource, /\.result-list\s*\{[\s\S]*?scroll-snap-type: x proximity;[\s\S]*?flex-direction: row;/);
  assert.match(mobileSource, /\.result-item\s*\{[\s\S]*?flex: 0 0 var\(--mobile-result-card-width\);[\s\S]*?flex-direction: column;/);
  assert.match(mobileSource, /\.result-cover\s*\{[\s\S]*?width: 100%;[\s\S]*?aspect-ratio: 2 \/ 3;/);
  assert.match(mobileSource, /\.result-desc\s*\{[\s\S]*?display: none;/);
  assert.match(mobileSource, /\.result-watchlist-toggle\s*\{[\s\S]*?width: 100%;[\s\S]*?min-height: 44px;/);
});

test("播放切换交给 Vidstack 重置直链源并取消过期解析", async () => {
  const [playerSource, appSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/views/player-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
  ]);

  assert.match(playerSource, /function useUnifiedVideo\([\s\S]*?showUnifiedPlaybackSurface\(dom\)/);
  assert.doesNotMatch(playerSource, /function useUnifiedVideo\([\s\S]*?resetPlaybackSurface\(dom\)[\s\S]*?setUnifiedMediaSource/);
  assert.match(playerSource, /function useWebPlayer\(dom, url\) \{[\s\S]*?resetPlaybackSurface\(dom\)/);
  assert.match(appSource, /activeEpisodeResolveController\?\.abort\(\)/);
  assert.match(appSource, /pendingEpisodeResolves\.get\(playUrl\) === entry/);
});
