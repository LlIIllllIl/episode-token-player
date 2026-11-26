"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const test = require("node:test");

// No app bootstrap, API, database, external covers, or media requests. Browser
// tests are opt-in when Playwright is not installed in the project's toolchain:
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright node --test --test-concurrency=1 test/ui-enhancements.test.js
let chromium;
try {
  ({ chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright"));
} catch (error) {
  if (process.env.PLAYWRIGHT_MODULE) throw error;
}

const publicDir = path.resolve(__dirname, "../public");
const mime = { ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

async function createHarness() {
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (pathname === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/assets/css/tokens.css"><link rel="stylesheet" href="/assets/css/base.css">
        <link rel="stylesheet" href="/assets/css/player.css"><link rel="stylesheet" href="/assets/css/search.css">
        <link rel="stylesheet" href="/assets/css/responsive.css"><link rel="stylesheet" href="/assets/css/enhancements.css">
        <body><button id="outside">页面入口</button><section id="searchPage"><div id="searchResults"></div></section>
        <section id="playerPanel" class="player-grid"><article class="player-card"><div class="video-frame">
        <media-player id="player"><media-provider></media-provider><button data-player-control>控制条</button></media-player>
        <iframe id="webPlayer" class="hidden"></iframe></div><div class="now-row"><h2 id="nowTitle"></h2><p id="playerStatus"></p></div></article>
        <aside class="playlist-card"><div class="episode-body"><h3 id="episodeCount"></h3><div id="episodeList" class="episode-list" role="listbox" aria-label="选集"></div></div></aside></section>
        <script type="module">
        window.view = await import('/assets/js/views/player-view.js');
        window.searchView = await import('/assets/js/views/search-view.js');
        window.gestures = await import('/assets/js/features/touch-gestures.js');
        window.drawerModule = await import('/assets/js/features/episode-drawer.js');
        window.dom = Object.fromEntries([...document.querySelectorAll('[id]')].map(el => [el.id, el]));
        window.state = { episodes: Array.from({length: 500}, (_, index) => ({number: index + 1, title: '第 ' + (index + 1) + ' 集', playUrl: 'https://example.invalid/episode/' + index})), currentIndex: 250, currentSourceId: 'one', sourceDetail: {detailUrl: 'https://example.invalid/drama/1'} };
        window.plays = [];
        window.renderEpisodes = (options = {}) => view.renderEpisodes(dom, state, (index, autoplay) => plays.push([index, autoplay]), options);
        window.touch = (target, type, points = [], changed = points) => {
          const make = (p) => new Touch({identifier: p.id || 1, target, clientX: p.x, clientY: p.y});
          target.dispatchEvent(new TouchEvent(type, {bubbles: true, cancelable: true, touches: points.map(make), targetTouches: points.map(make), changedTouches: changed.map(make)}));
        };
        window.ready = true;
        </script></body></html>`);
      return;
    }
    if (pathname === "/assets/js/services/unified-media-player.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(`export function setUnifiedMediaSource(player, url, options) { window.attachedOptions = options; player.dataset.playbackUrl = url; }
        export function clearUnifiedMediaSource(player) { delete player.dataset.playbackUrl; }`);
      return;
    }
    if (!pathname.startsWith("/assets/")) {
      res.writeHead(404).end();
      return;
    }
    const file = path.resolve(publicDir, `.${pathname}`);
    if (!file.startsWith(`${publicDir}${path.sep}`)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await fs.readFile(file);
      res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

test("UI enhancements use real DOM behavior in one serial browser session", { skip: !chromium && "Set PLAYWRIGHT_MODULE to run the offline browser suite" }, async (t) => {
  const { server, origin } = await createHarness();
  let browser;
  t.after(async () => {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await context.route("**/*", route => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith("data:")) return route.continue();
    errors.push(`Unexpected external request: ${url}`);
    return route.abort();
  });
  async function reset(width = 1100, height = 800) {
    await page.setViewportSize({ width, height });
    await page.goto(origin);
    await page.waitForFunction(() => window.ready);
  }

  await t.test("500 episodes mount complete visible grid rows with logical ARIA positions", async () => {
    await reset();
    const result = await page.evaluate(() => {
      renderEpisodes();
      const buttons = [...dom.episodeList.querySelectorAll('.episode-button')];
      const active = dom.episodeList.querySelector('[aria-current="true"]');
      const viewport = dom.episodeList.closest('.episode-body');
      const rows = [...dom.episodeList.querySelectorAll('.episode-virtual-row')];
      // 列数由 CSS 网格决定（随视口变化），测试按实测值推导，不绑定布局常量。
      const columns = rows[0]?.children.length || 0;
      return { count: buttons.length, first: +buttons[0].dataset.index, active: active?.dataset.index, columns,
        positions: buttons.every(b => +b.getAttribute('aria-posinset') === +b.dataset.index + 1 && b.getAttribute('aria-setsize') === '500'),
        // 虚拟化只渲染视口附近的行，不会渲染到第 499 集；这里校验已渲染的
        // 每一行都补齐到列数，且索引连续（回收时不能留下空洞）。
        completeRows: columns > 0 && rows.every(row => row.children.length === columns)
          && rows.every((row, i) => i === 0
            || +row.firstElementChild.dataset.index === +rows[i - 1].lastElementChild.dataset.index + 1),
        visible: active.getBoundingClientRect().top >= viewport.getBoundingClientRect().top && active.getBoundingClientRect().bottom <= viewport.getBoundingClientRect().bottom };
    });
    assert.ok(result.columns >= 2, `网格至少应有 2 列，实际 ${result.columns}`);
    assert.ok(result.count < 60 && result.count >= 9, JSON.stringify(result));
    assert.ok(result.first > 0);
    assert.equal(result.active, "250");
    assert.equal(result.positions, true);
    assert.equal(result.completeRows, true);
    assert.equal(result.visible, true, JSON.stringify(result));
  });

  await t.test("arrows and Home/End focus logical episodes without playing or losing focus", async () => {
    const activeIndex = () => page.evaluate(() => document.activeElement.dataset.index);
    // 上下移动的步长就是当前网格列数，不能在测试里写死。
    const step = await page.evaluate(() => dom.episodeList.querySelector('.episode-virtual-row').children.length);
    await page.locator('.episode-button[data-index="250"]').focus();
    let cursor = 250;
    for (const [key, expected] of [
      ['ArrowRight', String(++cursor)],
      ['ArrowDown', String(cursor += step)],
      ['ArrowLeft', String(--cursor)],
      ['ArrowUp', String(cursor -= step)],
      ['End', String(cursor = 499)], ['ArrowRight', '499'],
      ['Home', String(cursor = 0)], ['ArrowUp', '0'],
    ]) {
      await page.keyboard.press(key);
      assert.equal(await activeIndex(), expected, key);
    }
    assert.deepEqual(await page.evaluate(() => plays), []);
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => plays), [[0, true]]);
    await page.keyboard.press('Space');
    assert.deepEqual(await page.evaluate(() => plays), [[0, true]], '空格不应重新激活选集并弹出续播提示');
    await page.evaluate(() => { dom.episodeList.closest('.episode-body').scrollTop = 5000; });
    await page.waitForTimeout(60);
    assert.equal(await activeIndex(), '0', 'scrolling must not remove the focused row');
  });

  await t.test("offscreen state changes address dataset index and survive recycling", async () => {
    await page.locator('#outside').focus();
    const result = await page.evaluate(() => {
      state.currentIndex = 410;
      view.setPlaybackResolving(dom, state, 410);
      view.setPlaybackError(dom, state, 411, 'fixture error');
      const active = dom.episodeList.querySelector('[data-index="410"]');
      const error = dom.episodeList.querySelector('[data-index="411"]');
      return { active: active?.getAttribute('aria-current'), resolving: active?.dataset.state, error: error?.dataset.state,
        wrong: [...dom.episodeList.querySelectorAll('.episode-button.error')].some(b => b.dataset.index !== '411') };
    });
    assert.deepEqual(result, { active: 'true', resolving: 'resolving', error: 'error', wrong: false });
    await page.evaluate(() => { dom.episodeList.closest('.episode-body').scrollTop = 0; });
    await page.waitForTimeout(60);
    await page.evaluate(() => { state.currentIndex = 411; view.refreshActiveEpisode(dom, state); });
    assert.equal(await page.locator('.episode-button[data-index="411"]').getAttribute('data-state'), 'error');
  });

  await t.test("ResizeObserver recomputes columns and keeps the current episode visible", async () => {
    await page.setViewportSize({ width: 760, height: 800 });
    await page.waitForTimeout(100);
    const result = await page.evaluate(() => {
      const active = dom.episodeList.querySelector('[aria-current="true"]');
      const body = dom.episodeList.closest('.episode-body');
      const rect = active.getBoundingClientRect();
      return { rows: [...dom.episodeList.querySelectorAll('.episode-virtual-row')].map(row => row.children.length),
        visible: rect.top >= body.getBoundingClientRect().top && rect.bottom <= body.getBoundingClientRect().bottom };
    });
    assert.ok(result.rows.some(count => count > 3));
    assert.equal(result.visible, true);
    await page.locator('[aria-current="true"]').focus();
    const step = await page.locator('.episode-virtual-row').first().evaluate(row => row.children.length);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => +document.activeElement.dataset.index), 411 + step);
  });

  await t.test("loading replaces obsolete episodes with noninteractive skeletons and destroys listeners", async () => {
    const result = await page.evaluate(() => {
      view.renderEpisodesLoading(dom);
      return { buttons: dom.episodeList.querySelectorAll('button').length, busy: dom.episodeList.getAttribute('aria-busy'),
        skeletons: dom.episodeList.querySelectorAll('.episode-skeleton').length };
    });
    assert.deepEqual(result, { buttons: 0, busy: 'true', skeletons: 12 });
    await page.evaluate(() => dom.episodeList.closest('.episode-body').dispatchEvent(new Event('scroll')));
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.waitForTimeout(60);
    assert.equal(await page.locator('.episode-button').count(), 0);
    await page.evaluate(() => { state.episodes = state.episodes.slice(0, 24); state.currentIndex = 4; renderEpisodes(); });
    assert.equal(await page.locator('.episode-button').count(), 24);
    assert.equal(await page.locator('#episodeList').getAttribute('aria-busy'), null);
    await page.locator('.episode-button[data-index="4"]').focus();
    // 24 集未触发虚拟化（阈值 100），没有 .episode-virtual-row 可数。
    // 按 rect.top 数同一行的按钮会漏掉激活态（它有额外位移），因此直接读
    // 计算样式：grid-template-columns 的计算值已展开为逐列像素轨道。
    const rowStep = await page.evaluate(() => (
      getComputedStyle(dom.episodeList).gridTemplateColumns.split(/\s+/).filter(Boolean).length
    ));
    await page.keyboard.press('ArrowDown');
    assert.equal(
      await page.evaluate(() => document.activeElement.dataset.index),
      String(4 + rowStep),
    );
  });

  await t.test("search loading and cover load/error/empty states clean up correctly", async () => {
    await reset();
    const result = await page.evaluate(async () => {
      searchView.renderSearchLoading(dom);
      const skeletons = dom.searchResults.querySelectorAll('.result-skeleton').length;
      const busy = dom.searchResults.getAttribute('aria-busy');
      window.searchOptions = { onToggleWatchlist: item => { window.toggled = item.detailUrl; } };
      const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>');
      searchView.renderSearchResults(dom, [{ title: '成功', cover: svg, detailUrl: 'https://example.invalid/one' }, { title: '失败', cover: 'data:image/png;base64,bm90LXBuZw==', detailUrl: 'https://example.invalid/two' }, { title: '空白', detailUrl: 'https://example.invalid/three' }], {}, () => { window.selected = true; }, () => {}, () => {}, searchOptions);
      await new Promise(resolve => setTimeout(resolve, 150));
      const covers = [...dom.searchResults.querySelectorAll('.result-cover')];
      return { skeletons, busy, afterBusy: dom.searchResults.getAttribute('aria-busy'), loading: dom.searchResults.classList.contains('is-loading'),
        loaded: covers[0].classList.contains('is-loaded'), failed: covers[1].classList.contains('is-empty'), errorImages: covers[1].querySelectorAll('img').length,
        emptyImages: covers[2].querySelectorAll('img').length, emptyText: covers[2].textContent, opacity: getComputedStyle(covers[0].querySelector('img')).opacity };
    });
    assert.ok(result.skeletons >= 3);
    assert.equal(result.busy, 'true');
    assert.equal(result.afterBusy, null);
    assert.equal(result.loading, false);
    assert.equal(result.loaded, true);
    assert.equal(result.failed, true);
    assert.equal(result.errorImages, 0);
    assert.equal(result.emptyImages, 0);
    assert.equal(result.emptyText, '暂无剧照');
    await page.waitForTimeout(220);
    assert.equal(await page.locator('.result-cover img').evaluate(img => getComputedStyle(img).opacity), '1');
  });

  await t.test("search long press opens actions but never also selects the card", async () => {
    await page.evaluate(() => touch(dom.searchResults.querySelector('.result-play'), 'touchstart', [{x: 80, y: 80}]));
    await page.waitForTimeout(620);
    await page.evaluate(() => {
      const target = dom.searchResults.querySelector('.result-play');
      touch(target, 'touchend', [], [{x: 80, y: 80}]);
      target.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1}));
    });
    assert.equal(await page.evaluate(() => Boolean(window.selected)), false);
    assert.equal(await page.getByRole('menuitem', { name: '加入待看', exact: true }).count(), 1);
    assert.equal(await page.getByRole('menuitem', { name: '复制地址', exact: true }).count(), 1);
    await page.getByRole('menuitem', { name: '加入待看', exact: true }).click();
    assert.equal(await page.evaluate(() => window.toggled), 'https://example.invalid/one');
    await page.locator('.result-play').first().click();
    assert.equal(await page.evaluate(() => window.selected), true, 'the next normal click must work');
    await page.evaluate(() => { searchView.renderSearchLoading(dom); searchView.renderSearchResults(dom, [], {}, () => {}, () => {}, () => {}); });
    assert.equal(await page.locator('[role="menu"]').count(), 0);
    assert.equal(await page.locator('#searchResults').getAttribute('aria-busy'), null);
  });

  await t.test("single-finger horizontal seek clamps by ten seconds and ignores controls/fullscreen/multitouch", async () => {
    await reset();
    const result = await page.evaluate(() => {
      const player = dom.player;
      player.currentTime = 45;
      player.duration = 50;
      window.gestureController = gestures.mountTouchGestures(player);
      const swipe = (target = player, points) => {
        touch(target, 'touchstart', [{x: 100, y: 100}]);
        if (points) touch(target, 'touchstart', points);
        touch(target, 'touchmove', [{x: 180, y: 105}]);
        touch(target, 'touchend', [], [{x: 180, y: 105}]);
      };
      swipe();
      const clamped = player.currentTime;
      player.currentTime = 20;
      swipe(player.querySelector('button'));
      const control = player.currentTime;
      player.setAttribute('data-fullscreen', ''); swipe(); player.removeAttribute('data-fullscreen');
      const fullscreen = player.currentTime;
      swipe(player, [{x: 100, y: 100, id: 1}, {x: 200, y: 100, id: 2}]);
      const multi = player.currentTime;
      touch(player, 'touchstart', [{x: 180, y: 100}]);
      touch(player, 'touchmove', [{x: 100, y: 102}]);
      touch(player, 'touchend', [], [{x: 100, y: 102}]);
      const back = player.currentTime;
      gestureController.destroy(); swipe();
      return {clamped, control, fullscreen, multi, back, destroyed: player.currentTime};
    });
    assert.deepEqual(result, {clamped: 50, control: 20, fullscreen: 20, multi: 20, back: 10, destroyed: 10});
  });

  await t.test("episode menu marks device-local identity and shares the chosen logical episode", async () => {
    await reset();
    await page.evaluate(() => { renderEpisodes({ onShareEpisode: (episode, index) => { window.sharedIndex = index; } }); });
    await page.locator('.episode-button[data-index="250"]').focus();
    await page.keyboard.press('Shift+F10');
    // 聚焦引起的滚动事件可能在下一帧才到达。菜单的滚动关闭逻辑必须
    // 判断锚点是否真的移动，否则键盘打开会一闪而过；这里显式等待，
    // 让回归在真实时序下暴露。
    await page.waitForTimeout(150);
    assert.equal(await page.locator('[role="menu"]').count(), 1, '菜单必须保持打开');
    await page.getByRole('menuitem', { name: '标记本设备已看', exact: true }).click();
    assert.equal(await page.locator('.episode-button[data-index="250"]').getAttribute('data-watched'), 'true');
    assert.match(await page.locator('.episode-button[data-index="250"]').getAttribute('aria-label'), /本设备已看/);
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: '分享本集', exact: true }).click();
    assert.equal(await page.evaluate(() => sharedIndex), 250);
    await page.evaluate(() => { state.currentSourceId = 'two'; renderEpisodes(); });
    assert.equal(await page.locator('.episode-button[data-index="250"]').getAttribute('data-watched'), 'false');
    await page.evaluate(() => { state.currentSourceId = 'one'; renderEpisodes(); });
    assert.equal(await page.locator('.episode-button[data-index="250"]').getAttribute('data-watched'), 'true');
    await page.reload();
    await page.waitForFunction(() => window.ready);
    await page.evaluate(() => renderEpisodes());
    assert.equal(await page.locator('.episode-button[data-index="250"]').getAttribute('data-watched'), 'true');
  });

  await t.test("pull refresh only claims downward page-top gestures, not nested scroll or multitouch", async () => {
    await reset();
    const result = await page.evaluate(async () => {
      window.refreshes = 0;
      const root = dom.searchPage;
      const target = document.createElement('p');
      target.textContent = '下拉区域';
      root.appendChild(target);
      const nested = document.createElement('div');
      nested.style.cssText = 'height:40px; overflow:auto';
      const child = document.createElement('p');
      child.style.height = '200px';
      nested.appendChild(child); root.appendChild(nested);
      const controller = gestures.mountPullToRefresh(root, { onRefresh: () => { refreshes++; } });
      const pull = (node, multi = false) => {
        touch(node, 'touchstart', [{x: 100, y: 20}]);
        if (multi) touch(node, 'touchstart', [{x: 100, y: 20}, {x: 160, y: 20, id: 2}]);
        touch(node, 'touchmove', [{x: 100, y: 130}]);
        touch(node, 'touchend', [], [{x: 100, y: 130}]);
      };
      pull(child); const nestedCount = refreshes;
      pull(target, true); const multiCount = refreshes;
      pull(target); await Promise.resolve(); const topCount = refreshes;
      document.body.style.minHeight = '3000px'; window.scrollTo(0, 400);
      pull(target); const scrolledCount = refreshes;
      window.scrollTo(0, 0);
      controller.destroy(); pull(target);
      return { nestedCount, multiCount, topCount, scrolledCount, afterDestroy: refreshes, hints: root.querySelectorAll('.pull-refresh-hint').length };
    });
    assert.deepEqual(result, { nestedCount: 0, multiCount: 0, topCount: 1, scrolledCount: 1, afterDestroy: 1, hints: 0 });
  });

  await t.test("pull refresh uses the real app shell scroll position rather than window alone", async () => {
    await reset();
    const result = await page.evaluate(async () => {
      const shell = document.createElement('div');
      shell.className = 'shell'; shell.style.cssText = 'height:180px; overflow:auto';
      dom.searchPage.before(shell); shell.appendChild(dom.searchPage);
      const target = document.createElement('p');
      target.style.height = '600px'; dom.searchPage.appendChild(target);
      let refreshes = 0;
      const controller = gestures.mountPullToRefresh(dom.searchPage, { onRefresh: () => { refreshes++; } });
      const pull = () => {
        touch(target, 'touchstart', [{x: 100, y: 20}]);
        touch(target, 'touchmove', [{x: 100, y: 130}]);
        touch(target, 'touchend', [], [{x: 100, y: 130}]);
      };
      shell.scrollTop = 150; pull(); const scrolled = refreshes;
      shell.scrollTop = 0; pull(); await Promise.resolve(); const top = refreshes;
      controller.destroy();
      return {scrolled, top};
    });
    assert.deepEqual(result, {scrolled: 0, top: 1});
  });

  await t.test("virtual list destroy disconnects ResizeObserver and cancels queued scrolling", async () => {
    await reset();
    const result = await page.evaluate(async () => {
      const Original = window.ResizeObserver;
      let observed = 0, disconnected = 0;
      window.ResizeObserver = class extends Original {
        observe(...args) { observed++; return super.observe(...args); }
        disconnect() { disconnected++; return super.disconnect(); }
      };
      renderEpisodes();
      dom.episodeList.closest('.episode-body').dispatchEvent(new Event('scroll'));
      view.destroyEpisodeList(dom);
      dom.episodeList.replaceChildren();
      dom.episodeList.style.width = '240px';
      dispatchEvent(new Event('resize'));
      await new Promise(resolve => setTimeout(resolve, 50));
      window.ResizeObserver = Original;
      return { observed, disconnected, buttons: dom.episodeList.querySelectorAll('button').length, virtual: dom.episodeList.classList.contains('is-virtualized') };
    });
    assert.deepEqual(result, { observed: 2, disconnected: 1, buttons: 0, virtual: false });
  });

  await t.test("playback progress predicate and future callback options use the original ready contract", async () => {
    await reset();
    const result = await page.evaluate(async () => {
      const checks = [view.supportsPlaybackProgress({url: 'https://example.invalid/a.m3u8'}), view.supportsPlaybackProgress({url: 'https://example.invalid/a.mp4'}), view.supportsPlaybackProgress({url: 'https://example.invalid/player?id=1'}), view.supportsPlaybackProgress({url: 'https://example.invalid/player', mediaUrl: 'https://example.invalid/a.m3u8'})];
      let ready = 0, errors = 0;
      const onReady = () => { ready++; };
      const onTimeout = () => {};
      state.episodes = [{url: 'https://example.invalid/a.mp4', title: 'fixture'}];
      state.currentIndex = 0;
      renderEpisodes();
      view.playEpisode(dom, state, () => {}, 0, false, payload => { errors++; window.errorPayload = payload; }, {startTime: 27, onReady, onTimeout});
      for (let index = 0; index < 50 && !window.attachedOptions; index++) await new Promise(resolve => setTimeout(resolve, 10));
      const before = ready;
      const forwarded = attachedOptions.onReady === onReady && attachedOptions.onTimeout === onTimeout;
      attachedOptions.onReady();
      attachedOptions.onError(new Error('fixture decode failure'));
      return {checks, before, after: ready, forwarded, startTime: attachedOptions.startTime, errors, errorIndex: errorPayload.index, sourceId: errorPayload.sourceId};
    });
    assert.deepEqual(result, {checks: [true, true, false, true], before: 0, after: 1, forwarded: true, startTime: 27, errors: 1, errorIndex: 0, sourceId: 'one'});
  });

  await t.test("lazy player import failures report context and never call ready", async () => {
    await reset();
    await page.route('**/services/unified-media-player.js?*', route => route.fulfill({contentType: 'text/javascript', body: 'throw new Error("fixture loader failure")'}));
    const result = await page.evaluate(async () => {
      let ready = 0, payload;
      state.episodes = [{url: 'https://example.invalid/a.mp4', title: 'fixture'}];
      state.currentIndex = 0; renderEpisodes();
      view.playEpisode(dom, state, () => {}, 0, false, value => { payload = value; }, {onReady: () => { ready++; }});
      for (let index = 0; index < 50 && !payload; index++) await new Promise(resolve => setTimeout(resolve, 10));
      return { ready, index: payload?.index, sourceId: payload?.sourceId, episodeUrl: payload?.episodeUrl, error: payload?.error.message };
    });
    await page.unroute('**/services/unified-media-player.js?*');
    assert.deepEqual(result, {ready: 0, index: 0, sourceId: 'one', episodeUrl: 'https://example.invalid/a.mp4', error: 'fixture loader failure'});
  });

  await t.test("mobile drawer moves the original card, restores focus and returns it on desktop resize", async () => {
    await reset(390, 800);
    await page.evaluate(() => { renderEpisodes(); window.originalCard = dom.episodeList.closest('.playlist-card'); window.drawer = drawerModule.mountEpisodeDrawer(dom); });
    await page.getByRole('button', { name: '打开选集', exact: true }).click();
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => document.querySelector('dialog').contains(originalCard)), true);
    assert.equal(await page.locator('#episodeList').count(), 1);
    assert.equal(await page.evaluate(() => document.querySelector('dialog').contains(document.activeElement)), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => drawer.isOpen()), false);
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('episode-drawer-trigger')), true);
    await page.getByRole('button', { name: '打开选集', exact: true }).click();
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => originalCard.parentElement === dom.playerPanel && !originalCard.hidden && !drawer.isOpen()), true);
    await page.evaluate(() => drawer.destroy());
    assert.equal(await page.locator('.episode-drawer').count(), 0);
    assert.equal(await page.locator('.episode-drawer-trigger').count(), 0);
  });

  await t.test("explicit fullscreen control requests fullscreen only in its click handler", async () => {
    await reset(800, 480);
    const result = await page.evaluate(() => {
      window.fullscreenRequests = 0;
      dom.player.enterFullscreen = () => { fullscreenRequests++; return Promise.resolve(); };
      window.fullscreenButton = gestures.mountFullscreenButton(dom.player, { container: dom.playerPanel.querySelector('.now-row') });
      dispatchEvent(new Event('resize'));
      dispatchEvent(new Event('orientationchange'));
      return fullscreenRequests;
    });
    assert.equal(result, 0);
    await page.getByRole('button', { name: '全屏播放', exact: true }).click();
    assert.equal(await page.evaluate(() => fullscreenRequests), 1);
    await page.evaluate(() => fullscreenButton.destroy());
    assert.equal(await page.getByRole('button', { name: '全屏播放', exact: true }).count(), 0);
  });

  assert.deepEqual(errors, [], 'No uncaught browser errors, missing modules, or external requests');
});
