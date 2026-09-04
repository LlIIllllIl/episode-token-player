"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

const ITEM = {
  id: "a".repeat(64),
  detailUrl: "https://tskscn.com/mobile/ob/101.html",
  dramaName: "繁花",
  sourceId: "1",
  episodeIndex: 2,
  episodeNumber: 3,
  episodeTitle: "第 03 集",
  updatedAt: 1722744000000,
};

test("前端最近播放会过滤坏数据、去重并把最新项置顶", async () => {
  const { mergeRecentPlay, normalizeRecentPlays } = await import("../public/assets/js/core/recent-plays.js");
  const second = {
    ...ITEM,
    id: "b".repeat(64),
    detailUrl: "https://tskscn.com/mobile/ob/102.html",
    dramaName: "漫长的季节",
    updatedAt: ITEM.updatedAt + 1,
  };
  const sameDramaFromNewUrl = {
    ...ITEM,
    id: "c".repeat(64),
    detailUrl: "https://tskscn.com/mobile/ob/103.html",
    updatedAt: ITEM.updatedAt + 2,
  };

  const normalized = normalizeRecentPlays([ITEM, second, sameDramaFromNewUrl, { broken: true }]);
  assert.deepEqual(normalized.map((item) => item.id), [sameDramaFromNewUrl.id, second.id]);

  const merged = mergeRecentPlay(normalized, {
    ...second,
    dramaName: "新剧",
    episodeIndex: 5,
    episodeNumber: 6,
    episodeTitle: "第 06 集",
    updatedAt: ITEM.updatedAt + 3,
  });
  assert.deepEqual(merged.map((item) => item.id), [second.id, sameDramaFromNewUrl.id]);
  assert.equal(merged[0].episodeIndex, 5);
});

test("前端 API 客户端会发送 JSON 写请求", async () => {
  const { buildImportPath, createApiClient } = await import("../public/assets/js/services/api-client.js");
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (path, options) => {
    captured = { path, options };
    return {
      ok: true,
      async json() {
        return { ok: true };
      },
    };
  };

  try {
    const request = createApiClient(() => "test-token");
    await request("/api/recent-plays", { method: "PUT", body: ITEM });
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(captured.options.method, "PUT");
  assert.equal(captured.options.headers["Content-Type"], "application/json");
  assert.equal(JSON.parse(captured.options.body).dramaName, "繁花");

  const importUrl = new URL(buildImportPath(ITEM.detailUrl, "2", "八仙"), "http://localhost");
  assert.equal(importUrl.pathname, "/api/import");
  assert.equal(importUrl.searchParams.get("detailUrl"), ITEM.detailUrl);
  assert.equal(importUrl.searchParams.get("sourceId"), "2");
  assert.equal(importUrl.searchParams.get("dramaName"), "八仙");
});

test("搜索、续播和切换播放源都会携带当前剧名", async () => {
  const appSource = await fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8");

  assert.match(appSource, /dramaName:\s*item\.title/);
  assert.match(appSource, /dramaName:\s*item\.dramaName/);
  assert.match(appSource, /dramaName:\s*state\.dramaName/);
  assert.match(appSource, /buildImportPath\(detailUrl, sourceId, requestedDramaName\)/);
});

// 续播必须把条目里的集信息以 importSource 认识的 keepEpisode 形状传进去。
// 此前误传 keepEpisodeIndex，无人读取，currentIndex 原样沿用上一部剧的值：
// 看完剧 A 第 5 集再点「继续观看」里的剧 B，剧 B 也从第 5 集开始。
test("续播把最近播放条目的集号/标题/索引交给 importSource 匹配", async () => {
  const appSource = await fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8");
  const recentBlock = appSource.slice(
    appSource.indexOf("async function selectRecentPlay("),
    appSource.indexOf("async function removeRecentPlay("),
  );

  assert.ok(recentBlock, "未找到 selectRecentPlay");
  assert.match(recentBlock, /fromRecent:\s*true/);
  assert.match(
    recentBlock,
    /keepEpisode:\s*\{\s*index:\s*item\.episodeIndex,\s*number:\s*item\.episodeNumber,\s*title:\s*item\.episodeTitle,?\s*\}/,
  );
  // importSource 只认 keepEpisode；任何旁支名字作为选项键传入都会被静默忽略。
  assert.doesNotMatch(appSource, /\bkeepEpisodeIndex\s*:/);
  assert.match(appSource, /if \(options\.keepEpisode\) \{\s*keptEpisodeIndex = findMatchingEpisodeIndex/);
});

test("最近播放重新渲染后会解除清空按钮忙碌态", async () => {
  const { renderRecentPlays } = await import("../public/assets/js/views/recent-view.js");
  const createClassList = () => ({
    add() {},
    remove() {},
  });
  const dom = {
    recentList: {
      innerHTML: "",
      classList: createClassList(),
      removeAttribute() {},
    },
    recentSection: { classList: createClassList() },
    recentMessage: { textContent: "", dataset: {} },
    retryRecentButton: { disabled: true, classList: createClassList() },
    clearRecentButton: { disabled: true, classList: createClassList() },
  };

  renderRecentPlays(dom, [], () => {}, () => {});

  assert.equal(dom.clearRecentButton.disabled, false);
  assert.equal(dom.retryRecentButton.disabled, false);
  assert.equal(dom.recentList.textContent, "还没有播放记录");
});

test("最近播放写入与删除任务严格按触发顺序执行", async () => {
  const { createSerialTaskQueue } = await import("../public/assets/js/core/serial-task-queue.js");
  const enqueue = createSerialTaskQueue();
  const events = [];
  let releaseFirst;
  let markStarted;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const firstStarted = new Promise((resolve) => {
    markStarted = resolve;
  });

  const write = enqueue(async () => {
    events.push("write:start");
    markStarted();
    await firstGate;
    events.push("write:end");
  });
  const remove = enqueue(async () => {
    events.push("remove");
  });

  await firstStarted;
  assert.deepEqual(events, ["write:start"]);
  releaseFirst();
  await Promise.all([write, remove]);
  assert.deepEqual(events, ["write:start", "write:end", "remove"]);
});

test("最近播放卡片使用纵向片单布局，并提供移除动效", async () => {
  const [viewSource, styleSource, templateSource, appSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/views/recent-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/css/search.css"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/templates/search-template.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
  ]);

  assert.doesNotMatch(viewSource, /recent-arrow|arrow\.textContent\s*=\s*["']→["']/);
  assert.match(styleSource, /\.recent-item\.is-removing/);
  assert.match(styleSource, /@keyframes collection-item-remove/);
  assert.match(styleSource, /grid-template-columns: minmax\(0, 1fr\) 44px/);
  assert.doesNotMatch(styleSource, /grid-auto-flow: column/);
  assert.match(templateSource, /role="tablist"/);
  assert.match(templateSource, /id="recentTab"/);
  assert.match(templateSource, /id="watchlistTab"/);
  assert.match(appSource, /function handleLibraryTabKeydown/);
  assert.match(appSource, /ArrowLeft/);
});

test("最近播放移除动效会等待当前卡片动画结束", async () => {
  const { animateRecentRemoval } = await import("../public/assets/js/views/recent-view.js");
  const classes = new Set();
  let animationListener;
  const row = {
    isConnected: true,
    classList: {
      add(className) {
        classes.add(className);
      },
    },
    addEventListener(type, listener) {
      if (type === "animationend") {
        animationListener = listener;
        queueMicrotask(() => listener({ target: row }));
      }
    },
    removeEventListener(type, listener) {
      if (type === "animationend" && animationListener === listener) {
        animationListener = null;
      }
    },
  };

  await animateRecentRemoval(row);

  assert.equal(classes.has("is-removing"), true);
  assert.equal(animationListener, null);
});
