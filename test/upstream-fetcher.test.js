"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createNodeUpstreamFetcher } = require("../src/server/services/upstream-fetcher");

test("上游 fetcher 单次直连且只传必要请求参数", async () => {
  const calls = [];
  const fetcher = createNodeUpstreamFetcher(
    { upstreamRequestTimeoutMs: 5000, upstreamNodeInsecureTls: false },
    {
      async requestText(url, options) {
        calls.push({ url, options });
        return { statusCode: 200, finalUrl: url, body: "{}" };
      },
    },
  );

  const response = await fetcher.fetchText("https://api.example/vod", {
    attempts: 3,
    legacyHeader: "ignored",
  });

  assert.equal(response.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    url: "https://api.example/vod",
    options: {
      timeoutMs: 5000,
      insecureTls: false,
      signal: undefined,
    },
  });
});

test("上游直连失败不会自动重试", async () => {
  let calls = 0;
  const fetcher = createNodeUpstreamFetcher(
    { upstreamRequestTimeoutMs: 5000, upstreamNodeInsecureTls: false },
    {
      async requestText() {
        calls += 1;
        throw new Error("连接失败");
      },
    },
  );

  await assert.rejects(
    () => fetcher.fetchText("https://api.example/vod"),
    /上游直连失败：连接失败/,
  );
  assert.equal(calls, 1);
});
