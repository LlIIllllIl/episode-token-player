#!/usr/bin/env node
"use strict";

/**
 * 通过 Apify 官方 instagram-profile-scraper 拉取公开 Instagram 主页最新动态，
 * 并推送至站内 POST /api/idol-feed/ingest 接口。
 *
 * 用法：
 *   node scripts/sync-instagram-apify.js            # 正式同步并入库
 *   node scripts/sync-instagram-apify.js --dry-run  # 仅拉取与映射预览，不写入数据库
 *
 * 依赖环境变量（可放在 .runtime.env 中，由 systemd EnvironmentFile 或 dotenv 注入）：
 *   APIFY_TOKEN                 Apify Personal API Token（必填）
 *   APIFY_INSTAGRAM_ACCOUNTS    逗号分隔 idolId:username[:显示名]，如 pangbao:jjlin:林俊杰,pangbao:jfj_productions:JFJ
 *   IDOL_FEED_INGEST_TOKEN      推送密钥（可选，未设时回退复用 PLAYER_TOKEN）
 *   PLAYER_TOKEN                站内口令（IDOL_FEED_INGEST_TOKEN 未设时使用）
 *   HOST / PORT                 本地服务监听地址与端口
 *   APIFY_INSTAGRAM_WINDOW_DAYS 仅同步最近 N 天动态（默认 30；0 表示不限）
 */

const path = require("node:path");
const {
  DEFAULT_APIFY_ACTOR,
  DEFAULT_WINDOW_DAYS,
  parseInstagramAccounts,
  resolveIngestEndpoint,
  syncInstagramViaApify,
} = require("../src/server/services/apify-instagram-sync");

function loadEnvFallback() {
  const appDir = path.resolve(__dirname, "..");
  const envFile = process.env.ENV_FILE || path.join(appDir, ".runtime.env");
  if (
    !process.env.APIFY_TOKEN
    || !process.env.APIFY_INSTAGRAM_ACCOUNTS
    || (!process.env.IDOL_FEED_INGEST_TOKEN && !process.env.PLAYER_TOKEN)
  ) {
    try {
      require(path.join(appDir, "node_modules", "dotenv")).config({ path: envFile, quiet: true });
    } catch {
      // dotenv 缺失或文件不可读时保持原环境，由后续校验报错。
    }
  }
}

async function main() {
  loadEnvFallback();
  const dryRun = process.argv.includes("--dry-run");
  const apifyToken = String(process.env.APIFY_TOKEN || "").trim();
  const accountsRaw = String(process.env.APIFY_INSTAGRAM_ACCOUNTS || "").trim();
  const ingestToken = String(
    process.env.IDOL_FEED_INGEST_TOKEN || process.env.PLAYER_TOKEN || "",
  ).trim();

  if (!apifyToken) {
    console.error("APIFY_TOKEN 未配置，无法执行 Apify Instagram 同步");
    process.exit(1);
  }
  const accounts = parseInstagramAccounts(accountsRaw);
  if (accounts.length === 0) {
    console.error("APIFY_INSTAGRAM_ACCOUNTS 未配置，无法执行 Apify Instagram 同步");
    process.exit(1);
  }
  if (!dryRun && !ingestToken) {
    console.error("IDOL_FEED_INGEST_TOKEN 与 PLAYER_TOKEN 均未配置，无法调用入库接口");
    process.exit(1);
  }

  const windowDaysRaw = process.env.APIFY_INSTAGRAM_WINDOW_DAYS;
  const windowDays = windowDaysRaw === undefined || String(windowDaysRaw).trim() === ""
    ? DEFAULT_WINDOW_DAYS
    : Number(windowDaysRaw);
  if (!Number.isFinite(windowDays) || windowDays < 0) {
    console.error(`APIFY_INSTAGRAM_WINDOW_DAYS 必须是非负数字，当前值：${windowDaysRaw}`);
    process.exit(1);
  }

  const timeoutMs = Number(process.env.APIFY_INSTAGRAM_TIMEOUT_MS || 180_000);
  const actor = String(process.env.APIFY_INSTAGRAM_ACTOR || DEFAULT_APIFY_ACTOR).trim()
    || DEFAULT_APIFY_ACTOR;
  const ingestEndpoint = resolveIngestEndpoint({
    host: process.env.HOST,
    port: process.env.PORT,
  });

  console.log(
    `==> ${new Date().toISOString()} 开始通过 Apify 同步 Instagram（${accounts.length} 个账号${dryRun ? "，dry-run" : ""}）`,
  );

  const result = await syncInstagramViaApify({
    apifyToken,
    accounts,
    ingestEndpoint,
    ingestToken,
    actor,
    windowDays,
    timeoutMs,
    dryRun,
  });

  console.log(JSON.stringify(result));

  if (result.missingUsernames.length > 0) {
    console.error(`以下 Instagram 主页未被 Apify 返回：${result.missingUsernames.join(", ")}`);
    process.exit(1);
  }
  if (Array.isArray(result.failedProfiles) && result.failedProfiles.length > 0) {
    const summary = result.failedProfiles.map((item) => `${item.username} (${item.error})`).join(", ");
    console.error(`以下 Instagram 主页抓取报错：${summary}`);
    process.exit(1);
  }
  if (result.ingest.failed > 0) {
    console.error(
      `部分动态入库失败（failed=${result.ingest.failed}）：${result.ingest.firstError || "unknown error"}`,
    );
    process.exit(1);
  }

  const costText = typeof result.run.usageTotalUsd === "number"
    ? `，本次费用 $${result.run.usageTotalUsd.toFixed(4)}`
    : "";
  console.log(
    `==> ${new Date().toISOString()} Apify Instagram 同步完成：匹配 ${result.ingest.sent} 条，新增 ${result.ingest.inserted}，更新 ${result.ingest.updated}，重复 ${result.ingest.duplicates}${costText}`,
  );
}

main().catch((error) => {
  console.error(`Apify Instagram 同步失败：${error?.message || error}`);
  process.exit(1);
});
