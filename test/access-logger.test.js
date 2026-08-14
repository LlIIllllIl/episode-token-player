"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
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
    headers: {
      "x-forwarded-for": "198.51.100.99, 203.0.113.8",
      "x-real-ip": "203.0.113.8",
    },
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
      accessLogTrustedProxies: ["172.18.0.5"],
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
  assert.equal(databaseEntries[0].ip, "203.0.113.8");
  assert.equal(databaseEntries[0].params.token, "***masked***");
  assert.equal(databaseEntries[0].params.api_key, "***masked***");
  assert.equal(databaseEntries[0].params.wd, "test");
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

test("非本机反向代理连接不能用转发头伪造审计 IP", () => {
  const ip = getClientIp({
    headers: {
      "x-forwarded-for": "203.0.113.200",
      "x-real-ip": "203.0.113.201",
    },
    socket: { remoteAddress: "198.51.100.22" },
  });

  assert.equal(ip, "198.51.100.22");
});

test("显式信任 Docker 反向代理后读取其设置的真实客户端 IP", () => {
  const trustedProxies = ["127.0.0.1", "::1", "172.18.0.5"];
  const fromRealIp = getClientIp({
    headers: {
      "x-forwarded-for": "198.51.100.80",
      "x-real-ip": "198.51.100.80",
    },
    socket: { remoteAddress: "172.18.0.5" },
  }, trustedProxies);
  const fromForwardedChain = getClientIp({
    headers: {
      "x-forwarded-for": "198.51.100.81, 172.18.0.5",
    },
    socket: { remoteAddress: "172.18.0.5" },
  }, trustedProxies);

  assert.equal(fromRealIp, "198.51.100.80");
  assert.equal(fromForwardedChain, "198.51.100.81");
});

test("未列入可信代理的内网来源仍不能伪造客户端 IP", () => {
  const ip = getClientIp({
    headers: {
      "x-real-ip": "198.51.100.82",
    },
    socket: { remoteAddress: "172.18.0.6" },
  }, ["172.18.0.5"]);

  assert.equal(ip, "172.18.0.6");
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
