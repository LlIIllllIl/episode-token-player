"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { createCurlCffiClient } = require("../src/server/services/curl-cffi-client");
const { NodeUpstreamError } = require("../src/server/services/node-upstream-client");

// 用可编程的假 worker 进程替代 python 子进程，验证取消语义不杀进程。
const { PassThrough } = require("node:stream");

function createFakeChild({ autoReady = true } = {}) {
  const child = new EventEmitter();
  child.stdin = {
    writes: [],
    write(line, callback) {
      this.writes.push(line);
      callback?.();
    },
  };
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.killSignal = "";
  child.kill = (signal) => {
    child.killSignal = signal;
    child.killed = true;
    setImmediate(() => child.emit("exit", null, signal));
  };
  child.respond = (payload) => {
    child.stdout.write(`${JSON.stringify(payload)}\n`);
  };
  if (autoReady) {
    process.nextTick(() => child.respond({ type: "ready", protocol: 1 }));
  }
  return child;
}

function createClient(childRef, { autoReady = true, readyTimeoutMs = 5000 } = {}) {
  const client = createCurlCffiClient(
    {
      rootDir: "/tmp/episode-test",
      searchOrigin: "https://tskscn.com",
      upstreamWorkerReadyTimeoutMs: readyTimeoutMs,
    },
    {
      spawnImpl() {
        const child = createFakeChild({ autoReady });
        childRef.child = child;
        return child;
      },
    },
  );
  return client;
}

test("请求被 abort 时调用方立即收到 EABORT，worker 进程保留", async () => {
  const childRef = {};
  const client = createClient(childRef);
  const controller = new AbortController();
  const pending = client.requestText("https://tskscn.com/", { proxy: "p1", timeoutMs: 3000, signal: controller.signal });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(childRef.child.killed, false, "abort 前不应杀进程");

  controller.abort();
  await assert.rejects(pending, (error) => error instanceof NodeUpstreamError && error.code === "EABORT");
  assert.equal(childRef.child.killed, false, "abort 后不应 SIGKILL worker");
  assert.notEqual(childRef.child, null);

  client.close();
});

test("请求会等待 worker ready 握手后再写入真实 URL", async () => {
  const childRef = {};
  const client = createClient(childRef, { autoReady: false });
  const pending = client.requestText("https://tskscn.com/target", { proxy: "p1", timeoutMs: 3000 });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(childRef.child.stdin.writes.length, 0);
  childRef.child.respond({ type: "ready", protocol: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(childRef.child.stdin.writes.length, 1);
  childRef.child.respond({ id: 1, ok: true, statusCode: 200, finalUrl: "https://tskscn.com/target", body: "ok" });
  assert.equal((await pending).body, "ok");
  client.close();
});

test("worker ready 握手超时会回收子进程并返回专用错误", async () => {
  const childRef = {};
  const client = createClient(childRef, { autoReady: false, readyTimeoutMs: 20 });
  const pending = client.requestText("https://tskscn.com/target", { proxy: "p1", timeoutMs: 3000 });

  await assert.rejects(pending, (error) => error.code === "EWORKER_READY_TIMEOUT");
  assert.equal(childRef.child.killed, true);
  assert.equal(childRef.child.killSignal, "SIGKILL");
  client.close();
});

test("启动预建 worker 只等待握手，不发送业务 URL", async () => {
  const childRef = {};
  const client = createClient(childRef);

  await client.prewarm(["p1"]);
  assert.equal(childRef.child.stdin.writes.length, 0);

  const pending = client.requestText("https://tskscn.com/target", { proxy: "p1", timeoutMs: 3000 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(childRef.child.stdin.writes.length, 1);
  childRef.child.respond({ id: 1, ok: true, statusCode: 200, finalUrl: "https://tskscn.com/target", body: "ok" });
  assert.equal((await pending).body, "ok");
  client.close();
});

test("被取消请求的迟到响应按 id 丢弃，不影响后续请求", async () => {
  const childRef = {};
  const client = createClient(childRef);
  const controller = new AbortController();
  const first = client.requestText("https://tskscn.com/a", { proxy: "p1", timeoutMs: 3000, signal: controller.signal });

  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await assert.rejects(first, (error) => error.code === "EABORT");

  // worker 完成被取消的请求：状态正常更新，响应被丢弃且不报错。
  childRef.child.respond({ id: 1, ok: true, statusCode: 200, finalUrl: "https://tskscn.com/a", body: "late" });

  const second = client.requestText("https://tskscn.com/b", { proxy: "p1", timeoutMs: 3000 });
  await new Promise((resolve) => setImmediate(resolve));
  childRef.child.respond({ id: 2, ok: true, statusCode: 200, finalUrl: "https://tskscn.com/b", body: "next" });
  const result = await second;

  assert.equal(result.body, "next");
  assert.equal(childRef.child.killed, false);
  client.close();
});

test("硬超时仍然 SIGKILL 卡死的 worker", async () => {
  const childRef = {};
  const client = createClient(childRef);
  const pending = client.requestText("https://tskscn.com/", { proxy: "p1", timeoutMs: 1000 });

  await new Promise((resolve) => setImmediate(resolve));
  const rejection = assert.rejects(pending, (error) => error.code === "ETIMEDOUT");
  await new Promise((resolve) => setTimeout(resolve, 4200));
  await rejection;
  assert.equal(childRef.child.killed, true);
  assert.equal(childRef.child.killSignal, "SIGKILL");
  client.close();
});

test("排队中请求的 abort 不会误杀处理在途请求的 worker", async () => {
  const childRef = {};
  const client = createClient(childRef);
  const inFlight = client.requestText("https://tskscn.com/a", { proxy: "p1", timeoutMs: 5000 });
  const controller = new AbortController();
  const queued = client.requestText("https://tskscn.com/b", { proxy: "p1", timeoutMs: 5000, signal: controller.signal });

  await new Promise((resolve) => setImmediate(resolve));
  // 排队请求尚未开始就被取消：不触碰 worker，只会在轮到自己时立刻以 EABORT 出队。
  controller.abort();
  assert.equal(childRef.child.killed, false);

  // 在途请求仍正常完成。
  childRef.child.respond({ id: 1, ok: true, statusCode: 200, finalUrl: "https://tskscn.com/a", body: "in-flight" });
  const result = await inFlight;
  await assert.rejects(queued, (error) => error.code === "EABORT");

  assert.equal(result.body, "in-flight");
  assert.equal(childRef.child.killed, false);
  client.close();
});
