"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

test("聊天搜片卡片直接携带详情地址进入播放，并截断过长主演", async () => {
  const [chatSource, appSource, styleSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/features/mascot-chat.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/css/mascot-chat.css"), "utf8"),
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
  assert.match(sceneSource, /if \(isChatOpen\) \{[\s\S]*?return;/);
  assert.match(sceneSource, /root\.addEventListener\("mascot:chat-visibility"/);
  assert.match(chatStyleSource, /\.mascot-chat\.is-open \.mascot-chat-dialog[\s\S]*?transform: none;/);
  assert.match(sceneStyleSource, /body\.mascot-chat-open \.shell \* \{[\s\S]*?animation-play-state: paused;/);
  assert.match(sceneStyleSource, /body\.mascot-chat-open #ambientCanvas \{[\s\S]*?visibility: hidden;/);
});

test("原生搜索结果列表独立滚动，分页控件不随卡片被裁切", async () => {
  const styleSource = await fs.readFile(path.join(__dirname, "../public/assets/css/search.css"), "utf8");

  assert.match(styleSource, /\.result-list[\s\S]*?max-height: min\(620px, 56dvh\);/);
  assert.match(styleSource, /\.result-list[\s\S]*?overflow-y: auto;/);
  assert.match(styleSource, /\.result-pagination/);
});

test("播放切换会清理旧媒体并取消过期解析", async () => {
  const [playerSource, appSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/views/player-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
  ]);

  assert.match(playerSource, /function useUnifiedVideo\(dom, url, episodeTitle, shouldAutoplay\) \{[\s\S]*?resetPlaybackSurface\(dom\)/);
  assert.match(playerSource, /function useWebPlayer\(dom, url\) \{[\s\S]*?resetPlaybackSurface\(dom\)/);
  assert.match(appSource, /activeEpisodeResolveController\?\.abort\(\)/);
  assert.match(appSource, /pendingEpisodeResolves\.get\(playUrl\) === entry/);
});
