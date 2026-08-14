"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createTtlCache } = require("../src/server/services/ttl-cache");

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("无 staleTtlMs 时行为与旧版一致：过期即失效", async () => {
  const cache = createTtlCache({ ttlMs: 30, maxSize: 10 });
  let loads = 0;
  const loader = async () => ({ value: ++loads });

  assert.deepEqual(await cache.remember("k", loader), { value: 1 });
  await delay(50);
  assert.deepEqual(await cache.remember("k", loader), { value: 2 });
  assert.equal(loads, 2);
});

test("SWR：过期但仍在 stale 窗口时立即返回旧值并后台刷新", async () => {
  const cache = createTtlCache({ ttlMs: 30, staleTtlMs: 5000, maxSize: 10 });
  let loads = 0;
  let resolveSecond;
  const loader = async () => {
    loads += 1;
    if (loads === 2) {
      await new Promise((resolve) => { resolveSecond = resolve; });
    }
    return { value: loads };
  };

  assert.deepEqual(await cache.remember("k", loader), { value: 1 });
  await delay(50);

  // 过期后首次访问：不等 loader，直接拿旧值。
  assert.deepEqual(await cache.remember("k", loader), { value: 1 });
  assert.equal(loads, 2, "后台应已发起一次刷新");

  // 刷新完成前再次访问：共享同一次 pending，不再叠加 loader。
  assert.deepEqual(await cache.remember("k", loader), { value: 1 });
  assert.equal(loads, 2);

  resolveSecond();
  await delay(10);
  assert.deepEqual(await cache.remember("k", loader), { value: 2 });
});

test("SWR：刷新失败保留旧值，下次访问重新尝试", async () => {
  const cache = createTtlCache({ ttlMs: 30, staleTtlMs: 5000, maxSize: 10 });
  let loads = 0;
  const loader = async () => {
    loads += 1;
    if (loads === 2) {
      throw new Error("上游失败");
    }
    return { value: loads };
  };

  assert.deepEqual(await cache.remember("k", loader), { value: 1 });
  await delay(50);

  // 第一次过期访问：回旧值，后台刷新失败（loads=2），旧值保留。
  assert.deepEqual(await cache.remember("k", loader), { value: 1 });
  await delay(10);
  assert.equal(loads, 2);

  // 第二次过期访问：旧值仍在 stale 窗口内，回旧值并再次单飞刷新（loads=3，成功）。
  assert.deepEqual(await cache.remember("k", loader), { value: 1 });
  await delay(10);
  assert.equal(loads, 3);

  // 第三次访问：刷新已完成，命中新值。
  assert.deepEqual(await cache.remember("k", loader), { value: 3 });
});

test("SWR：超出 stale 窗口后退化为同步加载", async () => {
  const cache = createTtlCache({ ttlMs: 30, staleTtlMs: 40, maxSize: 10 });
  let loads = 0;
  const loader = async () => ({ value: ++loads });

  assert.deepEqual(await cache.remember("k", loader), { value: 1 });
  await delay(90);
  assert.deepEqual(await cache.remember("k", loader), { value: 2 });
  assert.equal(loads, 2);
});

test("get 不返回过期值，即使仍在 stale 窗口内", async () => {
  const cache = createTtlCache({ ttlMs: 30, staleTtlMs: 5000, maxSize: 10 });
  cache.set("k", "v");
  await delay(50);
  assert.equal(cache.get("k"), null);
});
