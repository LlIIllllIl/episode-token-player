"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createApp } = require("../src/server/app");
const { loadConfig } = require("../src/server/config");

test("服务初始化会创建全部业务表和访问日志表", async () => {
  const initialized = [];
  let upstreamClosed = false;
  const createStore = (name) => ({
    async initialize() {
      initialized.push(name);
    },
  });
  const accessLogStore = createStore("access_logs");
  accessLogStore.flush = async () => {
    initialized.push("access_logs:flush");
  };
  const server = createApp(
    loadConfig({ PLAYER_TOKEN: "test-token", ACCESS_LOG_FILE: "" }),
    {
      upstreamFetcher: {
        async initialize() {
          initialized.push("upstream_workers");
        },
        close() {
          upstreamClosed = true;
        },
      },
      tskscnService: {},
      catalogService: {},
      recentPlayStore: createStore("recent_plays"),
      watchlistStore: createStore("watchlist_items"),
      announcementStore: createStore("update_announcements"),
      chatUserMessageStore: createStore("chat_user_messages"),
      accessLogStore,
    },
  );

  assert.equal(server.warmup, undefined);
  await server.initialize();
  await server.dispose();

  assert.deepEqual(initialized, [
    "recent_plays",
    "watchlist_items",
    "update_announcements",
    "chat_user_messages",
    "access_logs",
    "upstream_workers",
    "access_logs:flush",
  ]);
  assert.equal(upstreamClosed, true);
});
