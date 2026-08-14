#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { assertConfig, loadConfig } = require("../src/server/config");
const { backfillAccessLogs } = require("../src/server/services/access-log-backfill");
const { createMysqlPool } = require("../src/server/services/mysql-pool");

function parseArgs(argv) {
  const args = { apply: false, filePath: "", serviceStopped: false };
  let mode = "";

  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run") {
      if (mode) {
        throw new Error("--dry-run 与其他执行模式不能重复或组合使用");
      }
      mode = "dry-run";
      args.apply = false;
      continue;
    }
    if (arg === "--apply") {
      if (mode) {
        throw new Error("--apply 与其他执行模式不能重复或组合使用");
      }
      mode = "apply";
      args.apply = true;
      continue;
    }
    if (arg === "--confirm-service-stopped") {
      args.serviceStopped = true;
      continue;
    }
    if (arg === "--file") {
      index += 1;
      if (!argv[index]) {
        throw new Error("--file 后必须提供日志文件路径");
      }
      args.filePath = argv[index];
      continue;
    }
    throw new Error(`不支持的参数：${arg}`);
  }

  if (args.apply && !args.serviceStopped) {
    throw new Error("正式回填前必须停止日志写入服务，并传入 --confirm-service-stopped");
  }
  if (!args.apply && args.serviceStopped) {
    throw new Error("--confirm-service-stopped 只能与 --apply 一起使用");
  }

  return args;
}

function printResult(result, filePath) {
  console.log(`访问日志文件：${filePath}`);
  console.log(`执行模式：${result.applied ? "正式回填" : "只读预演"}`);
  console.log(`文件总行数：${result.totalLines}`);
  console.log(`有效日志数：${result.fileEntries}`);
  console.log(`空行数：${result.blankLines}`);
  console.log(`文件内重复记录数：${result.duplicateFileRows}`);
  console.log(`数据库已存在数：${result.alreadyPresent}`);
  console.log(`待补录数：${result.wouldInsert}`);
  if (result.applied) {
    console.log(`实际补录数：${result.inserted}`);
  }
}

async function main(argv = process.argv) {
  const args = parseArgs(argv);
  const config = loadConfig();
  assertConfig(config);
  const filePath = path.resolve(args.filePath || config.accessLogFile);
  const pool = createMysqlPool(config);

  try {
    const result = await backfillAccessLogs({
      apply: args.apply,
      filePath,
      pool,
    });
    printResult(result, filePath);
    return result;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`访问日志回填失败：${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  main,
  parseArgs,
  printResult,
};
