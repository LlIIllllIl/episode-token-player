"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createChatUserMessageStore,
  normalizeChatUserMessage,
} = require("../src/server/services/chat-user-message-store");

const NOW = 1787616000000;

function createFakePool({ hasIpColumn = false } = {}) {
  const calls = [];
  return {
    calls,
    pool: {
      async query(sql) {
        calls.push({ type: "query", sql });
        return [[], []];
      },
      async execute(sql, params = []) {
        calls.push({ type: "execute", sql, params });
        if (/information_schema\.COLUMNS/.test(sql)) {
          return [hasIpColumn ? [{ columnName: "ip" }] : [], []];
        }
        return [{ affectedRows: 1 }, []];
      },
    },
  };
}

test("聊天用户输入仓库会建表并只写入用户文本", async () => {
  const fake = createFakePool();
  const store = createChatUserMessageStore({ pool: fake.pool, now: () => NOW });

  await store.initialize();
  await store.append({ ip: "203.0.113.8", persona: "pangbao", content: "  今天天气如何？  " });

  const createTable = fake.calls.find((call) => /CREATE TABLE/.test(call.sql));
  assert.match(createTable.sql, /CREATE TABLE IF NOT EXISTS chat_user_messages/);
  assert.match(createTable.sql, /ip VARCHAR\(255\) NOT NULL/);
  assert.match(createTable.sql, /content TEXT NOT NULL/);
  assert.doesNotMatch(createTable.sql, /assistant|output/i);
  assert.ok(fake.calls.some((call) => /ALTER TABLE chat_user_messages ADD COLUMN ip/.test(call.sql)));

  const insert = fake.calls.find((call) => /INSERT INTO chat_user_messages/.test(call.sql));
  assert.match(insert.sql, /INSERT INTO chat_user_messages/);
  assert.deepEqual(insert.params, [NOW, "203.0.113.8", "pangbao", "今天天气如何？"]);
});

test("聊天用户输入仓库检测到 IP 列时不会重复迁移", async () => {
  const fake = createFakePool({ hasIpColumn: true });
  const store = createChatUserMessageStore({ pool: fake.pool });

  await store.initialize();

  assert.equal(fake.calls.some((call) => /ALTER TABLE/.test(call.sql)), false);
});

test("聊天用户输入仓库拒绝空文本、超长文本和非法时间", () => {
  assert.throws(
    () => normalizeChatUserMessage({ persona: "sulong", content: "  " }),
    /用户输入不能为空/,
  );
  assert.throws(
    () => normalizeChatUserMessage({ persona: "sulong", content: "x".repeat(3001) }),
    /用户输入过长/,
  );
  assert.throws(
    () => normalizeChatUserMessage({ occurredAt: 0, persona: "sulong", content: "你好" }),
    /用户输入时间不正确/,
  );
  assert.equal(
    normalizeChatUserMessage({ persona: "sulong", content: "你好" }).ip,
    "unknown",
  );
  assert.equal(
    normalizeChatUserMessage({ ip: "x".repeat(300), persona: "sulong", content: "你好" }).ip.length,
    255,
  );
});
