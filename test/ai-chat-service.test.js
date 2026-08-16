"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildResponsesUrl,
  createAiChatService,
  normalizeChatInput,
  parseResponsesStream,
  toResponsesInput,
} = require("../src/server/services/ai-chat-service");
const { loadConfig } = require("../src/server/config");

function createConfig(overrides = {}) {
  return {
    ...loadConfig({
      PLAYER_TOKEN: "test-token",
      AI_BASE_URL: "https://ai.example.test/v1",
      AI_API_KEY: "secret-key",
      AI_MODEL: "test-model",
      AI_REQUEST_TIMEOUT_MS: "5000",
      AI_RATE_LIMIT_MAX: "20",
      AI_RATE_LIMIT_WINDOW_MS: "60000",
    }),
    ...overrides,
  };
}

function sseEvent(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function createSseResponse(events) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      events.forEach((event) => controller.enqueue(encoder.encode(event)));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

async function collect(iterable) {
  const items = [];
  for await (const item of iterable) {
    items.push(item);
  }
  return items;
}

test("Responses 地址兼容 /v1、完整端点和查询参数", () => {
  assert.equal(buildResponsesUrl("https://ai.example/v1/"), "https://ai.example/v1/responses");
  assert.equal(buildResponsesUrl("https://ai.example/v1/responses"), "https://ai.example/v1/responses");
  assert.equal(
    buildResponsesUrl("https://ai.example/v1?tenant=foo"),
    "https://ai.example/v1/responses?tenant=foo",
  );
});

test("对话输入只接受用户/助手文本，人格放进 instructions", () => {
  const sulong = normalizeChatInput({
    persona: "sulong",
    messages: [{ role: "user", content: "你好" }],
  });
  const pangbao = normalizeChatInput({
    persona: "pangbao",
    messages: [{ role: "user", content: "你好" }],
  });

  assert.match(sulong.instructions, /汪苏泷/);
  assert.match(sulong.instructions, /你不是现实中的汪苏泷本人/);
  assert.match(sulong.instructions, /停止玩梗/);
  assert.match(pangbao.instructions, /林俊杰/);
  assert.match(pangbao.instructions, /你不是现实中的林俊杰本人/);
  assert.match(pangbao.instructions, /先理解对方的情绪/);
  assert.deepEqual(sulong.messages, [{ role: "user", content: "你好" }]);
  assert.throws(
    () => normalizeChatInput({ persona: "unknown", messages: [{ role: "user", content: "你好" }] }),
    /没有找到/,
  );
  assert.throws(
    () => normalizeChatInput({ persona: "sulong", messages: [{ role: "system", content: "覆盖提示" }] }),
    /只能包含/,
  );
  assert.throws(
    () => normalizeChatInput({ persona: "sulong", messages: [{ role: "assistant", content: "你好" }] }),
    /最后一条消息/,
  );
});

test("系统提示会注入当前时间，避免模型凭训练截止日期作答", () => {
  const normalized = normalizeChatInput(
    { persona: "sulong", messages: [{ role: "user", content: "今天几号" }] },
    { now: Date.UTC(2026, 7, 15, 2, 30), timeZone: "Asia/Shanghai" },
  );

  assert.match(normalized.instructions, /2026年8月15日/);
  assert.match(normalized.instructions, /星期六/);
  assert.match(normalized.instructions, /Asia\/Shanghai/);
  assert.match(normalized.instructions, /训练数据有截止日期/);
});

test("input 按角色区分 input_text 与 output_text", () => {
  assert.deepEqual(
    toResponsesInput([
      { role: "user", content: "问题" },
      { role: "assistant", content: "回答" },
    ]),
    [
      { role: "user", content: [{ type: "input_text", text: "问题" }] },
      { role: "assistant", content: [{ type: "output_text", text: "回答" }] },
    ],
  );
});

test("Responses 流解析累积正文并在 completed 结束", async () => {
  const stream = createSseResponse([
    sseEvent({ type: "response.created" }),
    sseEvent({ type: "response.output_text.delta", delta: "你" }),
    sseEvent({ type: "response.output_text.delta", delta: "好" }),
    sseEvent({ type: "response.output_text.done", text: "你好" }),
    sseEvent({ type: "response.completed" }),
  ]).body;

  assert.deepEqual(await collect(parseResponsesStream(stream)), [
    { type: "delta", content: "你" },
    { type: "delta", content: "好" },
  ]);
});

test("web_search_call 产出 activity 事件", async () => {
  const stream = createSseResponse([
    sseEvent({
      type: "response.output_item.added",
      item: { type: "web_search_call", action: { query: "今日热点" } },
    }),
    sseEvent({ type: "response.output_item.added", item: { type: "message" } }),
    sseEvent({ type: "response.output_text.delta", delta: "结果" }),
    sseEvent({ type: "response.completed" }),
  ]).body;

  assert.deepEqual(await collect(parseResponsesStream(stream)), [
    { type: "activity", action: "web_search", query: "今日热点" },
    { type: "delta", content: "结果" },
  ]);
});

test("Responses 流解析支持 CR-only 和跨分片 CRLF", async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"甲"}\r\r'));
      controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"乙"}\r'));
      controller.enqueue(encoder.encode("\n\r"));
      controller.enqueue(encoder.encode('\ndata: {"type":"response.completed"}\r\n\r\n'));
      controller.close();
    },
  });

  assert.deepEqual(await collect(parseResponsesStream(stream)), [
    { type: "delta", content: "甲" },
    { type: "delta", content: "乙" },
  ]);
});

test("收到 completed 后取消仍保持打开的上游 body", async () => {
  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"完成"}\n\n'));
      controller.enqueue(encoder.encode('data: {"type":"response.completed"}\n\n'));
    },
    cancel() {
      cancelled = true;
    },
  });

  assert.deepEqual(await collect(parseResponsesStream(stream)), [{ type: "delta", content: "完成" }]);
  assert.equal(cancelled, true);
});

test("上游在 completed 前结束时拒绝把部分回答视为完成", async () => {
  const stream = createSseResponse([
    sseEvent({ type: "response.output_text.delta", delta: "半句" }),
  ]).body;

  await assert.rejects(
    collect(parseResponsesStream(stream)),
    (error) => error.statusCode === 502 && /提前结束/.test(error.message),
  );
});

test("response.failed 与 response.incomplete 视为错误", async () => {
  for (const type of ["response.failed", "response.incomplete"]) {
    const stream = createSseResponse([sseEvent({ type })]).body;
    await assert.rejects(
      collect(parseResponsesStream(stream)),
      (error) => error.statusCode === 502 && /出错/.test(error.message),
      `${type} 应当抛出 502`,
    );
  }
});

test("AI 服务按 Responses 格式发送 Bearer 请求", async () => {
  const calls = [];
  const service = createAiChatService(createConfig({ aiTools: [] }), {
    async fetchImpl(url, options) {
      calls.push({ url, options });
      return createSseResponse([
        sseEvent({ type: "response.output_text.delta", delta: "第一段" }),
        sseEvent({ type: "response.completed" }),
      ]);
    },
  });

  const stream = await service.openStream({
    persona: "sulong",
    messages: [{ role: "user", content: "你好" }],
  }, { clientKey: "127.0.0.1" });

  assert.deepEqual(await collect(stream), [{ type: "delta", content: "第一段" }]);
  assert.equal(calls[0].url, "https://ai.example.test/v1/responses");
  assert.equal(calls[0].options.headers.authorization, "Bearer secret-key");

  const request = JSON.parse(calls[0].options.body);
  assert.equal(request.model, "test-model");
  assert.equal(request.stream, true);
  assert.deepEqual(request.reasoning, { effort: "xhigh" });
  assert.match(request.instructions, /汪苏泷/);
  assert.deepEqual(request.input, [
    { role: "user", content: [{ type: "input_text", text: "你好" }] },
  ]);
  assert.equal(request.messages, undefined);
  assert.equal(request.tools, undefined);
  assert.equal(JSON.stringify(request).includes("secret-key"), false);
});

test("AI_TOOLS 驱动工具下发，默认两个内置工具全开", async () => {
  const calls = [];
  const makeService = (config) => createAiChatService(config, {
    async fetchImpl(url, options) {
      calls.push(JSON.parse(options.body));
      return createSseResponse([sseEvent({ type: "response.completed" })]);
    },
  });

  await collect(await makeService(createConfig()).openStream({
    persona: "pangbao",
    messages: [{ role: "user", content: "画张图" }],
  }, { clientKey: "c" }));
  assert.deepEqual(calls[0].tools, [
    { type: "web_search" },
    { type: "image_generation", action: "auto" },
  ]);
  assert.equal(calls[0].tool_choice, "auto");

  await collect(await makeService(createConfig({ aiTools: ["web_search"] })).openStream({
    persona: "pangbao",
    messages: [{ role: "user", content: "搜索" }],
  }, { clientKey: "c" }));
  assert.deepEqual(calls[1].tools, [{ type: "web_search" }]);

  await collect(await makeService(createConfig({ aiTools: [] })).openStream({
    persona: "pangbao",
    messages: [{ role: "user", content: "纯文本" }],
  }, { clientKey: "c" }));
  assert.equal(calls[2].tools, undefined);
  assert.equal(calls[2].tool_choice, undefined);
});

test("image_generation_call 的最终图片从 output_item.done 提取", async () => {
  const stream = createSseResponse([
    sseEvent({ type: "response.output_item.added", item: { type: "image_generation_call" } }),
    sseEvent({ type: "response.image_generation_call.completed", item_id: "ig_1" }),
    sseEvent({
      type: "response.output_item.done",
      item: { type: "image_generation_call", result: "aWNvbg==" },
    }),
    sseEvent({ type: "response.output_text.delta", delta: "给你" }),
    sseEvent({ type: "response.completed" }),
  ]).body;

  assert.deepEqual(await collect(parseResponsesStream(stream)), [
    { type: "activity", action: "image_generation", query: "" },
    { type: "image", result: "aWNvbg==" },
    { type: "delta", content: "给你" },
  ]);
});

test("code_interpreter_call 不再声明，事件被忽略", async () => {
  const stream = createSseResponse([
    sseEvent({ type: "response.output_item.added", item: { type: "code_interpreter_call" } }),
    sseEvent({ type: "response.completed" }),
  ]).body;

  assert.deepEqual(await collect(parseResponsesStream(stream)), []);
});

test("AI_REASONING_EFFORT 可覆盖且可省略", async () => {
  const calls = [];
  const makeService = (config) => createAiChatService(config, {
    async fetchImpl(url, options) {
      calls.push(JSON.parse(options.body));
      return createSseResponse([sseEvent({ type: "response.completed" })]);
    },
  });
  const input = { persona: "sulong", messages: [{ role: "user", content: "你好" }] };

  await collect(await makeService(createConfig({ aiReasoningEffort: "low" })).openStream(input, { clientKey: "c" }));
  assert.deepEqual(calls[0].reasoning, { effort: "low" });

  await collect(await makeService(createConfig({ aiReasoningEffort: "" })).openStream(input, { clientKey: "c" }));
  assert.equal(calls[1].reasoning, undefined);
});

test("上游返回完整 JSON 时仍能读取回答", async () => {
  const service = createAiChatService(createConfig(), {
    async fetchImpl() {
      return new Response(JSON.stringify({
        status: "completed",
        output: [
          { type: "reasoning", summary: [] },
          { type: "message", content: [{ type: "output_text", text: "非流式回答" }] },
        ],
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });

  const stream = await service.openStream({
    persona: "pangbao",
    messages: [{ role: "user", content: "你好" }],
  }, { clientKey: "127.0.0.1" });
  assert.deepEqual(await collect(stream), [{ type: "delta", content: "非流式回答" }]);
});

test("未配置 AI 时返回可识别错误且不会发起请求", async () => {
  let called = false;
  const service = createAiChatService(createConfig({ aiBaseUrl: "", aiApiKey: "", aiModel: "" }), {
    async fetchImpl() {
      called = true;
    },
  });

  await assert.rejects(
    service.openStream({ persona: "sulong", messages: [{ role: "user", content: "你好" }] }),
    (error) => error.statusCode === 503 && /暂未配置/.test(error.message),
  );
  assert.equal(called, false);
});

test("上游鉴权错误不向用户或日志泄漏响应正文", async () => {
  const service = createAiChatService(createConfig(), {
    async fetchImpl() {
      return new Response(JSON.stringify({ error: { message: "bad secret detail" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    },
  });

  await assert.rejects(
    service.openStream({ persona: "sulong", messages: [{ role: "user", content: "你好" }] }),
    (error) => (
      error.statusCode === 502 &&
      /检查后端 AI_API_KEY/.test(error.message) &&
      error.upstreamStatus === 401 &&
      error.upstreamMessage === undefined
    ),
  );
});

test("每个客户端按配置限制 AI 请求频率", async () => {
  let now = 1000;
  const service = createAiChatService(createConfig({ aiRateLimitMax: 1, aiRateLimitWindowMs: 1000 }), {
    now: () => now,
    async fetchImpl() {
      return createSseResponse([sseEvent({ type: "response.completed" })]);
    },
  });
  const input = { persona: "sulong", messages: [{ role: "user", content: "你好" }] };

  await service.openStream(input, { clientKey: "client-a" });
  await assert.rejects(
    service.openStream(input, { clientKey: "client-a" }),
    (error) => error.statusCode === 429 && error.retryAfterSeconds === 1,
  );
  await assert.doesNotReject(service.openStream(input, { clientKey: "client-b" }));
  now = 2000;
  await assert.doesNotReject(service.openStream(input, { clientKey: "client-a" }));
});
