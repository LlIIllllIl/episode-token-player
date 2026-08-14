"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("更新公告只把当前公告版本视为已读", async () => {
  const {
    UPDATE_ANNOUNCEMENT_COOKIE,
    hasSeenUpdateAnnouncement,
    readCookieValue,
  } = await import("../public/assets/js/features/update-announcement.js");
  const cookies = `theme=light; ${UPDATE_ANNOUNCEMENT_COOKIE}=recent-plays-20260805; token=ignored`;

  assert.equal(readCookieValue(cookies, UPDATE_ANNOUNCEMENT_COOKIE), "recent-plays-20260805");
  assert.equal(hasSeenUpdateAnnouncement(cookies, "recent-plays-20260805"), true);
  assert.equal(hasSeenUpdateAnnouncement(cookies, "next-announcement"), false);
  assert.equal(hasSeenUpdateAnnouncement(`${UPDATE_ANNOUNCEMENT_COOKIE}=%E0%A4%A`), false);
});

test("更新公告 Cookie 限定路径、有效期和 SameSite", async () => {
  const { createUpdateAnnouncementCookie } = await import(
    "../public/assets/js/features/update-announcement.js"
  );
  const plainCookie = createUpdateAnnouncementCookie("release-2");
  const secureCookie = createUpdateAnnouncementCookie("release-2", { secure: true });

  assert.match(plainCookie, /=release-2/);
  assert.match(plainCookie, /Path=\//);
  assert.match(plainCookie, /Max-Age=31536000/);
  assert.match(plainCookie, /SameSite=Lax/);
  assert.doesNotMatch(plainCookie, /Secure/);
  assert.match(secureCookie, /; Secure$/);
  assert.throws(() => createUpdateAnnouncementCookie("非法 编号"), /编号不正确/);
});

test("更新公告响应会被规范化，HTML 字符保持为普通文本", async () => {
  const { normalizeUpdateAnnouncement } = await import(
    "../public/assets/js/features/update-announcement.js"
  );
  const announcement = normalizeUpdateAnnouncement({
    id: "release-20260805",
    label: "更新公告",
    title: "<img src=x onerror=alert(1)>",
    summary: "数据库公告",
    items: ["<script>alert(1)</script>"],
  });

  assert.equal(announcement.title, "<img src=x onerror=alert(1)>");
  assert.deepEqual(announcement.items, ["<script>alert(1)</script>"]);
  assert.equal(normalizeUpdateAnnouncement({ ...announcement, id: "非法 编号" }), null);
  assert.equal(normalizeUpdateAnnouncement(null), null);
});

test("更新公告模板只提供可访问的动态内容节点", async () => {
  const { createUpdateAnnouncementTemplate } = await import(
    "../public/assets/js/templates/update-announcement-template.js"
  );
  const template = createUpdateAnnouncementTemplate();

  assert.match(template, /role="dialog"/);
  assert.match(template, /aria-modal="true"/);
  assert.match(template, /aria-labelledby="updateAnnouncementTitle"/);
  assert.match(template, /aria-label="关闭更新公告"/);
  assert.match(template, /id="updateAnnouncementLabel"/);
  assert.match(template, /id="updateAnnouncementList"/);
  assert.doesNotMatch(template, /最近播放已上线/);
  assert.match(template, />\s*知道了\s*</);
});

function createFakeDocument() {
  const selectors = new Map();
  const root = {
    activeElement: null,
    cookie: "",
    defaultView: {
      location: { protocol: "http:" },
      matchMedia: () => ({ matches: true }),
      requestAnimationFrame: (callback) => callback(),
      setTimeout: (callback) => {
        callback();
        return 1;
      },
      clearTimeout: () => {},
    },
    addEventListener: () => {},
    createElement: () => createFakeElement(root),
    querySelector: (selector) => selectors.get(selector) || null,
  };

  function register(selector) {
    const element = createFakeElement(root);
    selectors.set(selector, element);
    return element;
  }

  return {
    root,
    elements: {
      overlay: register("#updateAnnouncement"),
      closeButton: register("#updateAnnouncementClose"),
      confirmButton: register("#updateAnnouncementConfirm"),
      label: register("#updateAnnouncementLabel"),
      title: register("#updateAnnouncementTitle"),
      summary: register("#updateAnnouncementSummary"),
      list: register("#updateAnnouncementList"),
      shell: register(".shell"),
      searchInput: register("#searchInput"),
    },
  };
}

function createFakeElement(root) {
  const classes = new Set();
  return {
    children: [],
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
    },
    disabled: false,
    hidden: false,
    inert: false,
    isConnected: true,
    tabIndex: 0,
    textContent: "",
    addEventListener: () => {},
    focus() {
      root.activeElement = this;
    },
    getClientRects: () => [{}],
    replaceChildren(...children) {
      this.children = children;
    },
  };
}

test("更新公告把数据库内容写入 textContent 并在关闭后记录 Cookie", async () => {
  const { mountUpdateAnnouncement, UPDATE_ANNOUNCEMENT_COOKIE } = await import(
    "../public/assets/js/features/update-announcement.js"
  );
  const { root, elements } = createFakeDocument();
  const announcement = {
    id: "release-20260805",
    label: "更新公告",
    title: "<img src=x onerror=alert(1)>",
    summary: "数据库公告",
    items: ["第一项", "<script>alert(1)</script>"],
  };
  const controller = mountUpdateAnnouncement(root);

  assert.equal(controller.showAfterAuth(announcement), true);
  assert.equal(elements.title.textContent, announcement.title);
  assert.deepEqual(elements.list.children.map((item) => item.textContent), announcement.items);
  assert.equal(elements.overlay.hidden, false);
  assert.equal(elements.shell.inert, true);

  controller.dismiss();
  assert.match(root.cookie, new RegExp(`${UPDATE_ANNOUNCEMENT_COOKIE}=release-20260805`));
  assert.equal(elements.overlay.hidden, true);
  assert.equal(elements.shell.inert, false);
  assert.equal(controller.showAfterAuth(announcement), false);
});
