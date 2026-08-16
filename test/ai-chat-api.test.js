"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const http = require("node:http");
const { Readable } = require("node:stream");
const test = require("node:test");
const { createApiHandler } = require("../src/server/http/api-handler");

const TOKEN = "test-token";

function authHeaders(extra = {}) {
  return { authorization: `Bearer ${TOKEN}`, ...extra };
}

function createHandler(aiChatService) {
  return createApiHandler({
    config: {
      playerToken: TOKEN,
      accessLogTrustedProxies: ["127.0.0.1", "::1"],
    },
    aiChatService,
    recentPlayStore: {},
    announcementStore: {},
    tskscnService: {},
  });
}

async function withServer(aiChatService, callback) {
  const handler = createHandler(aiChatService);
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((error) => {
      res.writeHead(500);
      res.end(error.message);
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("AI 对话接口要求播放器鉴权且只接受 POST", async () => {
  await withServer({ async openStream() { throw new Error("should not run"); } }, async (origin) => {
    const unauthorized = await fetch(`${origin}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ persona: "sulong", messages: [{ role: "user", content: "你好" }] }),
    });
    assert.equal(unauthorized.status, 401);

    const wrongMethod = await fetch(`${origin}/api/chat`, { headers: authHeaders() });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "POST");
  });
});

test("AI 对话接口转发产品 SSE 事件并传入可信客户端 IP", async () => {
  const calls = [];
  const aiChatService = {
    async openStream(input, options) {
      calls.push({ input, options });
      return (async function* stream() {
        yield { type: "activity", action: "web_search", query: "今日热点" };
        yield { type: "delta", content: "你" };
        yield { type: "delta", content: "好" };
      }());
    },
  };

  await withServer(aiChatService, async (origin) => {
    const response = await fetch(`${origin}/api/chat`, {
      method: "POST",
      headers: authHeaders({
        "content-type": "application/json",
        "x-real-ip": "203.0.113.8",
      }),
      body: JSON.stringify({
        persona: "pangbao",
        messages: [{ role: "user", content: "你好" }],
      }),
    });
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/event-stream/);
    assert.match(body, /event: activity\ndata: \{"action":"web_search","query":"今日热点"\}/);
    assert.match(body, /event: delta\ndata: \{"content":"你"\}/);
    assert.match(body, /event: delta\ndata: \{"content":"好"\}/);
    assert.match(body, /event: done\ndata: \{\}/);
    assert.deepEqual(calls[0].input, {
      persona: "pangbao",
      messages: [{ role: "user", content: "你好" }],
    });
    assert.equal(calls[0].options.clientKey, "203.0.113.8");
    assert.equal(calls[0].options.signal instanceof AbortSignal, true);
  });
});

test("AI SSE 转发遇到背压时等待 drain 再读取下一段", async () => {
  const yielded = [];
  const aiChatService = {
    async openStream() {
      return (async function* stream() {
        yielded.push("first");
        yield { type: "delta", content: "第一段" };
        yielded.push("second");
        yield { type: "delta", content: "第二段" };
      }());
    },
  };
  const handler = createHandler(aiChatService);
  const req = Readable.from([JSON.stringify({
    persona: "sulong",
    messages: [{ role: "user", content: "你好" }],
  })]);
  req.method = "POST";
  req.url = "/api/chat";
  req.headers = {
    authorization: `Bearer ${TOKEN}`,
    "content-type": "application/json",
  };
  req.socket = { remoteAddress: "127.0.0.1" };

  const res = new EventEmitter();
  res.destroyed = false;
  res.writableEnded = false;
  res.headersSent = false;
  res.chunks = [];
  res.writeHead = () => {
    res.headersSent = true;
  };
  res.write = (chunk) => {
    res.chunks.push(chunk);
    return res.chunks.length !== 1;
  };
  res.end = () => {
    res.writableEnded = true;
    res.emit("finish");
  };

  const handling = handler(req, res);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(yielded, ["first"]);
  assert.equal(res.writableEnded, false);

  res.emit("drain");
  await handling;
  assert.deepEqual(yielded, ["first", "second"]);
  assert.equal(res.writableEnded, true);
  assert.match(res.chunks.join(""), /第一段[\s\S]*第二段[\s\S]*event: done/);
});

test("AI 请求在响应头发送前失败时返回 JSON 错误与重试时间", async () => {
  const aiChatService = {
    async openStream() {
      const error = new Error("聊得太快啦，稍等一下再继续");
      error.statusCode = 429;
      error.retryAfterSeconds = 3;
      throw error;
    },
  };

  await withServer(aiChatService, async (origin) => {
    const response = await fetch(`${origin}/api/chat`, {
      method: "POST",
      headers: authHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ persona: "sulong", messages: [{ role: "user", content: "你好" }] }),
    });

    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "3");
    assert.deepEqual(await response.json(), {
      ok: false,
      message: "聊得太快啦，稍等一下再继续",
    });
  });
});

test("AI 流开始后失败时以 error 事件结束", async (t) => {
  t.mock.method(console, "error", () => {});
  const aiChatService = {
    async openStream() {
      return (async function* stream() {
        yield { type: "delta", content: "半句" };
        const error = new Error("AI 回应中断，请重试");
        error.statusCode = 502;
        throw error;
      }());
    },
  };

  await withServer(aiChatService, async (origin) => {
    const response = await fetch(`${origin}/api/chat`, {
      method: "POST",
      headers: authHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ persona: "sulong", messages: [{ role: "user", content: "你好" }] }),
    });
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(body, /event: delta\ndata: \{"content":"半句"\}/);
    assert.match(body, /event: error\ndata: \{"message":"AI 回应中断，请重试"\}/);
    assert.doesNotMatch(body, /event: done/);
  });
});
