"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

function createClassList() {
  const classes = new Set();
  return {
    add(...names) {
      names.forEach((name) => classes.add(name));
    },
    remove(...names) {
      names.forEach((name) => classes.delete(name));
    },
    contains(name) {
      return classes.has(name);
    },
  };
}

function createDrawerFixture() {
  const listeners = new Map();
  let elements = {};
  const root = {
    activeElement: null,
    defaultView: {
      clearTimeout() {},
      matchMedia() {
        return { matches: true };
      },
      requestAnimationFrame(callback) {
        callback();
        return 1;
      },
      setTimeout(callback) {
        callback();
        return 1;
      },
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    dispatch(type, event) {
      listeners.get(type)?.(event);
    },
    querySelector(selector) {
      return elements[selector] || null;
    },
  };

  function createElement({ hidden = false, tabIndex = 0 } = {}) {
    const attributes = new Map();
    const elementListeners = new Map();
    return {
      disabled: false,
      hidden,
      inert: false,
      isConnected: true,
      tabIndex,
      classList: createClassList(),
      addEventListener(type, listener) {
        elementListeners.set(type, listener);
      },
      closest(selector) {
        if (this.hidden && selector.includes("[hidden]")) {
          return this;
        }
        if (attributes.get("aria-hidden") === "true" && selector.includes("[aria-hidden='true']")) {
          return this;
        }
        return null;
      },
      dispatch(type, event = {}) {
        elementListeners.get(type)?.(event);
      },
      focus() {
        root.activeElement = this;
      },
      getAttribute(name) {
        return attributes.get(name) || null;
      },
      getClientRects() {
        return this.hidden ? [] : [{}];
      },
      querySelectorAll() {
        return this.focusable || [];
      },
      setAttribute(name, value) {
        attributes.set(name, String(value));
      },
    };
  }

  const drawer = createElement({ hidden: true });
  const dialog = createElement({ tabIndex: -1 });
  const openButton = createElement();
  const closeButton = createElement();
  const tabButton = createElement();
  const searchInput = createElement();
  const shell = createElement();
  dialog.focusable = [closeButton, tabButton];
  elements = {
    "#libraryDrawer": drawer,
    "#libraryDrawerPanel": dialog,
    "#openLibraryButton": openButton,
    "#closeLibraryButton": closeButton,
    "#searchInput": searchInput,
    ".shell": shell,
  };

  return {
    closeButton,
    drawer,
    openButton,
    root,
    shell,
    tabButton,
  };
}

test("片单抽屉模板提供独立入口、对话框和标签页", async () => {
  const { createLibraryDrawerTemplate, createSearchTemplate } = await import(
    "../public/assets/js/templates/search-template.js"
  );
  const [searchTemplate, drawerTemplate, styleSource] = await Promise.all([
    createSearchTemplate(),
    createLibraryDrawerTemplate(),
    fs.readFile(path.join(__dirname, "../public/assets/css/search.css"), "utf8"),
  ]);

  assert.match(searchTemplate, /id="openLibraryButton"/);
  assert.match(searchTemplate, /aria-controls="libraryDrawer"/);
  assert.doesNotMatch(searchTemplate, /libraryTotalCount|library-trigger-count/);
  assert.match(drawerTemplate, /id="libraryDrawerPanel"/);
  assert.match(drawerTemplate, /role="dialog"/);
  assert.match(drawerTemplate, /aria-modal="true"/);
  assert.match(drawerTemplate, /id="closeLibraryButton"/);
  assert.match(drawerTemplate, /role="tablist"/);
  assert.match(styleSource, /\.library-drawer-head[\s\S]*background: var\(--stage-ink/);
  assert.match(styleSource, /\.watchlist-item \{[\s\S]*border-left: 4px solid var\(--wang-pink-deep/);
  assert.doesNotMatch(styleSource, /#fff0c5|#e4f1f6|#e5f3dc/);
});

test("片单抽屉会锁定背景、支持 Esc 和遮罩关闭，并恢复入口焦点", async () => {
  const { mountLibraryDrawer } = await import("../public/assets/js/features/library-drawer.js");
  const fixture = createDrawerFixture();
  fixture.openButton.focus();
  const controller = mountLibraryDrawer(fixture.root);

  assert.equal(fixture.openButton.getAttribute("aria-expanded"), "false");
  fixture.openButton.dispatch("click");
  assert.equal(controller.isOpen(), true);
  assert.equal(fixture.drawer.hidden, false);
  assert.equal(fixture.shell.inert, true);
  assert.equal(fixture.openButton.getAttribute("aria-expanded"), "true");
  assert.equal(fixture.root.activeElement, fixture.closeButton);

  fixture.root.dispatch("keydown", {
    key: "Tab",
    preventDefault() {},
  });
  assert.equal(fixture.root.activeElement, fixture.tabButton);
  fixture.root.dispatch("keydown", {
    key: "Tab",
    shiftKey: true,
    preventDefault() {},
  });
  assert.equal(fixture.root.activeElement, fixture.closeButton);

  let prevented = false;
  fixture.root.dispatch("keydown", {
    key: "Escape",
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(controller.isOpen(), false);
  assert.equal(fixture.drawer.hidden, true);
  assert.equal(fixture.shell.inert, false);
  assert.equal(fixture.root.activeElement, fixture.openButton);

  fixture.openButton.dispatch("click");
  fixture.drawer.dispatch("click", { target: fixture.drawer });
  assert.equal(fixture.drawer.hidden, true);
  assert.equal(fixture.openButton.getAttribute("aria-expanded"), "false");
});

test("片单抽屉只在每次真正打开时通知延迟加载", async () => {
  const { mountLibraryDrawer } = await import("../public/assets/js/features/library-drawer.js");
  const fixture = createDrawerFixture();
  let openCount = 0;
  const controller = mountLibraryDrawer(fixture.root, {
    onOpen() {
      openCount += 1;
    },
  });

  fixture.openButton.dispatch("click");
  fixture.openButton.dispatch("click");
  assert.equal(openCount, 1);

  controller.close({ immediate: true, restoreFocus: false });
  fixture.openButton.dispatch("click");
  assert.equal(openCount, 2);
});

test("首页切换不再预取片单，片单加载由抽屉打开回调触发", async () => {
  const appSource = await fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8");
  const searchPageStart = appSource.indexOf("function openSearchPage");
  const searchPageEnd = appSource.indexOf("function persistCurrentPlaylist", searchPageStart);
  const searchPageSource = appSource.slice(searchPageStart, searchPageEnd);

  assert.doesNotMatch(searchPageSource, /loadWatchlist|loadRecentPlays/);
  assert.match(appSource, /mountLibraryDrawer\(document, \{ onOpen: loadLibraryOnOpen \}\)/);
});
