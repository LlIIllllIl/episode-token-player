#!/usr/bin/env node
"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { assertConfig, loadConfig } = require("../src/server/config");
const { createAnnouncementStore } = require("../src/server/services/announcement-store");
const { createMysqlPool } = require("../src/server/services/mysql-pool");

async function readAnnouncement(filePath) {
  const absolutePath = path.resolve(process.cwd(), filePath);
  const content = await fs.readFile(absolutePath, "utf8");
  try {
    return JSON.parse(content);
  } catch {
    throw new Error(`公告文件不是有效 JSON：${absolutePath}`);
  }
}

async function main() {
  const filePath = String(process.argv[2] || "").trim();
  if (!filePath) {
    throw new Error("用法：node scripts/publish-announcement.js <公告 JSON 文件>");
  }

  const input = await readAnnouncement(filePath);
  const config = loadConfig();
  assertConfig(config);
  const pool = createMysqlPool(config);

  try {
    const store = createAnnouncementStore({ pool });
    await store.initialize();
    const announcement = await store.publish(input);
    console.log(`公告已发布：${announcement.id}`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(`公告发布失败：${error.message}`);
  process.exitCode = 1;
});
