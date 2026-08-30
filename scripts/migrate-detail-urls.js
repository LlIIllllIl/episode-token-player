#!/usr/bin/env node
"use strict";

const { assertConfig, loadConfig } = require("../src/server/config");
const { migrateLegacyVodDetailUrls } = require("../src/server/services/detail-url-migration");
const { createMysqlPool } = require("../src/server/services/mysql-pool");

function parseArgs(argv) {
  const args = { apply: false, backupFile: "", serviceStopped: false };
  let mode = "";

  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run" || arg === "--apply") {
      if (mode) {
        throw new Error("--dry-run 与 --apply 不能重复或组合使用");
      }
      mode = arg.slice(2);
      args.apply = arg === "--apply";
      continue;
    }
    if (arg === "--confirm-service-stopped") {
      args.serviceStopped = true;
      continue;
    }
    if (arg === "--backup-file") {
      index += 1;
      if (!argv[index]) {
        throw new Error("--backup-file 后必须提供备份文件路径");
      }
      args.backupFile = argv[index];
      continue;
    }
    throw new Error(`不支持的参数：${arg}`);
  }

  if (args.apply && (!args.serviceStopped || !args.backupFile)) {
    throw new Error("正式迁移必须停止服务，并提供 --confirm-service-stopped 和 --backup-file");
  }
  if (!args.apply && (args.serviceStopped || args.backupFile)) {
    throw new Error("服务停止确认和备份文件只能与 --apply 一起使用");
  }
  return args;
}

function printResult(result) {
  console.log(`执行模式：${result.applied ? "正式迁移" : "只读预演"}`);
  console.log(`最近播放待迁移：${result.recentPlays}`);
  console.log(`待看清单待迁移：${result.watchlistItems}`);
  console.log(`主键冲突：${result.conflicts}`);
  if (result.applied) {
    console.log(`原始数据备份：${result.backupFile}`);
  }
}

async function main(argv = process.argv) {
  const args = parseArgs(argv);
  const config = loadConfig();
  assertConfig(config);
  const pool = createMysqlPool(config);

  try {
    const result = await migrateLegacyVodDetailUrls({
      pool,
      searchOrigin: config.searchOrigin,
      apply: args.apply,
      backupFile: args.backupFile,
    });
    printResult(result);
    return result;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`详情地址迁移失败：${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  main,
  parseArgs,
  printResult,
};
