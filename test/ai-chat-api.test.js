"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const http = require("node:http");
const { Readable } = require("node:stream");
const test = require("node:test");
const { createApiHandler } = require("../src/server/http/api-handler");
const { createAiChatService } = require("../src/server/services/ai-chat-service");

const TOKEN = "test-token";

function authHeaders(extra = {}) {
  return { authorization: `Bearer ${TOKEN}`, ...extra };
}

function createHandler(aiChatService, chatUserMessageStore) {
  return createApiHandler({
    config: {
      playerToken: TOKEN,
      accessLogTrustedProxies: ["127.0.0.1", "::1"],
    },
    aiChatService,
    chatUserMessageStore,
    recentPlayStore: {},
    announcementStore: {},
    tskscnService: {},
  });
}

async function withServer(aiChatService, callback, chatUserMessageStore) {
  const handler = createHandler(aiChatService, chatUserMessageStore);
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

test("AI 对话接口转发产品 SSE 事件并传入可信客户端 IP", async () => {  const calls = [];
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

test("AI 对话接口只保存本次用户输入，不保存历史和 AI 输出", async () => {
  const storedMessages = [];
  const chatUserMessageStore = {
    async append(message) {
      storedMessages.push(message);
    },
  };
  const aiChatService = {
    async openStream(input, options) {
      await options.onUserInputAccepted({
        persona: input.persona,
        content: input.messages.at(-1).content.trim(),
      });
      return (async function* stream() {
        yield { type: "delta", content: "这是本次 AI 输出" };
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
        messages: [
          { role: "user", content: "历史用户输入" },
          { role: "assistant", content: "历史 AI 输出" },
          { role: "user", content: "  本次用户输入  " },
        ],
      }),
    });
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(body, /这是本次 AI 输出/);
  }, chatUserMessageStore);

  assert.deepEqual(storedMessages, [{
    ip: "203.0.113.8",
    persona: "pangbao",
    content: "本次用户输入",
  }]);
  assert.doesNotMatch(JSON.stringify(storedMessages), /历史用户输入|历史 AI 输出|本次 AI 输出/);
});

test("用户输入写库失败时不调用 AI 服务", async (t) => {
  t.mock.method(console, "error", () => {});
  let aiCalled = false;
  const aiChatService = createAiChatService({
    aiBaseUrl: "https://ai.example.test/v1",
    aiApiKey: "test-key",
    aiModel: "test-model",
    aiTimeZone: "Asia/Shanghai",
    aiTools: [],
    aiReasoningEffort: "",
    aiRequestTimeoutMs: 60000,
    aiRateLimitMax: 20,
    aiRateLimitWindowMs: 60000,
  }, {
    async fetchImpl() {
      aiCalled = true;
      throw new Error("upstream should not run");
    },
  });
  const chatUserMessageStore = {
    async append() {
      throw new Error("database unavailable");
    },
  };

  await withServer(aiChatService, async (origin) => {
    const response = await fetch(`${origin}/api/chat`, {
      method: "POST",
      headers: authHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ persona: "sulong", messages: [{ role: "user", content: "你好" }] }),
    });

    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { ok: false, message: "对话记录服务暂时不可用" });
  }, chatUserMessageStore);

  assert.equal(aiCalled, false);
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

test("静默期按配置间隔发送 SSE 心跳注释行", async () => {
  const aiChatService = {
    async openStream() {
      return (async function* stream() {
        // 首个事件延迟 80ms：期间应发出 3-4 次 20ms 间隔的心跳。
        await new Promise((resolve) => setTimeout(resolve, 80));
        yield { type: "delta", content: "来了" };
      }());
    },
  };
  const handler = createApiHandler({
    config: {
      playerToken: TOKEN,
      accessLogTrustedProxies: ["127.0.0.1", "::1"],
      aiHeartbeatMs: 20,
    },
    aiChatService,
    recentPlayStore: {},
    announcementStore: {},
    tskscnService: {},
  });

  const server = http.createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/chat`, {
      method: "POST",
      headers: authHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ persona: "sulong", messages: [{ role: "user", content: "你好" }] }),
    });
    const body = await response.text();

    assert.equal(response.status, 200);
    // 心跳注释行先于首个数据事件，且流结束后停止（收尾是 done，不再有 ping）。
    assert.match(body, /(: ping\n\n)+event: delta\ndata: \{"content":"来了"\}/);
    assert.match(body, /event: done\ndata: \{\}\n\n$/);
    assert.doesNotMatch(body.slice(body.indexOf('event: done')), /ping/);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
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

test("drama_search 的 activity 与 results 事件原样透传", async () => {
  const aiChatService = {
    async openStream() {
      return (async function* stream() {
        yield { type: "activity", action: "drama_search", query: "繁花" };
        yield {
          type: "results",
          keyword: "繁花",
          items: [{ title: "繁花", detailUrl: "https://tskscn.com/mobile/ob/1.html" }],
          pagination: {
            currentPage: 1,
            totalPages: 2,
            previous: null,
            next: { page: 2, url: "https://tskscn.com/mobile/search/-------------.html?wd=%E7%B9%81%E8%8A%B1&page=2" },
          },
        };
      }());
    },
  };

  await withServer(aiChatService, async (origin) => {
    const response = await fetch(`${origin}/api/chat`, {
      method: "POST",
      headers: authHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ persona: "sulong", messages: [{ role: "user", content: "找找繁花" }] }),
    });
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(body, /event: activity\ndata: \{"action":"drama_search","query":"繁花"\}/);
    assert.match(body, /event: results\ndata: /);
    assert.match(body, /"keyword":"繁花"/);
    assert.match(body, /"totalPages":2/);
    assert.match(body, /"next":\{"page":2,"url":"https:\/\/tskscn\.com\/mobile\/search\/[^\"]+page=2"\}/);
    assert.match(body, /event: done\ndata: \{\}/);
  });
});
