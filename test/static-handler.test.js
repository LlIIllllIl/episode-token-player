"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const zlib = require("node:zlib");
const { createStaticHandler } = require("../src/server/http/static-handler");

async function createStaticFixture(t) {
  const publicDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "episode-static-"));
  t.after(() => fs.promises.rm(publicDir, { recursive: true, force: true }));
  const filePath = path.join(publicDir, "bundle.js");
  const content = "const cacheMarker = 'before';\n".repeat(100);
  await fs.promises.writeFile(filePath, content);
  const mtime = new Date("2020-01-01T00:00:00.000Z");
  await fs.promises.utimes(filePath, mtime, mtime);
  const handler = createStaticHandler({ publicDir });
  const request = ({ url = "/bundle.js", method = "GET", headers = {} } = {}) => new Promise((resolve) => {
    const result = { status: 0, headers: {}, body: null };
    handler({ url, method, headers }, {
      writeHead(status, responseHeaders) { result.status = status; result.headers = responseHeaders || {}; },
      end(body) { result.body = body; resolve(result); },
    });
  });
  return { filePath, content, request };
}

function assertSecurityHeaders(response) {
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(response.headers["referrer-policy"], "no-referrer");
}

test("静态服务器以 JavaScript MIME 返回自托管的 .mjs 依赖", async () => {
  const handler = createStaticHandler({
    publicDir: path.join(__dirname, "../public"),
  });

  const response = await new Promise((resolve) => {
    const result = { status: 0, headers: {}, body: null };
    handler(
      {
        url: "/assets/js/vendor/floating-ui-1.8.0/dom.mjs",
        method: "GET",
        headers: {},
      },
      {
        writeHead(status, headers) {
          result.status = status;
          result.headers = headers;
        },
        end(body) {
          result.body = body;
          resolve(result);
        },
      },
    );
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers["content-type"], "application/javascript; charset=utf-8");
  assert.ok(response.body?.length > 0);
});

test("静态服务器按扩展名返回图片 MIME 并拒绝目录穿越", async () => {
  const handler = createStaticHandler({
    publicDir: path.join(__dirname, "../public"),
  });

  const request = (url) => new Promise((resolve) => {
    const result = { status: 0, headers: {} };
    handler({ url, method: "GET", headers: {} }, {
      writeHead(status, headers) { result.status = status; result.headers = headers || {}; },
      end() { resolve(result); },
    });
  });

  const webp = await request("/assets/img/decor/sulong-mascot-v3.webp");
  assert.equal(webp.status, 200);
  assert.equal(webp.headers["content-type"], "image/webp");

  const svg = await request("/assets/img/decor/sulong-mascot.svg");
  assert.equal(svg.status, 200);
  assert.equal(svg.headers["content-type"], "image/svg+xml");

  // 目录穿越必须被拒绝：%2f 变体在解码后越界 → 403；未编码的点段先被
  // WHATWG URL 归一化到根路径，落到不存在的文件 → 404。两者都不能 200。
  assert.equal((await request("/..%2f..%2fetc%2fpasswd")).status, 403);
  assert.equal((await request("/%2e%2e%2f%2e%2e%2fetc%2fpasswd")).status, 403);
  for (const traversal of ["/../package.json", "/%2e%2e/%2e%2e/etc/passwd", "/../src/server/config.js"]) {
    assert.equal((await request(traversal)).status, 404, `${traversal} 不应命中文件`);
  }
});

test("静态服务器拒绝 GET/HEAD 之外的方法，返回 Allow 且不访问文件", async (t) => {
  const { request } = await createStaticFixture(t);
  const stat = t.mock.method(fs, "stat");
  const readFile = t.mock.method(fs, "readFile");
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "get", "head"]) {
    const response = await request({ method });
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.allow, "GET, HEAD");
    assertSecurityHeaders(response);
  }
  assert.equal(stat.mock.callCount(), 0);
  assert.equal(readFile.mock.callCount(), 0);
});

test("静态 HEAD 与 GET 共享响应头，错误与 304 也保留安全头且不发送 HEAD 正文", async (t) => {
  const { request } = await createStaticFixture(t);
  const headers = { "accept-encoding": "br" };
  const get = await request({ headers });
  assert.equal(get.status, 200);
  assert.ok(get.body.length > 0);
  assertSecurityHeaders(get);
  const head = await request({ method: "HEAD", headers });
  assert.equal(head.status, 200);
  assert.equal(head.body, undefined);
  assert.deepEqual(head.headers, get.headers);

  for (const method of ["GET", "HEAD"]) {
    const notModified = await request({ method, headers: { ...headers, "if-none-match": get.headers.etag } });
    assert.equal(notModified.status, 304);
    assert.equal(notModified.body, undefined);
    assert.equal(notModified.headers.vary, "Accept-Encoding");
    assert.equal(notModified.headers["cache-control"], "no-cache");
    assertSecurityHeaders(notModified);
    for (const [url, status] of [["/missing", 404], ["/%", 400], ["/%00", 400], ["/..%2foutside", 403]]) {
      const error = await request({ url, method });
      assert.equal(error.status, status, url);
      assertSecurityHeaders(error);
      if (method === "HEAD") assert.equal(error.body, undefined);
    }
  }
});

test("静态服务器每次先 stat，未变文件只读取一次并复用 Brotli/Gzip 压缩结果", async (t) => {
  const { request, content } = await createStaticFixture(t);
  const stat = t.mock.method(fs, "stat");
  const readFile = t.mock.method(fs, "readFile");
  const brotli = t.mock.method(zlib, "brotliCompressSync");
  const gzip = t.mock.method(zlib, "gzipSync");
  const firstBr = await request({ headers: { "accept-encoding": "br" } });
  const firstGzip = await request({ headers: { "accept-encoding": "gzip" } });
  const identity = await request();
  assert.equal(identity.body.toString(), content);
  assert.equal(zlib.brotliDecompressSync(firstBr.body).toString(), content);
  assert.equal(zlib.gunzipSync(firstGzip.body).toString(), content);

  for (const [encoding, first] of [["br", firstBr], ["gzip", firstGzip]]) {
    const headers = { "accept-encoding": encoding };
    const repeated = await request({ headers });
    assert.equal(repeated.status, 200);
    assert.equal(repeated.body, first.body, "应复用同一压缩 Buffer");
    assert.equal(repeated.headers.etag, first.headers.etag);
    const head = await request({ method: "HEAD", headers });
    assert.equal(head.status, 200);
    assert.equal(head.body, undefined);
    const conditional = await request({ headers: { ...headers, "if-none-match": first.headers.etag } });
    assert.equal(conditional.status, 304);
  }
  assert.equal(stat.mock.callCount(), 9);
  assert.equal(readFile.mock.callCount(), 1);
  assert.equal(brotli.mock.callCount(), 1);
  assert.equal(gzip.mock.callCount(), 1);
});

test("静态服务器并发冷请求共享一次文件读取和压缩", async (t) => {
  const { request } = await createStaticFixture(t);
  const readFile = t.mock.method(fs, "readFile");
  const gzip = t.mock.method(zlib, "gzipSync");
  const responses = await Promise.all(Array.from({ length: 12 }, () => request({
    headers: { "accept-encoding": "gzip" },
  })));
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.equal(response.body, responses[0].body);
    assert.equal(response.headers.etag, responses[0].headers.etag);
  }
  assert.equal(readFile.mock.callCount(), 1);
  assert.equal(gzip.mock.callCount(), 1);
});

test("静态服务器分别检测 mtimeMs 和 size 改变，更新 ETag 并重建两种压缩缓存", async (t) => {
  const { request, filePath, content } = await createStaticFixture(t);
  const readFile = t.mock.method(fs, "readFile");
  const brotli = t.mock.method(zlib, "brotliCompressSync");
  const gzip = t.mock.method(zlib, "gzipSync");
  const firstBr = await request({ headers: { "accept-encoding": "br" } });
  const firstGzip = await request({ headers: { "accept-encoding": "gzip" } });
  const changed = content.replaceAll("before", "after ");
  assert.equal(Buffer.byteLength(changed), Buffer.byteLength(content));
  await fs.promises.writeFile(filePath, changed);
  const changedMtime = new Date("2020-01-01T00:00:01.000Z");
  await fs.promises.utimes(filePath, changedMtime, changedMtime);
  const updatedBr = await request({ headers: { "accept-encoding": "br", "if-none-match": firstBr.headers.etag } });
  const updatedGzip = await request({ headers: { "accept-encoding": "gzip", "if-none-match": firstGzip.headers.etag } });
  assert.equal(updatedBr.status, 200);
  assert.equal(updatedGzip.status, 200);
  assert.notEqual(updatedBr.headers.etag, firstBr.headers.etag);
  assert.notEqual(updatedGzip.headers.etag, firstGzip.headers.etag);
  assert.equal(zlib.brotliDecompressSync(updatedBr.body).toString(), changed);
  assert.equal(zlib.gunzipSync(updatedGzip.body).toString(), changed);
  assert.equal(readFile.mock.callCount(), 2);
  assert.equal(brotli.mock.callCount(), 2);
  assert.equal(gzip.mock.callCount(), 2);

  const beforeSizeChange = await fs.promises.stat(filePath);
  const resized = `${changed}// different size\n`;
  await fs.promises.writeFile(filePath, resized);
  await fs.promises.utimes(filePath, changedMtime, changedMtime);
  assert.equal((await fs.promises.stat(filePath)).mtimeMs, beforeSizeChange.mtimeMs);
  const resizedBr = await request({ headers: { "accept-encoding": "br", "if-none-match": updatedBr.headers.etag } });
  const resizedGzip = await request({ headers: { "accept-encoding": "gzip" } });
  assert.equal(resizedBr.status, 200);
  assert.notEqual(resizedBr.headers.etag, updatedBr.headers.etag);
  assert.equal(zlib.brotliDecompressSync(resizedBr.body).toString(), resized);
  assert.equal(zlib.gunzipSync(resizedGzip.body).toString(), resized);
  assert.equal(readFile.mock.callCount(), 3);
  assert.equal(brotli.mock.callCount(), 3);
  assert.equal(gzip.mock.callCount(), 3);
});

test("静态服务器读取失败可重试，已缓存文件被删除或变成目录时不会发送旧内容", async (t) => {
  const { request, filePath } = await createStaticFixture(t);
  const originalReadFile = fs.readFile;
  let failNextRead = true;
  const readFile = t.mock.method(fs, "readFile", (file, callback) => {
    if (failNextRead) {
      failNextRead = false;
      queueMicrotask(() => callback(new Error("simulated read failure")));
      return;
    }
    return originalReadFile(file, callback);
  });
  const failed = await request();
  assert.equal(failed.status, 404);
  assertSecurityHeaders(failed);
  assert.equal((await request()).status, 200);
  assert.equal(readFile.mock.callCount(), 2);
  await fs.promises.unlink(filePath);
  assert.equal((await request()).status, 404);
  await fs.promises.mkdir(filePath);
  assert.equal((await request()).status, 404);
  assert.equal(readFile.mock.callCount(), 2, "stat 失败或目录不得再 readFile");
  await fs.promises.rmdir(filePath);
  await fs.promises.writeFile(filePath, "replacement");
  assert.equal((await request()).body.toString(), "replacement");
  assert.equal(readFile.mock.callCount(), 3);
});

test("静态服务器支持 Brotli/Gzip 压缩、编码区分 ETag 以及带版本/vendor 资源的长期不可变缓存", async () => {
  const handler = createStaticHandler({
    publicDir: path.join(__dirname, "../public"),
  });

  const request = (url, headers = {}) => new Promise((resolve) => {
    const result = { status: 0, headers: {}, body: null };
    handler({ url, method: "GET", headers }, {
      writeHead(status, resHeaders) { result.status = status; result.headers = resHeaders || {}; },
      end(body) { result.body = body; resolve(result); },
    });
  });

  const brRes = await request("/assets/css/immersive.css?v=mobile-p0-20261120", {
    "accept-encoding": "gzip, deflate, br",
  });
  assert.equal(brRes.status, 200);
  assert.equal(brRes.headers["content-encoding"], "br");
  assert.equal(brRes.headers.vary, "Accept-Encoding");
  assert.equal(brRes.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.ok(zlib.brotliDecompressSync(brRes.body).toString("utf8").includes(".autoplay-countdown"));

  const gzRes = await request("/assets/css/immersive.css?v=mobile-p0-20261120", {
    "accept-encoding": "gzip",
  });
  assert.equal(gzRes.status, 200);
  assert.equal(gzRes.headers["content-encoding"], "gzip");
  assert.notEqual(gzRes.headers.etag, brRes.headers.etag);
  assert.ok(zlib.gunzipSync(gzRes.body).toString("utf8").includes(".autoplay-countdown"));

  const notModified = await request("/assets/css/immersive.css?v=mobile-p0-20261120", {
    "accept-encoding": "br",
    "if-none-match": brRes.headers.etag,
  });
  assert.equal(notModified.status, 304);

  const vendorRes = await request("/assets/css/vendor/vidstack-1.15.6/default/theme.css", {
    "accept-encoding": "gzip",
  });
  assert.equal(vendorRes.status, 200);
  assert.equal(vendorRes.headers["cache-control"], "public, max-age=31536000, immutable");

  const htmlRes = await request("/", { "accept-encoding": "br" });
  assert.equal(htmlRes.status, 200);
  assert.equal(htmlRes.headers["cache-control"], "no-store");
});
