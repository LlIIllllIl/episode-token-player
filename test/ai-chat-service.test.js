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

// 手动控制的上游流，行为对齐 undici body：abort 信号触发后挂起的 read 立即拒绝。
function createManualSseStream(signal) {
  const encoder = new TextEncoder();
  let streamController = null;
  let aborted = false;
  const abort = () => {
    aborted = true;
    const error = new Error("The operation was aborted");
    error.name = "AbortError";
    streamController?.error(error);
  };
  signal?.addEventListener("abort", abort, { once: true });

  return {
    stream: new ReadableStream({
      start(controller) {
        streamController = controller;
      },
    }),
    push(payload) {
      streamController?.enqueue(encoder.encode(payload));
    },
    finish() {
      signal?.removeEventListener("abort", abort);
      streamController?.close();
    },
    isAborted: () => aborted,
  };
}

// 排空微任务队列：让 reader.read 的 resolve 与生成器的 yield 链跑完。
function settle() {
  let chain = Promise.resolve();
  for (let index = 0; index < 10; index += 1) {
    chain = chain.then(() => new Promise((resolve) => setImmediate(resolve)));
  }
  return chain;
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
  assert.match(sulong.instructions, /但你不是汪苏泷本人/);
  assert.match(sulong.instructions, /对方认真求助时/);
  assert.match(pangbao.instructions, /林俊杰/);
  assert.match(pangbao.instructions, /但你不是林俊杰本人/);
  assert.match(pangbao.instructions, /给建议用“三步法”/);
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

test("双宝同屏模式校验、专属提示与观看上下文清洗", () => {
  const normalized = normalizeChatInput({
    persona: "sulong",
    mode: "dual_theater",
    messages: [{ role: "user", content: "一起看" }],
    watchContext: {
      dramaName: "  剧名\n#标签  ",
      episodeTitle: "第 1 集",
      progressText: "看到 01:05",
      poster: "https://example.com/poster.jpg",
    },
  });
  assert.equal(normalized.mode, "dual_theater");
  assert.equal(normalized.persona, "sulong");
  assert.match(normalized.instructions, /双宝同屏陪看席/);
  assert.match(normalized.instructions, /\[素龙\]:/);
  assert.match(normalized.instructions, /\[胖宝\]:/);
  assert.match(normalized.instructions, /不是本人或团队/);
  assert.equal(normalized.watchContextText, "剧名 标签 · 第 1 集 · 看到 01:05");
  assert.equal(normalized.watchContextText.includes("poster"), false);
  assert.deepEqual(normalized.messages, [{ role: "user", content: "一起看" }]);

  const single = normalizeChatInput({
    persona: "sulong",
    messages: [{ role: "user", content: "你好" }],
  });
  assert.equal(single.mode, "single");
  assert.equal(single.watchContextText, "");

  for (const mode of ["dual", "theater", 1]) {
    assert.throws(
      () => normalizeChatInput({ persona: "sulong", mode, messages: [{ role: "user", content: "你好" }] }),
      /聊天模式/,
      String(mode),
    );
  }
  const ignoredContext = normalizeChatInput({
    persona: "sulong",
    mode: "dual_theater",
    messages: [{ role: "user", content: "你好" }],
    watchContext: "https://example.com",
  });
  assert.equal(ignoredContext.watchContextText, "");

  const longContext = normalizeChatInput({
    persona: "sulong",
    mode: "dual_theater",
    messages: [{ role: "user", content: "你好" }],
    watchContext: {
      dramaName: "剧".repeat(100),
      episodeTitle: "集".repeat(100),
      progressText: "秒".repeat(100),
    },
  });
  assert.ok(longContext.watchContextText.length <= 120);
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

test("AI 单轮正文超过上限时中止，避免服务端持续累积", async () => {
  const service = createAiChatService(createConfig({ aiTools: [] }), {
    async fetchImpl() {
      return createSseResponse([
        sseEvent({ type: "response.output_text.delta", delta: "x".repeat(3001) }),
        sseEvent({ type: "response.completed" }),
      ]);
    },
  });

  await assert.rejects(
    service.openStream({
      persona: "sulong",
      messages: [{ role: "user", content: "你好" }],
    }).then(collect),
    (error) => error.statusCode === 502 && /回答过长/.test(error.message),
  );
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

test("双宝同屏请求只留片库搜索、压低碳推理档且上下文只进只读围栏", async () => {
  const calls = [];
  const accepted = [];
  const service = createAiChatService(
    createConfig({ aiTools: ["web_search", "image_generation", "drama_search"], aiReasoningEffort: "max" }),
    {
      async fetchImpl(_url, options) {
        calls.push(JSON.parse(options.body));
        return createSseResponse([sseEvent({ type: "response.completed" })]);
      },
      async searchDramas() { return { results: [] }; },
    },
  );
  await collect(await service.openStream({
    persona: "sulong",
    mode: "dual_theater",
    messages: [{ role: "user", content: "这段好燃" }],
    watchContext: { dramaName: "剧名", episodeTitle: "第 1 集", progressText: "看到 01:05" },
  }, {
    clientKey: "dual-1",
    async onUserInputAccepted(message) { accepted.push(message); },
  }));

  const request = calls[0];
  assert.deepEqual(request.reasoning, { effort: "low" });
  assert.deepEqual(request.tools, [{
    type: "function",
    name: "drama_search",
    description: "搜索本站影片库，返回匹配的剧集列表。用户想找剧、问有没有某部剧、求推荐片源时调用。",
    parameters: {
      type: "object",
      properties: { keyword: { type: "string", description: "剧名关键词" } },
      required: ["keyword"],
    },
  }]);
  assert.match(request.instructions, /\[观看上下文开始\] 剧名 · 第 1 集 · 看到 01:05 \[观看上下文结束\]/);
  assert.equal(JSON.stringify(request.input).includes("看到 01:05"), false, "上下文不写进用户消息");
  assert.equal(JSON.stringify(request.input).includes("剧名"), false);
  assert.deepEqual(accepted, [{ persona: "dual_theater", content: "这段好燃" }]);

  // 单聊维持原有工具与推理档，不因双宝功能被误伤。
  await collect(await service.openStream({
    persona: "sulong",
    messages: [{ role: "user", content: "你好" }],
  }, { clientKey: "single-1" }));
  assert.deepEqual(calls[1].tools.map((tool) => tool.name || tool.type), ["web_search", "image_generation", "drama_search"]);
  assert.deepEqual(calls[1].reasoning, { effort: "max" });
});

test("AI 服务通过校验和限流后只提交本次用户输入", async () => {
  const sequence = [];
  const accepted = [];
  const service = createAiChatService(createConfig({ aiTools: [] }), {
    async fetchImpl() {
      sequence.push("fetch");
      return createSseResponse([sseEvent({ type: "response.completed" })]);
    },
  });

  await collect(await service.openStream({
    persona: "pangbao",
    messages: [
      { role: "user", content: "历史输入" },
      { role: "assistant", content: "历史输出" },
      { role: "user", content: "  本次输入  " },
    ],
  }, {
    clientKey: "client-a",
    async onUserInputAccepted(message) {
      sequence.push("record");
      accepted.push(message);
    },
  }));

  assert.deepEqual(sequence, ["record", "fetch"]);
  assert.deepEqual(accepted, [{ persona: "pangbao", content: "本次输入" }]);
});

test("无效或被限流的 AI 请求不会提交用户输入", async () => {
  const accepted = [];
  const service = createAiChatService(createConfig({ aiRateLimitMax: 1, aiRateLimitWindowMs: 1000 }), {
    async fetchImpl() {
      return createSseResponse([sseEvent({ type: "response.completed" })]);
    },
  });
  const onUserInputAccepted = async (message) => accepted.push(message);
  const validInput = { persona: "sulong", messages: [{ role: "user", content: "你好" }] };

  await assert.rejects(
    service.openStream({
      persona: "sulong",
      messages: [{ role: "assistant", content: "不是用户输入" }],
    }, { clientKey: "client-a", onUserInputAccepted }),
    (error) => error.statusCode === 400,
  );
  await collect(await service.openStream(validInput, { clientKey: "client-a", onUserInputAccepted }));
  await assert.rejects(
    service.openStream(validInput, { clientKey: "client-a", onUserInputAccepted }),
    (error) => error.statusCode === 429,
  );

  assert.deepEqual(accepted, [{ persona: "sulong", content: "你好" }]);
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
  assert.equal(calls[0].tools.some((tool) => tool.name === "drama_search"), true);
  assert.deepEqual(calls[0].tools.filter((tool) => !tool.name), [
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

  await collect(await makeService(createConfig({ aiReasoningEffort: "none" })).openStream(input, { clientKey: "c" }));
  assert.deepEqual(calls[2].reasoning, { effort: "none" }, "none 保持原值，不被改写为 low");

  await collect(await makeService(createConfig({ aiReasoningEffort: "minimal" })).openStream(input, { clientKey: "c" }));
  assert.deepEqual(calls[3].reasoning, { effort: "minimal" }, "minimal 保持原值，不被改写为 low");
});

test("双宝同屏仅向下夹紧高推理档，none/minimal/low/空值原样保留", async () => {
  const calls = [];
  const makeService = (config) => createAiChatService(config, {
    async fetchImpl(url, options) {
      calls.push(JSON.parse(options.body));
      return createSseResponse([sseEvent({ type: "response.completed" })]);
    },
  });
  const input = {
    persona: "sulong",
    mode: "dual_theater",
    messages: [{ role: "user", content: "一起看" }],
  };
  const efforts = ["", "none", "minimal", "low", "medium", "high", "xhigh", "max"];
  for (const effort of efforts) {
    await collect(await makeService(createConfig({ aiReasoningEffort: effort })).openStream(input, { clientKey: "c" }));
  }
  assert.equal(calls[0].reasoning, undefined);
  assert.deepEqual(calls.slice(1, 4).map((body) => body.reasoning), [
    { effort: "none" }, { effort: "minimal" }, { effort: "low" },
  ]);
  assert.deepEqual(calls.slice(4).map((body) => body.reasoning), [
    { effort: "low" }, { effort: "low" }, { effort: "low" }, { effort: "low" },
  ], "medium 及以上统一下调到 low");
  assert.equal(calls.every((body) => /双宝同屏陪看席/.test(body.instructions)), true, "全部请求使用同屏专属提示");
  assert.equal(calls.every((body) => body.mode === undefined && body.persona === undefined), true, "模式与角色只在服务端归一化，不透传上游");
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

test("空闲超时不会中断持续产出的长流", async (t) => {
  // 只 mock setTimeout：空闲计时器走虚拟时钟，setImmediate 排水保持真实，
  // 每块间隔 tick 900ms、超时上限 1000ms，累计 2700ms——旧的总时长实现
  // 在第二次 tick 跨过 1000ms 时就会中止，空闲实现则持续重置、永不触发。
  t.mock.timers.enable({ apis: ["setTimeout"] });

  let manual = null;
  const service = createAiChatService(createConfig({ aiRequestTimeoutMs: 1000 }), {
    async fetchImpl(url, options) {
      manual = createManualSseStream(options.signal);
      return new Response(manual.stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    },
  });

  const pending = service.openStream({
    persona: "sulong",
    messages: [{ role: "user", content: "讲个长故事" }],
  }, { clientKey: "idle-ok" }).then((stream) => collect(stream));
  await settle();

  for (const index of [1, 2, 3]) {
    manual.push(sseEvent({ type: "response.output_text.delta", delta: `第${index}段` }));
    await settle();
    t.mock.timers.tick(900);
  }
  manual.push(sseEvent({ type: "response.completed" }));
  await settle();

  assert.deepEqual(await pending, [
    { type: "delta", content: "第1段" },
    { type: "delta", content: "第2段" },
    { type: "delta", content: "第3段" },
  ]);
  assert.equal(manual.isAborted(), false);
});

test("上游持续静默超过空闲上限时中止并返回 504", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });

  let manual = null;
  const service = createAiChatService(createConfig({ aiRequestTimeoutMs: 1000 }), {
    async fetchImpl(url, options) {
      manual = createManualSseStream(options.signal);
      return new Response(manual.stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    },
  });

  const pending = service.openStream({
    persona: "sulong",
    messages: [{ role: "user", content: "你好" }],
  }, { clientKey: "idle-504" }).then((stream) => collect(stream));
  await settle();

  t.mock.timers.tick(1000);
  await assert.rejects(
    pending,
    (error) => error.statusCode === 504 && /AI 回应超时/.test(error.message),
  );
  assert.equal(manual.isAborted(), true);
});

test("onChunk 在每个上游网络块到达时触发", async () => {
  const chunks = [];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(encoder.encode(sseEvent({ type: "response.output_text.delta", delta: "甲" })));
      await settle();
      controller.enqueue(encoder.encode(sseEvent({ type: "response.completed" })));
      controller.close();
    },
  });

  const events = await collect(parseResponsesStream(stream, { onChunk: () => chunks.push(1) }));
  assert.deepEqual(events, [{ type: "delta", content: "甲" }]);
  assert.equal(chunks.length, 2);
});

function functionCallEvent(name = "drama_search", keyword = "繁花", callId = "call_1") {
  return sseEvent({
    type: "response.output_item.done",
    item: {
      type: "function_call",
      call_id: callId,
      name,
      arguments: JSON.stringify({ keyword }),
      status: "completed",
    },
  });
}

function makeSearchResults(count = 2) {
  return Array.from({ length: count }, (_, index) => ({
    title: `剧${index + 1}`,
    detailUrl: `/dytt/vod/${100 + index}.html`,
    cover: `https://api.example/cover/${index}.jpg`,
    remark: "更新至12集",
    meta: "2024",
    actors: "演员甲 演员",
    channelId: "dytt",
    channelName: "电影天堂",
    sourceName: "电影天堂",
    desc: "很长的剧情简介".repeat(20),
  }));
}

test("drama_search 完整循环：本地执行后带结果二次请求上游", async () => {
  const calls = [];
  const searchedKeywords = [];
  const service = createAiChatService(createConfig(), {
    async fetchImpl(url, options) {
      calls.push(JSON.parse(options.body));
      if (calls.length === 1) {
        return createSseResponse([
          functionCallEvent(),
          sseEvent({ type: "response.completed" }),
        ]);
      }
      return createSseResponse([
        sseEvent({ type: "response.output_text.delta", delta: "找到了" }),
        sseEvent({ type: "response.completed" }),
      ]);
    },
    async searchDramas(keyword) {
      searchedKeywords.push(keyword);
      return {
        keyword,
        results: makeSearchResults(8),
        pagination: {
          currentPage: 1,
          totalPages: 3,
          previous: null,
          next: { page: 2, url: "/all/search?wd=%E7%B9%81%E8%8A%B1&page=2" },
        },
      };
    },
  });

  const events = await collect(await service.openStream({
    persona: "sulong",
    messages: [{ role: "user", content: "找找繁花" }],
  }, { clientKey: "fn-1" }));

  assert.equal(calls.length, 2);
  assert.deepEqual(searchedKeywords, ["繁花"]);
  assert.match(calls[0].instructions, /drama_search/);
  assert.equal(calls[0].tools.some((tool) => tool.name === "drama_search"), true);

  // 事件序列：activity → results → 第二轮的 delta。
  assert.deepEqual(events.map((event) => event.type), ["activity", "results", "delta"]);
  assert.equal(events[0].action, "drama_search");
  assert.equal(events[0].query, "繁花");
  assert.deepEqual(events[1].items.map((item) => item.title), [
    "剧1", "剧2", "剧3", "剧4", "剧5", "剧6", "剧7", "剧8",
  ]);
  assert.equal(events[1].keyword, "繁花");
  assert.deepEqual(events[1].pagination, {
    currentPage: 1,
    totalPages: 3,
    previous: null,
    next: { page: 2, url: "/all/search?wd=%E7%B9%81%E8%8A%B1&page=2" },
  });
  // 裁剪后字段：不含 desc，控制回传 token；演员和渠道信息透传给前端卡片展示。
  assert.deepEqual(Object.keys(events[1].items[0]).sort(), [
    "actors", "channelId", "channelName", "cover", "detailUrl", "meta", "remark", "sourceName", "title",
  ]);
  assert.equal(events[1].items[0].channelName, "电影天堂");

  // 第二轮 input 末尾：function_call 回显 + function_call_output 成对出现。
  const tail = calls[1].input.slice(-2);
  assert.equal(tail[0].type, "function_call");
  assert.equal(tail[0].call_id, "call_1");
  assert.equal(tail[0].name, "drama_search");
  assert.equal(tail[1].type, "function_call_output");
  assert.equal(tail[1].call_id, "call_1");
  const output = JSON.parse(tail[1].output);
  assert.equal(output.count, 8);
  assert.equal(output.items[0].desc, undefined);
});

test("工具执行失败时错误折叠进 function_call_output，流不中断", async () => {
  const calls = [];
  const service = createAiChatService(createConfig(), {
    async fetchImpl(url, options) {
      calls.push(JSON.parse(options.body));
      if (calls.length === 1) {
        return createSseResponse([
          functionCallEvent("drama_search", "坏关键词"),
          sseEvent({ type: "response.completed" }),
        ]);
      }
      return createSseResponse([
        sseEvent({ type: "response.output_text.delta", delta: "搜索挂了但我说完了" }),
        sseEvent({ type: "response.completed" }),
      ]);
    },
    async searchDramas() {
      throw new Error("上游被 WAF 拦截");
    },
  });

  const events = await collect(await service.openStream({
    persona: "sulong",
    messages: [{ role: "user", content: "找找" }],
  }, { clientKey: "fn-2" }));

  assert.equal(calls.length, 2);
  assert.deepEqual(events.map((event) => event.type), ["activity", "delta"]);
  const output = JSON.parse(calls[1].input.at(-1).output);
  assert.equal(output.error, "上游被 WAF 拦截");
  assert.equal(events.at(-1).content, "搜索挂了但我说完了");
});

test("轮次超限仍要求调用工具时以 502 结束", async () => {
  const calls = [];
  const service = createAiChatService(createConfig(), {
    async fetchImpl(url, options) {
      calls.push(JSON.parse(options.body));
      return createSseResponse([
        functionCallEvent("drama_search", "循环", `call_${calls.length}`),
        sseEvent({ type: "response.completed" }),
      ]);
    },
    async searchDramas() {
      return { results: [] };
    },
  });

  // 首轮 + 3 次带结果的往返 = 4 次 fetch；第 5 次调用前达到上限。
  await assert.rejects(
    collect(await service.openStream({
      persona: "sulong",
      messages: [{ role: "user", content: "循环" }],
    }, { clientKey: "fn-3" })),
    (error) => error.statusCode === 502 && /循环调用/.test(error.message),
  );
  assert.equal(calls.length, 4);
});

test("AI_TOOLS 未包含 drama_search 时不声明该工具也不追加提示", async () => {
  const calls = [];
  const service = createAiChatService(createConfig({ aiTools: ["web_search"] }), {
    async fetchImpl(url, options) {
      calls.push(JSON.parse(options.body));
      return createSseResponse([sseEvent({ type: "response.completed" })]);
    },
    async searchDramas() {
      throw new Error("不应被调用");
    },
  });

  await collect(await service.openStream({
    persona: "sulong",
    messages: [{ role: "user", content: "你好" }],
  }, { clientKey: "fn-4" }));

  assert.equal(calls[0].tools.some((tool) => tool.name === "drama_search"), false);
  assert.doesNotMatch(calls[0].instructions, /drama_search/);
});
