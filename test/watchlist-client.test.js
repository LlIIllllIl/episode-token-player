"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

const ITEM = {
  id: "a".repeat(64),
  detailUrl: "/dytt/vod/101.html",
  dramaName: "繁花",
  updatedAt: 10,
};

test("前端待看模型会规范化、去重并把最新条目置顶", async () => {
  const {
    canonicalWatchlistUrl,
    findWatchlistItem,
    mergeWatchlistItem,
    normalizeWatchlistItems,
  } = await import("../public/assets/js/core/watchlist.js");
  const second = {
    ...ITEM,
    id: "b".repeat(64),
    detailUrl: "/dytt/vod/102.html",
    dramaName: "漫长的季节",
    updatedAt: 20,
  };
  const sameDramaFromNewUrl = {
    ...ITEM,
    id: "c".repeat(64),
    detailUrl: "/dytt/vod/103.html",
    updatedAt: 30,
  };

  const normalized = normalizeWatchlistItems([ITEM, second, sameDramaFromNewUrl, { broken: true }]);
  assert.deepEqual(normalized.map((item) => item.id), [sameDramaFromNewUrl.id, second.id]);
  assert.equal(canonicalWatchlistUrl(`${ITEM.detailUrl}#other`), "");
  assert.equal(canonicalWatchlistUrl("/gs/vod/44327.html"), "/gs/vod/44327.html");
  assert.equal(canonicalWatchlistUrl("/gs/vod/44327.html?source=other"), "");
  assert.equal(canonicalWatchlistUrl("https://api.example/gs/vod/44327.html"), "");
  assert.equal(findWatchlistItem(normalized, ITEM.detailUrl), null);
  assert.equal(findWatchlistItem(normalized, sameDramaFromNewUrl.detailUrl)?.dramaName, "繁花");

  const merged = mergeWatchlistItem(normalized, { ...second, dramaName: "新剧", updatedAt: 40 });
  assert.deepEqual(merged.map((item) => item.id), [second.id, sameDramaFromNewUrl.id]);
  assert.equal(merged[0].dramaName, "新剧");
});

// 搜索结果卡片原先自建了一套「待看 / 已加入」短文案，点击后 app.js 又用
// renderWatchlistToggle 整块重绘成「加入待看 / 已加入待看」，用户会看到按钮
// 凭空变长。这里驱动真实模块，固定两条路径产出完全相同的按钮。
test("搜索结果按钮在首屏与点击后使用同一套文案和状态", async () => {
  const { renderWatchlistToggle } = await import("../public/assets/js/views/watchlist-view.js");

  // 最小 DOM 替身：renderWatchlistToggle 只用到 createElement / replaceChildren /
  // append / setAttribute / classList，不触碰布局或事件。
  const createElement = (tagName) => {
    const node = {
      tagName,
      children: [],
      attributes: {},
      className: "",
      textContent: "",
      classList: {
        set: new Set(),
        toggle(name, force) {
          const on = force ?? !this.set.has(name);
          if (on) this.set.add(name); else this.set.delete(name);
          return on;
        },
        contains(name) { return this.set.has(name); },
      },
      setAttribute(name, value) { this.attributes[name] = String(value); },
      getAttribute(name) { return this.attributes[name] ?? null; },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
    };
    return node;
  };

  // renderWatchlistToggle 直接引用全局 document 创建子节点，注入替身即可；
  // 用完还原，避免影响同文件其他用例。
  const originalDocument = globalThis.document;
  globalThis.document = { createElement };
  try {
    const build = (active) => {
      const button = createElement("button");
      renderWatchlistToggle(button, active);
      return button;
    };
    const snapshot = (button) => ({
      label: button.children.find((child) => child.className === "watchlist-label")?.textContent,
      icon: button.children.find((child) => child.className === "watchlist-icon")?.textContent,
      pressed: button.getAttribute("aria-pressed"),
      title: button.title,
      active: button.classList.contains("is-active"),
    });

    // 未收藏：文案必须与右键菜单、播放页按钮统一为「加入待看」。
    assert.deepEqual(snapshot(build(false)), {
      label: "加入待看", icon: "☆", pressed: "false", title: "加入待看", active: false,
    });
    // 已收藏：必须带上 is-active，否则首屏收藏过的卡片没有任何高亮。
    assert.deepEqual(snapshot(build(true)), {
      label: "已加入待看", icon: "★", pressed: "true", title: "移出待看", active: true,
    });

    // 重复渲染（点击后 refreshWatchlistButtons 走的路径）必须幂等。
    const button = build(false);
    renderWatchlistToggle(button, true);
    assert.equal(button.children.length, 2, "重绘不能累积子节点");
    assert.deepEqual(snapshot(button), snapshot(build(true)));
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test("待看 UI 使用独立按钮和 API 路径，避免结果卡片嵌套按钮", async () => {
  const [searchSource, templateSource, playerTemplateSource, uiSource, appSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/views/search-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/templates/search-template.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/templates/player-template.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/ui-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
  ]);

  assert.match(searchSource, /article\.className = "result-item"/);
  assert.match(searchSource, /className = "result-play"/);
  assert.match(searchSource, /result-watchlist-toggle/);
  // 契约：搜索卡片必须委托共享渲染器（watchlist-view 的 renderWatchlistToggle），
  // 否则点击后 app.js 的 refreshWatchlistButtons 会把按钮整块重绘成另一套文案，
  // 用户看到「待看」点一下变成「加入待看」。这里禁止 search-view 自带标签文案。
  assert.match(searchSource, /import \{[^}]*renderWatchlistToggle[^}]*\} from "\.\/watchlist-view\.js/);
  assert.doesNotMatch(searchSource, /watchlist-label/);
  assert.doesNotMatch(searchSource, /"已加入"|'已加入'|"待看"|'待看'/);
  assert.match(templateSource, /id="librarySection"/);
  assert.match(templateSource, /id="watchlistTab"/);
  assert.match(templateSource, /id="watchlistSection"/);
  assert.match(playerTemplateSource, /id="watchlistButton"/);
  assert.match(uiSource, /\.result-item button, \.source-switch/);
  assert.match(appSource, /apiRequest\("\/api\/watchlist"/);
  assert.match(appSource, /apiRequest\(`\/api\/watchlist\/\$\{encodeURIComponent/);
});
