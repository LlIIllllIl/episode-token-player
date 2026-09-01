"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

const CLIENT_ROOT = path.join(__dirname, "../public/assets/js");
const ENTRY = path.join(CLIENT_ROOT, "main.js");

// 只识别静态依赖：`import "x"`、`import ... from "x"`、`export ... from "x"`。
// 动态 import() 的实参是变量，两个正则都不会命中，正是我们要放过的那条路径。
const SIDE_EFFECT_IMPORT = /^[^\S\n]*import\s*["']([^"']+)["']/gm;
const FROM_SPECIFIER = /\bfrom\s*["']([^"']+)["']/g;

function collectSpecifiers(source) {
  const specifiers = new Set();

  for (const pattern of [SIDE_EFFECT_IMPORT, FROM_SPECIFIER]) {
    pattern.lastIndex = 0;
    let match = pattern.exec(source);
    while (match) {
      specifiers.add(match[1]);
      match = pattern.exec(source);
    }
  }

  // importmap 里的裸模块（lit-html、fscreen 等）只由 vidstack 依赖，
  // 静态图里出现即说明播放器被提前拉入，交给下面的断言去暴露。
  return [...specifiers].filter((specifier) => specifier.startsWith("."));
}

async function walkStaticGraph(entry) {
  const visited = new Set();
  const queue = [entry];

  while (queue.length) {
    const current = queue.pop();
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    let source;
    try {
      source = await fs.readFile(current, "utf8");
    } catch {
      // vendor 目录下的文件不参与遍历时可能不存在，缺失即视为叶子。
      continue;
    }

    for (const specifier of collectSpecifiers(source)) {
      const resolved = path.resolve(path.dirname(current), specifier.split("?")[0]);
      queue.push(resolved);
    }
  }

  return visited;
}

test("播放器全栈不出现在首屏静态导入图中", async () => {
  const graph = await walkStaticGraph(ENTRY);
  const relative = [...graph].map((file) => path.relative(CLIENT_ROOT, file));

  // 先确认遍历真的走到了深处，否则下面的“不包含”断言会因空图而假通过。
  assert.ok(relative.includes("app.js"), "静态图应包含 app.js");
  assert.ok(relative.includes("views/player-view.js"), "静态图应包含 player-view.js");
  assert.ok(relative.includes("views/ui-view.js"), "静态图应包含 ui-view.js");
  assert.ok(relative.includes("services/hls-url.js"), "选集渲染需要的纯地址工具应在静态图内");

  const eagerPlayerModules = relative.filter((file) => (
    file.includes("vendor/vidstack")
    || file.includes("vendor/hls-")
    || file === "services/unified-media-player.js"
    || file === "services/hls-playback.js"
    || file === "services/hls-seek-recovery.js"
  ));

  assert.deepEqual(
    eagerPlayerModules,
    [],
    `播放器模块必须保持动态导入，当前被静态拉入：${eagerPlayerModules.join("、")}`,
  );
});

test("懒加载器动态导入播放器并在未加载时安全空转", async () => {
  const [loaderSource, playerViewSource, uiViewSource] = await Promise.all([
    fs.readFile(path.join(CLIENT_ROOT, "services/unified-media-player-loader.js"), "utf8"),
    fs.readFile(path.join(CLIENT_ROOT, "views/player-view.js"), "utf8"),
    fs.readFile(path.join(CLIENT_ROOT, "views/ui-view.js"), "utf8"),
  ]);

  assert.match(loaderSource, /import\(MODULE_URL\)/);
  assert.match(loaderSource, /MODULE_URL = "\.\/unified-media-player\.js\?v=/);
  // 导入失败要清掉缓存的 promise，否则一次网络抖动会永久禁用播放。
  assert.match(loaderSource, /modulePromise = null;\s*throw error;/);
  // 未加载时不得触碰尚未升级的 <media-player> 元素属性。
  assert.match(loaderSource, /loadedModule\?\.clearUnifiedMediaSource\(player\)/);
  // clear 必须让在途的 set 失效，否则导入完成后会在搜索页突然出声。
  assert.match(loaderSource, /export function clearUnifiedMediaSource\(player\) \{\s*\n\s*\/\/[\s\S]*?intentSerial \+= 1;/);

  assert.match(playerViewSource, /const intent = beginPlaybackIntent\(\)/);
  assert.match(playerViewSource, /if \(!isCurrentPlaybackIntent\(intent\)\) \{\s*return;\s*\}/);
  assert.match(playerViewSource, /player\.setUnifiedMediaSource\(dom\.player, url, \{/);
  assert.match(uiViewSource, /preloadUnifiedMediaPlayer\(\)/);
});
