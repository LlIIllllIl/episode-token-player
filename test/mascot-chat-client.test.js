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

test("原生搜索结果列表独立滚动，分页控件不随卡片被裁切", async () => {
  const styleSource = await fs.readFile(path.join(__dirname, "../public/assets/css/search.css"), "utf8");

  assert.match(styleSource, /\.result-list[\s\S]*?max-height: min\(620px, 56dvh\);/);
  assert.match(styleSource, /\.result-list[\s\S]*?overflow-y: auto;/);
  assert.match(styleSource, /\.result-pagination/);
});
