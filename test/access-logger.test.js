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
