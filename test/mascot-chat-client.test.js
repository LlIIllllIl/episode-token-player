"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

test("聊天搜片卡片直接携带详情地址进入播放，并截断过长主演", async () => {
  const [chatSource, appSource, styleSource, searchViewSource, sseSource, resultsSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/features/mascot-chat.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/css/mascot-chat.css"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/search-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/core/sse-stream.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/features/mascot-search-results.js"), "utf8"),
  ]);

  assert.match(chatSource, /new CustomEvent\("play:request", \{ detail: \{ detailUrl, title \} \}\)/);
  assert.doesNotMatch(chatSource, /search:request/);
  assert.match(appSource, /document\.addEventListener\("play:request"/);
  assert.match(appSource, /selectSearchResult\(\{ detailUrl, title \}\)/);
  assert.match(styleSource, /\.mascot-chat-result-card[\s\S]*?align-items: center;[\s\S]*?min-height: 82px;/);
  assert.match(styleSource, /\.mascot-chat-result-actors[\s\S]*?text-overflow: ellipsis;[\s\S]*?white-space: nowrap;/);
  assert.match(styleSource, /\.mascot-chat-result-list[\s\S]*?overflow-y: auto;/);
  assert.match(chatSource, /const MAX_HISTORY_RESULTS = 50;/);
  assert.match(chatSource, /const MAX_HISTORY_IMAGE_CHARS = 6 \* 1024 \* 1024;/);
  assert.match(sseSource, /const MAX_SSE_BUFFER_CHARS = 10 \* 1024 \* 1024;/);
  assert.match(resultsSource, /entry\.channelName \|\| entry\.sourceName/);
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
  assert.match(chatSource, /createHistoryResults\(group, commitAssistantMessage\)/);
  // 每次 drama_search 独立成组：keyword/results/pagination 始终同源，
  // 一轮内多次搜索时翻页不会用后一个关键词覆盖掉前一组结果。
  assert.match(chatSource, /group\.pagination = data\.pagination \|\| null/);
  assert.match(chatSource, /assistantMessage\.searches = \[\.\.\.\(assistantMessage\.searches \|\| \[\]\), group\]/);
  assert.doesNotMatch(chatSource, /assistantMessage\.searchKeyword\s*=/);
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

test("播放切换交给 Vidstack 重置直链源并取消过期准备任务", async () => {
  const [playerSource, appSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/views/player-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
  ]);

  assert.match(playerSource, /function useUnifiedVideo\([\s\S]*?showUnifiedPlaybackSurface\(dom\)/);
  assert.doesNotMatch(playerSource, /function useUnifiedVideo\([\s\S]*?resetPlaybackSurface\(dom\)[\s\S]*?setUnifiedMediaSource/);
  assert.match(playerSource, /function useWebPlayer\(dom, url\) \{[\s\S]*?resetPlaybackSurface\(dom\)/);
  assert.match(appSource, /activePlaybackController\?\.abort\(\)/);
  assert.doesNotMatch(appSource, /api\/resolve|requestEpisodeResolve/);
});

// mascot 链路此前缺少版本串约定：改 mascot-markdown.js 不会触发缓存失效。
// 朗读图标是唯一一处运行时动态创建的 SVG（其余图标都在模板字符串里由 HTML
// 解析器处理）。用 createElement 建 SVG 会让 viewBox 属性被转成小写 viewbox，
// 视口变成 0×0，路径包围盒宽高为 0——按钮只剩一个空圆圈。
test("朗读按钮的 SVG 图标走命名空间创建，避免 viewBox 被小写化", async () => {
  const chatSource = await fs.readFile(
    path.join(__dirname, "../public/assets/js/features/mascot-chat.js"),
    "utf8",
  );

  assert.match(chatSource, /createElementNS\("http:\/\/www\.w3\.org\/2000\/svg", "svg"\)/);
  assert.match(chatSource, /createElementNS\("http:\/\/www\.w3\.org\/2000\/svg", "path"\)/);
  // 图标容器本身不能用 createElement("svg")。
  assert.doesNotMatch(chatSource, /createElement\("svg"\)/);
  assert.match(chatSource, /className = "mascot-chat-speak"/);
});

test("mascot 对话模块的缓存版本串在各 import 方之间保持一致", async () => {
  const [chatSource, appSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/features/mascot-chat.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
  ]);

  const markdownVersion = chatSource.match(/mascot-markdown\.js\?v=([^";]+)/)?.[1];
  const sseVersion = chatSource.match(/sse-stream\.js\?v=([^";]+)/)?.[1];
  const resultsVersion = chatSource.match(/mascot-search-results\.js\?v=([^";]+)/)?.[1];
  const speechVersion = chatSource.match(/mascot-speech\.js\?v=([^";]+)/)?.[1];
  const chatVersion = appSource.match(/mascot-chat\.js\?v=([^";]+)/)?.[1];
  assert.ok(markdownVersion, "mascot-chat 必须带版本串导入 mascot-markdown");
  assert.ok(sseVersion, "mascot-chat 必须带版本串导入 sse-stream");
  assert.ok(resultsVersion, "mascot-chat 必须带版本串导入 mascot-search-results");
  assert.ok(speechVersion, "mascot-chat 必须带版本串导入 mascot-speech");
  assert.ok(chatVersion, "app 必须带版本串导入 mascot-chat");
  assert.deepEqual(
    [sseVersion, resultsVersion, speechVersion, chatVersion],
    [markdownVersion, markdownVersion, markdownVersion, markdownVersion],
  );
});

// pagination 归一化在服务端（CommonJS）与客户端（浏览器 ESM）各有一份实现，
// 无法共享代码。这里用同一组样例驱动两边，锁定规则不分叉。
test("客户端与服务端的 pagination 归一化规则等价", async () => {
  const [{ normalizeChatPagination }, serviceSource] = await Promise.all([
    import("../public/assets/js/features/mascot-search-results.js"),
    fs.readFile(path.join(__dirname, "../src/server/services/ai-chat-service.js"), "utf8"),
  ]);

  const body = serviceSource.match(/function normalizeSearchPageLink[\s\S]*?\n\}\n[\s\S]*?function normalizeSearchPagination[\s\S]*?\n\}\n/)?.[0];
  assert.ok(body, "未能从服务端源码中提取归一化实现");
  const normalizeSearchPagination = new Function(`${body}\nreturn normalizeSearchPagination;`)();

  const link = (page, url) => ({ page, url });
  const cases = [
    null,
    undefined,
    "not-an-object",
    {},
    { currentPage: 1 },
    { currentPage: 1, totalPages: 1 },
    { currentPage: 1, totalPages: 3 },
    { currentPage: 2, totalPages: 1 },
    { currentPage: 0, totalPages: 5, next: link(2, "/p2") },
    { currentPage: -1, totalPages: 5 },
    { currentPage: 1.5, totalPages: 5 },
    { currentPage: 1, totalPages: 1, next: link(2, "/p2") },
    { currentPage: 1, totalPages: 1, previous: link(1, "/p1") },
    { currentPage: 2, totalPages: 4, previous: link(1, "/p1"), next: link(3, "/p3") },
    { currentPage: 1, totalPages: 2, next: link(0, "/p0") },
    { currentPage: 1, totalPages: 2, next: link(2, "   ") },
    { currentPage: 1, totalPages: 2, next: { page: 2 } },
    { currentPage: 1, totalPages: 2, next: "nope" },
    { currentPage: "3", totalPages: "9", previous: link(2, "/p2") },
    { currentPage: 1, totalPages: Number.NaN, next: link(2, "/p2") },
    { currentPage: 1, totalPages: Infinity, next: link(2, "/p2") },
  ];

  cases.forEach((input) => {
    assert.deepEqual(
      normalizeChatPagination(input),
      normalizeSearchPagination(input),
      `归一化结果不一致：${JSON.stringify(input)}`,
    );
  });
});

// 流式渲染按帧合并：所有终态路径都必须先取消或刷出挂起帧，
// 否则残留的帧会覆盖部分回答注记或错误文案。
test("流式 Markdown 渲染按帧合并且终态路径清理挂起帧", async () => {
  const chatSource = await fs.readFile(
    path.join(__dirname, "../public/assets/js/features/mascot-chat.js"),
    "utf8",
  );

  assert.match(chatSource, /function scheduleBubbleRender\(\)/);
  assert.match(chatSource, /assistantMessage\.content = nextContent;\s*\n\s*commitAssistantMessage\(\);\s*\n\s*scheduleBubbleRender\(\);/);
  assert.match(chatSource, /function keepPartialContent\([\s\S]{0,320}?cancelAnimationFrame\?\.\(bubbleRenderFrame\)/);
  assert.match(chatSource, /\} finally \{[\s\S]{0,240}?cancelAnimationFrame\?\.\(bubbleRenderFrame\)/);
  assert.match(chatSource, /flushBubbleRender\(\);\s*\n\s*if \(streamError\)/);
  // 无 rAF 的环境（测试桩、老浏览器）必须退化为同步渲染，否则正文永不显示。
  assert.match(chatSource, /if \(!windowRef\.requestAnimationFrame\) \{\s*\n\s*flushBubbleRender\(\);/);
});

// 客户端预算必须为「服务端上限 - 单条上限」留出余量，并在 push 新消息之后
// 才裁剪：否则长对话里发一条长消息会凑出超预算请求，被服务端 400 拒绝。
test("聊天历史预算与服务端上限对齐，且新消息计入预算", async () => {
  const [chatSource, serviceSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/features/mascot-chat.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../src/server/services/ai-chat-service.js"), "utf8"),
  ]);

  const clientBudget = Number(chatSource.match(/MAX_HISTORY_CHARS = (\d+)/)?.[1]);
  const clientTurn = Number(chatSource.match(/MAX_RESPONSE_CHARS = (\d+)/)?.[1]);
  const serverBudget = Number(serviceSource.match(/MAX_TOTAL_CHARS = (\d+)/)?.[1]);
  const serverMessage = Number(serviceSource.match(/MAX_MESSAGE_CHARS = (\d+)/)?.[1]);
  const serverTurn = Number(serviceSource.match(/MAX_UPSTREAM_TURN_TEXT_CHARS = (\d+)/)?.[1]);

  assert.ok(clientBudget > 0 && serverBudget > 0 && serverMessage > 0);
  assert.equal(clientTurn, serverTurn);
  assert.ok(
    clientBudget + serverMessage <= serverBudget,
    `客户端预算 ${clientBudget} 加单条上限 ${serverMessage} 超出服务端 ${serverBudget}`,
  );
  // 裁剪必须发生在 push 之后，新消息才会被计入预算。
  assert.match(
    chatSource,
    /history\.push\(message\);[\s\S]{0,240}?trimHistoryToBudget\(history\)/,
  );
});

// 图片必须随消息发送：服务端只读 message.images，顶层 images 字段会被忽略。
// 这条链路曾在重构中静默断裂（normalizeHistory 剥掉 images），本地预览正常
// 但模型从未收到图，所以这里直接驱动真实模块而不是正则匹配源码。
test("聊天图片随用户消息发送，助手生成图不重传", async () => {
  const { normalizeHistory } = await import("../public/assets/js/features/mascot-chat.js");
  const { normalizeChatInput, toResponsesInput } = require("../src/server/services/ai-chat-service");

  const userImage = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
  const assistantImage = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
  const history = normalizeHistory([
    { role: "user", content: "这张图里是什么", images: [userImage] },
    { role: "assistant", content: "是一只猫", images: [assistantImage] },
    { role: "user", content: "再看看这张", images: [userImage, userImage] },
  ]);

  assert.deepEqual(history[0], { role: "user", content: "这张图里是什么", images: [userImage] });
  // 助手侧图片来自上游生成，重传无意义，且服务端会以 400 拒绝整个请求。
  assert.deepEqual(history[1], { role: "assistant", content: "是一只猫" });
  assert.deepEqual(history[2].images, [userImage, userImage]);

  // 客户端产出的请求体必须能被服务端原样接受，并转成 input_image 块。
  const normalized = normalizeChatInput({ persona: "sulong", messages: history });
  const input = toResponsesInput(normalized.messages);
  assert.deepEqual(input[0].content, [
    { type: "input_text", text: "这张图里是什么" },
    { type: "input_image", image_url: userImage },
  ]);
  assert.deepEqual(input[1].content, [{ type: "output_text", text: "是一只猫" }]);
  assert.deepEqual(input[2].content.at(-1), { type: "input_image", image_url: userImage });
});

test("聊天请求体不再发送服务端会忽略的顶层 images 字段", async () => {
  const chatSource = await fs.readFile(
    path.join(__dirname, "../public/assets/js/features/mascot-chat.js"),
    "utf8",
  );
  const body = chatSource.match(/apiRequest\("\/api\/chat", \{[\s\S]*?body: \{([\s\S]*?)\n {8}\},/)?.[1] || "";
  assert.match(body, /messages: normalizeHistory/);
  assert.doesNotMatch(body, /^\s*images,\s*$/m);
});
