#!/usr/bin/env node
"use strict";

const { createApp, startServer } = require("./src/server/app");
const { assertConfig, loadConfig } = require("./src/server/config");

const SHUTDOWN_TIMEOUT_MS = Number(process.env.SHUTDOWN_TIMEOUT_MS || 5000);

async function main() {
  const config = loadConfig();
  let server;

  try {
    assertConfig(config);
    server = createApp(config);
    await startServer(server, config);
  } catch (error) {
    await server?.dispose?.();
    console.error(`启动失败：${error.message}`);
    process.exitCode = 1;
    return;
  }

  // 优雅停机：systemd stop 发送 SIGTERM 时先停止接收新连接、
  // 排空访问日志并关闭 MySQL 连接池，超时兜底强退避免卡住重启。
  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    console.log(`收到 ${signal}，开始优雅停机…`);
    const forceExit = setTimeout(() => {
      console.error(`优雅停机超过 ${SHUTDOWN_TIMEOUT_MS}ms，强制退出`);
      process.exit(0);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    server.closeIdleConnections?.();
    await new Promise((resolve) => {
      server.close(() => resolve());
      // close 回调只在全部活跃连接（含正在输出的聊天流）结束后触发；
      // 服务未监听或连接被强制中断时也要继续排空流程。
      setTimeout(resolve, Math.min(SHUTDOWN_TIMEOUT_MS, 1000)).unref();
    });
    await server.dispose?.();
    process.exit(process.exitCode || 0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void main();
