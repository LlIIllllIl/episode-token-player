"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

// 文档漂移是这类小项目的常见退化点：接口改了文档没改，接手的人按文档
// 调用会直接 404。这里用源码里的路由表反向核对 README 的 API 概览。
test("README 的 API 概览覆盖服务端全部路由", async () => {
  const [handlerSource, readme] = await Promise.all([
    fs.readFile(path.join(__dirname, "../src/server/http/api-handler.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../README.md"), "utf8"),
  ]);

  const documented = new Set(
    (readme.match(/^(?:GET|POST|PUT|DELETE) (\/api\/[^\s?`]+)/gm) || [])
      .map((line) => line.split(" ")[1]),
  );
  assert.ok(documented.size >= 10, `README 只解析到 ${documented.size} 个接口`);

  const routes = new Set();
  // 兼容 `parsed.pathname === "..."` 与 `parsed.pathname.startsWith("...")` 两种写法：
  // 旧正则要求 pathname 后带空格，会漏掉所有 startsWith 子路由。
  for (const match of handlerSource.matchAll(/parsed\.pathname\s*(?:===|\.startsWith\()\s*"(\/api\/[^"]*)"/g)) {
    routes.add(match[1].replace(/\/$/, "").replace(/:.*$/, ""));
  }
  assert.ok(routes.size >= 8, `源码只解析到 ${routes.size} 个路由`);

  for (const route of routes) {
    // 带参数的子路由在 README 里写成 /api/xxx/:id。
    const base = route.replace(/\/$/, "");
    const hasParam = handlerSource.includes(`parsed.pathname.startsWith("${base}/")`);
    const documentedForms = hasParam ? [`${base}/:id`, `${base}/:sourceId`] : [base];
    assert.ok(
      documentedForms.some((form) => documented.has(form)),
      `README 的 API 概览缺少 ${base}${hasParam ? "/:id" : ""}`,
    );
  }

  // 反向核对：README 里写了、源码里却已删除的路由同样是漂移，
  // 按文档调用会直接 404。参数化路由归一成基路径再比较。
  const documentedBases = new Set([...documented].map((route) => route.replace(/\/:[^/]+$/, "")));
  for (const route of documentedBases) {
    assert.ok(routes.has(route), `README 记录了源码已不存在的接口 ${route}`);
  }
});

// 前端模块的 ?v= 版本串是手工维护的缓存键：改了文件不改版本串，用户拿到的
// 仍是旧代码。这里校验同一模块在所有 import 方之间的版本串完全一致。
test("前端模块的缓存版本串在各 import 方之间一致", async () => {
  const root = path.join(__dirname, "../public/assets/js");
  const files = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.name === "vendor") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".js")) files.push(full);
    }
  };
  await walk(root);

  const versions = new Map();
  for (const file of files) {
    const source = await fs.readFile(file, "utf8");
    for (const match of source.matchAll(/from "([^"]+?\.js)\?v=([^";]+)"/g)) {
      const specifier = path.basename(match[1]);
      const version = match[2];
      if (!versions.has(specifier)) versions.set(specifier, new Map());
      const seen = versions.get(specifier);
      if (!seen.has(version)) seen.set(version, []);
      seen.get(version).push(path.relative(root, file));
    }
  }

  const conflicts = [...versions.entries()]
    .filter(([, seen]) => seen.size > 1)
    .map(([specifier, seen]) => `${specifier}: ${[...seen.entries()]
      .map(([version, importers]) => `${version} (${importers.join(", ")})`)
      .join(" vs ")}`);

  assert.deepEqual(conflicts, [], `版本串不一致：\n${conflicts.join("\n")}`);
});
