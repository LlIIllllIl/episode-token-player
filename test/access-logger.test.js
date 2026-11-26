"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const { loadConfig } = require("../src/server/config");
const { createAccessLogger, getClientIp } = require("../src/server/http/access-logger");

function createResponse() {
  const response = new EventEmitter();
  response.statusCode = 200;
  response.headersSent = true;
  response.writableEnded = true;
  return response;
}

function logRequest(
  logger,
  url = "/api/search?wd=test&token=secret&api_key=credential",
  remoteAddress = "127.0.0.1",
) {
  const request = {
    method: "GET",
    url,
    headers: {},
    socket: { remoteAddress },
  };
  const response = createResponse();

  logger(request, response);
  response.emit("finish");
  response.emit("close");
}

async function flushAsyncWrites() {
  await new Promise((resolve) => setImmediate(resolve));
}

async function readFileWhenReady(file) {
  let lastError;

  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      return await fs.readFile(file, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      lastError = error;
      await delay(5);
    }
  }

  throw lastError;
}

test("访问日志会同时写入文件和数据库且敏感参数保持脱敏", async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "episode-access-log-"));
  const logFile = path.join(tempDir, "access.log");
  const databaseEntries = [];
  t.after(() => fs.rm(tempDir, { recursive: true, force: true }));

  const logger = createAccessLogger(
    {
      accessLogEnabled: true,
      accessLogFile: logFile,
    },
    { accessLogStore: { append: async (entry) => databaseEntries.push(entry) } },
  );

  logRequest(logger, undefined, "172.18.0.5");
  await flushAsyncWrites();

  const fileEntries = (await readFileWhenReady(logFile))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(databaseEntries.length, 1);
  assert.equal(fileEntries.length, 1);
  assert.deepEqual(fileEntries[0], databaseEntries[0]);
  assert.equal(databaseEntries[0].ip, "172.18.0.5");
  assert.equal(databaseEntries[0].params.token, "***masked***");
  assert.equal(databaseEntries[0].params.api_key, "***masked***");
  assert.equal(databaseEntries[0].params.wd, "test");
});

test("访问日志使用配置中的可信代理跳数解析真实客户端 IP", async () => {
  const databaseEntries = [];
  const logger = createAccessLogger(
    {
      ...loadConfig({ ACCESS_LOG_TRUSTED_PROXY_HOPS: "1" }),
      accessLogFile: "",
    },
    { accessLogStore: { append: async (entry) => databaseEntries.push(entry) } },
  );
  const request = {
    method: "GET",
    url: "/api/health",
    headers: { "x-forwarded-for": "203.0.113.9" },
    socket: { remoteAddress: "172.18.0.6" },
  };
  const response = createResponse();

  logger(request, response);
  response.emit("finish");
  await flushAsyncWrites();

  assert.equal(databaseEntries.length, 1);
  assert.equal(databaseEntries[0].ip, "203.0.113.9");
});

test("数据库日志写入失败只告警一次且不抛给请求", async (t) => {
  const consoleWarn = t.mock.method(console, "warn", () => {});
  const logger = createAccessLogger(
    { accessLogEnabled: true, accessLogFile: "" },
    { accessLogStore: { append: () => { throw new Error("database unavailable"); } } },
  );

  assert.doesNotThrow(() => logRequest(logger));
  assert.doesNotThrow(() => logRequest(logger, "/api/health"));
  await flushAsyncWrites();

  assert.equal(consoleWarn.mock.callCount(), 1);
  assert.match(consoleWarn.mock.calls[0].arguments[0], /访问日志数据库写入失败/);
});

test("关闭访问日志后文件和数据库都不写入", async () => {
  const databaseEntries = [];
  const logger = createAccessLogger(
    { accessLogEnabled: false, accessLogFile: "" },
    { accessLogStore: { append: async (entry) => databaseEntries.push(entry) } },
  );

  logRequest(logger);
  await flushAsyncWrites();

  assert.deepEqual(databaseEntries, []);
});

test("默认不采信转发头，裸直连时派生 IP 也无法伪造客户端地址", () => {
  const request = {
    headers: { "x-forwarded-for": "203.0.113.9, 198.51.100.7" },
    socket: { remoteAddress: "198.51.100.7" },
  };

  assert.equal(getClientIp(request), "198.51.100.7");
  assert.equal(getClientIp(request, { trustedProxyHops: 0 }), "198.51.100.7");
});

test("位于可信代理之后时取转发链中最靠近代理的非可信地址", () => {
  // 客户端 203.0.113.9 伪造了 1.2.3.4，经单个代理 10.0.0.5 到达应用：
  // 代理把自己看到的对端追加到末尾，因此真实客户端是最后一项。
  const singleProxy = {
    headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9" },
    socket: { remoteAddress: "10.0.0.5" },
  };
  assert.equal(getClientIp(singleProxy, { trustedProxyHops: 1 }), "203.0.113.9");

  // 两层代理 10.0.0.5 → 10.0.0.6：末尾多一项内层代理，需要跳 2。
  const twoProxies = {
    headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9, 10.0.0.5" },
    socket: { remoteAddress: "10.0.0.6" },
  };
  assert.equal(getClientIp(twoProxies, { trustedProxyHops: 2 }), "203.0.113.9");
  // 跳数配少只会退到内层代理地址，不会误取客户端伪造的 1.2.3.4。
  assert.equal(getClientIp(twoProxies, { trustedProxyHops: 1 }), "10.0.0.5");
});

test("转发链短于可信跳数时退回 TCP 地址，忽略伪造条目", () => {
  const request = {
    headers: { "x-forwarded-for": "1.2.3.4" },
    socket: { remoteAddress: "198.51.100.7" },
  };

  assert.equal(getClientIp(request, { trustedProxyHops: 2 }), "198.51.100.7");
  const empty = { headers: {}, socket: { remoteAddress: "198.51.100.7" } };
  assert.equal(getClientIp(empty, { trustedProxyHops: 1 }), "198.51.100.7");
});
