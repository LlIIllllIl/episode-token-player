#!/usr/bin/env node
"use strict";

// 与服务启动共用迁移锁和结构预检，仅补进度字段，不对旧表规范化剧名或去重。
const { loadConfig } = require("../src/server/config");
const { createMysqlPool } = require("../src/server/services/mysql-pool");
const { createRecentPlayStore } = require("../src/server/services/recent-play-store");

async function main({ config = loadConfig(), poolFactory = createMysqlPool, log = console.log } = {}) {
  const pool = poolFactory(config);
  try {
    await createRecentPlayStore({ pool }).migratePlaybackProgress();
    log("最近播放进度字段已就绪（未执行旧表剧名去重）");
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`迁移失败：${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main };
