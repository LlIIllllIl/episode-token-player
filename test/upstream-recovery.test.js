"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { completeWorkingNodes, probeCandidates } = require("../scripts/select-mihomo-node");
const { NodeUpstreamError } = require("../src/server/services/node-upstream-client");
const {
  createNodeUpstreamFetcher,
  createRefreshCoordinator,
  isProxyPolicyError,
  proxyFailureKind,
} = require("../src/server/services/upstream-fetcher");

const SEARCH_ORIGIN = "https://tskscn.com";
const LOCAL_PROXY = "http://127.0.0.1:7891";

function createConfig(overrides = {}) {
  return {
    searchOrigin: SEARCH_ORIGIN,
    upstreamProxy: LOCAL_PROXY,
    upstreamProxyRequired: true,
    upstreamClient: "curl_cffi",
    upstreamRequestTimeoutMs: 1000,
    upstreamHedgeDelayMs: 1,
    upstreamAffinityHedgeDelayMs: 1,
    upstreamHedgeMaxProxies: 1,
    upstreamProxyTimeoutFailureLimit: 2,
    upstreamProxyTimeoutCooldownMs: 30000,
    upstreamProxyPolicyFailureLimit: 1,
    upstreamProxyPolicyCooldownMs: 30000,
    upstreamMinIntervalMs: 0,
    upstreamJitterMs: 0,
    fetchRetryLimit: 0,
    mihomoSelectorCommand: "",
    mihomoSelectorCooldownMs: 300000,
    mihomoSelectorFailureLimit: 2,
    mihomoSelectorTimeoutMs: 55000,
    mihomoRecoveryNodeTimeoutMs: 12000,
    mihomoRecoveryFailureLimit: 4,
    mihomoRecoveryHedgeNodeCount: 1,
    mihomoRefreshCommand: "",
    mihomoRefreshCheckFile: "/tmp/test-provider-last-check",
    mihomoRefreshIntervalMs: 1800000,
    ...overrides,
  };
}

function createDependencies(overrides = {}) {
  return {
    fs: {
      statSync() {
        return { mtimeMs: Date.now() };
      },
    },
    sleep: async () => {},
    ...overrides,
  };
}

test("CDN 和 WAF 错误被识别为代理策略失败", () => {
  const cdnError = new NodeUpstreamError("CDN 浏览器验证未通过", "ECDNDEFEND");
  const wafError = new NodeUpstreamError("目标站拒绝请求", "EUPSTREAM_WAF");
  const parseError = new NodeUpstreamError("页面结构变化", "EUPSTREAM_PARSE");

  assert.equal(isProxyPolicyError(cdnError), true);
  assert.equal(isProxyPolicyError(wafError), true);
  assert.equal(isProxyPolicyError(parseError), false);
  assert.equal(proxyFailureKind(cdnError), "policy");
  assert.equal(proxyFailureKind(new NodeUpstreamError("代理连接失败", "EPROXY_CONNECT")), "transport");
  assert.equal(proxyFailureKind(parseError), "");
});

test("CDN 验证失败后严格重选、重建会话并重试当前请求", async () => {
  const requests = [];
  const selectorCalls = [];
  let resetCount = 0;
  const curlCffiClient = {
    async requestText(url, options) {
      requests.push({ url, options });
      if (requests.length === 1) {
        throw new NodeUpstreamError("CDN 浏览器验证未通过", "ECDNDEFEND");
      }
      return { statusCode: 200, finalUrl: url, body: "ok" };
    },
    reset() {
      resetCount += 1;
    },
    close() {},
  };
  const fetcher = createNodeUpstreamFetcher(
    createConfig({ mihomoSelectorCommand: "/usr/local/bin/episode-mihomo-select-node" }),
    createDependencies({
      curlCffiClient,
      execFile(command, args, options, callback) {
        selectorCalls.push({ command, args, options });
        queueMicrotask(() => callback(null, "selected", ""));
      },
    }),
  );

  const result = await fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 });

  assert.equal(result.body, "ok");
  assert.equal(result.upstreamProxy, LOCAL_PROXY);
  assert.equal(requests.length, 2);
  assert.equal(selectorCalls.length, 1);
  assert.equal(selectorCalls[0].options.env.MIHOMO_REQUIRE_VERIFIED, "1");
  assert.equal(selectorCalls[0].options.env.MIHOMO_HEDGE_NODE_COUNT, "1");
  assert.equal(resetCount, 1);
  fetcher.close();
});

test("并发 CDN 失败共用同一次节点重选", async () => {
  let selected = false;
  let requestCount = 0;
  let selectorCount = 0;
  const curlCffiClient = {
    async requestText(url) {
      requestCount += 1;
      if (!selected) {
        throw new NodeUpstreamError("CDN 浏览器验证未通过", "ECDNDEFEND");
      }
      return { statusCode: 200, finalUrl: url, body: "ok" };
    },
    reset() {},
    close() {},
  };
  const fetcher = createNodeUpstreamFetcher(
    createConfig({ mihomoSelectorCommand: "/usr/local/bin/episode-mihomo-select-node" }),
    createDependencies({
      curlCffiClient,
      execFile(command, args, options, callback) {
        selectorCount += 1;
        setTimeout(() => {
          selected = true;
          callback(null, "selected", "");
        }, 5);
      },
    }),
  );

  const results = await Promise.all([
    fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 }),
    fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 }),
  ]);

  assert.deepEqual(results.map((item) => item.body), ["ok", "ok"]);
  assert.equal(selectorCount, 1);
  assert.equal(requestCount, 4);
  fetcher.close();
});

test("没有重选能力时策略失败代理会进入冷却", async () => {
  const curlCffiClient = {
    async requestText() {
      throw new NodeUpstreamError("CDN 浏览器验证未通过", "ECDNDEFEND");
    },
    close() {},
  };
  const fetcher = createNodeUpstreamFetcher(
    createConfig(),
    createDependencies({ curlCffiClient }),
  );

  await assert.rejects(
    fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 }),
    (error) => error.code === "ECDNDEFEND",
  );
  await assert.rejects(
    fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 }),
    (error) => error.code === "EPROXY_DISABLED" && /自动重选|维护脚本/.test(error.message),
  );
  fetcher.close();
});

test("多个本地端口映射到同一真实节点时只发起一次请求", async () => {
  const requests = [];
  const curlCffiClient = {
    async requestText(url, options) {
      requests.push(options.proxy);
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { statusCode: 200, finalUrl: url, body: "ok" };
    },
    close() {},
  };
  const fetcher = createNodeUpstreamFetcher(
    createConfig({
      upstreamProxy: `${LOCAL_PROXY},http://127.0.0.1:7892`,
      upstreamHedgeMaxProxies: 2,
      mihomoSelectionFile: "/tmp/episode-selection.json",
    }),
    createDependencies({
      curlCffiClient,
      fs: {
        statSync() {
          return { mtimeMs: Date.now() };
        },
        readFileSync() {
          return JSON.stringify({ hedgeNodes: ["same-node", "same-node"] });
        },
      },
    }),
  );

  const result = await fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 });

  assert.equal(result.body, "ok");
  assert.deepEqual(requests, [LOCAL_PROXY]);
  fetcher.close();
});

test("多代理竞速直接请求目标地址，不额外访问根地址", async () => {
  const targetUrl = `${SEARCH_ORIGIN}/mobile/search/-------------.html?wd=x`;
  const requests = [];
  const curlCffiClient = {
    async requestText(url, options) {
      requests.push({ url, proxy: options.proxy });
      if (options.proxy === LOCAL_PROXY) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 50);
          options.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new NodeUpstreamError("代理请求已取消", "EABORT"));
          }, { once: true });
        });
      }
      return { statusCode: 200, finalUrl: url, body: "ok" };
    },
    close() {},
  };
  const fetcher = createNodeUpstreamFetcher(
    createConfig({
      upstreamProxy: `${LOCAL_PROXY},http://127.0.0.1:7892`,
      upstreamHedgeMaxProxies: 2,
    }),
    createDependencies({ curlCffiClient }),
  );

  const result = await fetcher.fetchText(targetUrl, { attempts: 0 });

  assert.equal(result.upstreamProxy, "http://127.0.0.1:7892");
  assert.deepEqual(requests.map((request) => request.url), [targetUrl, targetUrl]);
  fetcher.close();
});

test("fetcher 启动时预建当前代理 worker，但不触发供应商刷新", async () => {
  const prewarmCalls = [];
  const refreshCalls = [];
  const curlCffiClient = {
    async prewarm(proxies) {
      prewarmCalls.push(proxies);
    },
    close() {},
  };
  const fetcher = createNodeUpstreamFetcher(
    createConfig({
      upstreamProxy: `${LOCAL_PROXY},http://127.0.0.1:7892`,
      upstreamHedgeMaxProxies: 2,
      mihomoRefreshCommand: "/scripts/refresh.sh",
      upstreamWorkerPrewarmEnabled: true,
    }),
    createDependencies({
      curlCffiClient,
      execFile() {
        refreshCalls.push(true);
      },
    }),
  );

  const result = await fetcher.initialize();

  assert.equal(result.prewarmed, 2);
  assert.deepEqual(prewarmCalls, [[LOCAL_PROXY, "http://127.0.0.1:7892"]]);
  assert.deepEqual(refreshCalls, []);
  fetcher.close();
});

test("可以关闭启动 worker 预建而保持真实请求链路不变", async () => {
  let prewarmCount = 0;
  const fetcher = createNodeUpstreamFetcher(
    createConfig({ upstreamWorkerPrewarmEnabled: false }),
    createDependencies({
      curlCffiClient: {
        async prewarm() {
          prewarmCount += 1;
        },
        close() {},
      },
    }),
  );

  const result = await fetcher.initialize();

  assert.equal(result.skipped, true);
  assert.equal(prewarmCount, 0);
  fetcher.close();
});

test("严格选点只保留本轮通过目标站探针的节点", () => {
  const workingNodes = [{ node: "verified-now", result: { ok: true, ms: 800 } }];
  const result = completeWorkingNodes({
    allNodes: ["verified-now", "failed-now", "verified-before", "health-only"],
    desiredNodeCount: 4,
    failedNodeNames: new Set(["failed-now"]),
    groups: {
      "health-only": { alive: true, history: [{ delay: 20 }] },
    },
    previousNodes: ["failed-now", "health-only"],
    previousVerifiedNodes: ["failed-now", "verified-before"],
    regionNodes: ["verified-now", "failed-now", "verified-before", "health-only"],
    requireVerified: true,
    workingNodes,
  });

  assert.deepEqual(result, workingNodes);
});

test("常规选点也不会重新加入本轮已经失败的历史节点", () => {
  const result = completeWorkingNodes({
    allNodes: ["failed-now", "verified-before", "health-only"],
    desiredNodeCount: 3,
    failedNodeNames: new Set(["failed-now"]),
    groups: {
      "health-only": { alive: true, history: [{ delay: 20 }] },
    },
    previousNodes: ["failed-now"],
    previousVerifiedNodes: ["failed-now", "verified-before"],
    regionNodes: ["failed-now", "verified-before", "health-only"],
    requireVerified: false,
    workingNodes: [],
  });

  assert.equal(result.some((item) => item.node === "failed-now"), false);
  assert.deepEqual(
    result.map((item) => item.node),
    ["verified-before", "health-only"],
  );
});

test("严格选点达到连续失败阈值后仍继续寻找后续可用节点", async () => {
  const attempts = [];
  const logs = [];
  const result = await probeCandidates({
    candidates: ["bad-1", "bad-2", "working"],
    desiredNodeCount: 1,
    maxConsecutiveFailures: 2,
    async probe(node) {
      attempts.push(node);
      if (node !== "working") {
        throw new Error("目标站验证失败");
      }
      return { ok: true, count: 1, first: "结果", ms: 20 };
    },
    log(message) {
      logs.push(message);
    },
  });

  assert.deepEqual(attempts, ["bad-1", "bad-2", "working"]);
  assert.deepEqual(result.workingNodes.map((item) => item.node), ["working"]);
  assert.match(logs.join("\n"), /继续检查剩余候选节点/);
});

test("选点总预算耗尽时会在启动下一个探针前安全退出", async () => {
  let now = 0;
  const attempts = [];
  const result = await probeCandidates({
    candidates: ["first", "second"],
    desiredNodeCount: 2,
    maxConsecutiveFailures: 2,
    maxDurationMs: 5000,
    minimumProbeBudgetMs: 2000,
    now: () => now,
    async probe(node) {
      attempts.push(node);
      now += 4000;
      return { ok: true, count: 1, first: "结果", ms: 4000 };
    },
    log() {},
  });

  assert.deepEqual(attempts, ["first"]);
  assert.equal(result.budgetExhausted, true);
});

test("请求前维护在后台执行，不阻塞当前可用代理请求", async () => {
  let refreshCallback;
  const curlCffiClient = {
    async requestText(url) {
      return { statusCode: 200, finalUrl: url, body: "ok" };
    },
    close() {},
  };
  const fetcher = createNodeUpstreamFetcher(
    createConfig({ mihomoRefreshCommand: "/usr/local/bin/episode-mihomo-maintain" }),
    createDependencies({
      curlCffiClient,
      fs: {
        statSync() {
          return { mtimeMs: 0 };
        },
        readFileSync() {
          const error = new Error("not found");
          error.code = "ENOENT";
          throw error;
        },
      },
      execFile(command, args, options, callback) {
        refreshCallback = callback;
      },
    }),
  );

  const result = await fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 });

  assert.equal(result.body, "ok");
  assert.equal(typeof refreshCallback, "function");
  refreshCallback(null, "", "");
  await new Promise((resolve) => setImmediate(resolve));
  fetcher.close();
});

test("外部运行时版本或选点变化会清理旧出口会话和熔断状态", async () => {
  const selections = [
    { hedgeNodes: ["node-a", "node-b"], runtimeRevision: 1 },
    { hedgeNodes: ["node-a", "node-b"], runtimeRevision: 2 },
    { hedgeNodes: ["node-c", "node-d"], runtimeRevision: 2 },
  ];
  let readCount = 0;
  let resetCount = 0;
  const curlCffiClient = {
    async requestText(url) {
      return { statusCode: 200, finalUrl: url, body: "ok" };
    },
    reset() {
      resetCount += 1;
    },
    close() {},
  };
  const fetcher = createNodeUpstreamFetcher(
    createConfig({
      upstreamProxy: `${LOCAL_PROXY},http://127.0.0.1:7892`,
      upstreamHedgeMaxProxies: 2,
      mihomoSelectionFile: "/tmp/episode-selection.json",
    }),
    createDependencies({
      curlCffiClient,
      fs: {
        // 模拟真实原子替换：每次写入产生新的 stat 签名（mtime/size 均变化）。
        statSync() {
          return { mtimeMs: 1000 + readCount, size: 100 + readCount, ino: 7000 + readCount };
        },
        readFileSync() {
          return JSON.stringify(selections[Math.min(readCount++, selections.length - 1)]);
        },
      },
    }),
  );

  await fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 });
  await fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 });
  await fetcher.fetchText(`${SEARCH_ORIGIN}/`, { attempts: 0 });

  assert.equal(resetCount, 2);
  fetcher.close();
});

test("维护失败后有短退避，避免每个业务请求重复拉起脚本", async () => {
  let now = 120000;
  let refreshCount = 0;
  const coordinator = createRefreshCoordinator({
    intervalMs: 60000,
    retryIntervalMs: 30000,
    now: () => now,
    getCheckedAt: () => 0,
    refresh() {
      refreshCount += 1;
      throw new Error("维护失败");
    },
  });

  await assert.rejects(coordinator.ensureFresh(), /维护失败/);
  now += 1000;
  assert.equal(await coordinator.ensureFresh(), false);
  assert.equal(refreshCount, 1);
  now += 30000;
  await assert.rejects(coordinator.ensureFresh(), /维护失败/);
  assert.equal(refreshCount, 2);
});
