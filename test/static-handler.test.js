"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { createStaticHandler } = require("../src/server/http/static-handler");

test("静态服务器以 JavaScript MIME 返回自托管的 .mjs 依赖", async () => {
  const handler = createStaticHandler({
    publicDir: path.join(__dirname, "../public"),
  });

  const response = await new Promise((resolve) => {
    const result = { status: 0, headers: {}, body: null };
    handler(
      {
        url: "/assets/js/vendor/floating-ui-1.8.0/dom.mjs",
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
