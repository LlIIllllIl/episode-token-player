"use strict";

const { execFile } = require("child_process");
const fs = require("fs");
const { createUpstreamProxyStore } = require("./upstream-proxy-store");
const { CookieJar, NodeUpstreamError, maskProxy, requestText } = require("./node-upstream-client");
const { createCurlCffiClient } = require("./curl-cffi-client");

const PROXY_POLICY_ERROR_CODES = new Set(["ECDNDEFEND", "EUPSTREAM_WAF"]);

function nowMs() {
  return Date.now();
}

function sameOrigin(left, right) {
  const leftUrl = new URL(left);
  const rightUrl = new URL(right);
  return leftUrl.protocol === rightUrl.protocol && leftUrl.host === rightUrl.host;
}

function createUpstreamError(message, code = "EUPSTREAM") {
  const error = new NodeUpstreamError(message, code);
  return error;
}

function errorMessage(error) {
  return String(error && error.message ? error.message : error || "");
}

function errorCode(error) {
  return String(error && error.code ? error.code : "").toUpperCase();
}

function isTimeoutError(error) {
  return errorCode(error) === "ETIMEDOUT" || /(ETIMEDOUT|超时|timeout|timed\s*out)/i.test(errorMessage(error));
}

function isProxyTransportError(error) {
  return (
    errorCode(error) === "EPROXY_CONNECT" ||
    /(Client network socket disconnected before secure TLS connection was established|socket hang up|ECONNRESET|ECONNREFUSED|EPIPE|Proxy CONNECT failed|代理连接失败)/i.test(
      errorMessage(error),
    )
  );
}

function isProxyPolicyError(error) {
  return PROXY_POLICY_ERROR_CODES.has(errorCode(error));
}

function proxyFailureKind(error) {
  if (isProxyPolicyError(error)) {
    return "policy";
  }

  if (isTimeoutError(error) || isProxyTransportError(error)) {
    return "transport";
  }

  return "";
}

class RequestGate {
  constructor(minIntervalMs, jitterMs) {
    this.minIntervalMs = Math.max(0, Number(minIntervalMs || 0));
    this.jitterMs = Math.max(0, Number(jitterMs || 0));
    this.nextAvailableMs = 0;
  }

  async wait() {
    const waitMs = Math.max(0, this.nextAvailableMs - nowMs());

    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    this.nextAvailableMs = nowMs() + this.minIntervalMs + Math.floor(Math.random() * (this.jitterMs + 1));
  }
}

function firstSuccessfulHedge(taskFactories, delayMs) {
  if (!Array.isArray(taskFactories) || taskFactories.length === 0) {
    return Promise.reject(new AggregateError([], "没有可执行的代理请求"));
  }

  return new Promise((resolve, reject) => {
    const controllers = taskFactories.map(() => new AbortController());
    const errors = new Array(taskFactories.length);
    const started = new Set();
    const timers = [];
    let failureCount = 0;
    let settled = false;

    function finishSuccess(value, winnerIndex) {
      if (settled) {
        return;
      }

      settled = true;
      timers.forEach(clearTimeout);
      controllers.forEach((controller, index) => {
        if (index !== winnerIndex) {
          controller.abort();
        }
      });
      resolve({ value, winnerIndex, errors });
    }

    function finishFailure(index, error) {
      if (settled) {
        return;
      }

      errors[index] = error;
      failureCount += 1;

      // 主请求提前失败时无需继续等待延迟，立即启动备用出口。
      if (index === 0 && taskFactories.length > 1) {
        launch(1);
      }

      if (failureCount === taskFactories.length) {
        settled = true;
        timers.forEach(clearTimeout);
        const aggregate = new AggregateError(errors, "所有竞速代理请求均失败");
        aggregate.errors = errors;
        reject(aggregate);
      }
    }

    function launch(index) {
      if (settled || started.has(index)) {
        return;
      }

      started.add(index);
      Promise.resolve()
        .then(() => taskFactories[index](controllers[index].signal))
        .then((value) => finishSuccess(value, index))
        .catch((error) => finishFailure(index, error));
    }

    launch(0);
    for (let index = 1; index < taskFactories.length; index += 1) {
      timers.push(setTimeout(() => launch(index), Math.max(0, Number(delayMs || 0)) * index));
    }
  });
}

function prioritizeProxyItems(items, preferredProxy) {
  const proxy = String(preferredProxy || "").trim();

  if (!proxy) {
    return items;
  }

  const preferredIndex = items.findIndex((item) => item.proxy === proxy);

  if (preferredIndex <= 0) {
    return items;
  }

  return [items[preferredIndex], ...items.slice(0, preferredIndex), ...items.slice(preferredIndex + 1)];
}

function createRefreshCoordinator({ intervalMs, getCheckedAt, refresh, now = nowMs, retryIntervalMs = 60000 }) {
  let refreshPromise = null;
  let lastAttemptAt = null;

  async function ensureFresh() {
    if (refreshPromise) {
      return refreshPromise;
    }

    const checkedAt = Number(await getCheckedAt()) || 0;
    const currentTime = now();

    if (refreshPromise) {
      return refreshPromise;
    }

    if (currentTime - checkedAt < Math.max(0, Number(intervalMs || 0))) {
      return false;
    }

    const attemptElapsedMs = lastAttemptAt === null ? Number.POSITIVE_INFINITY : currentTime - lastAttemptAt;
    if (attemptElapsedMs >= 0 && attemptElapsedMs < Math.max(0, Number(retryIntervalMs || 0))) {
      return false;
    }

    lastAttemptAt = currentTime;
    refreshPromise = Promise.resolve()
      .then(refresh)
      .then(() => true)
      .finally(() => {
        refreshPromise = null;
      });

    return refreshPromise;
  }

  return { ensureFresh };
}

function createNodeUpstreamFetcher(config, dependencies = {}) {
  const now = dependencies.now || nowMs;
  const execFileImpl = dependencies.execFile || execFile;
  const fsImpl = dependencies.fs || fs;
  const requestTextImpl = dependencies.requestText || requestText;
  const sleep = dependencies.sleep || ((durationMs) => new Promise((resolve) => setTimeout(resolve, durationMs)));
  const searchOrigin = String(config.searchOrigin || "https://tskscn.com").replace(/\/$/, "");
  const searchOriginUrl = `${searchOrigin}/`;
  const proxyStore =
    dependencies.proxyStore ||
    createUpstreamProxyStore({
      upstreamProxy: config.upstreamProxy,
      upstreamProxyRegion: config.upstreamProxyRegion,
      upstreamProxyRequired: config.upstreamProxyRequired !== false,
    });
  const proxyEnabled = config.upstreamProxyRequired !== false;
  const timeoutMs = Number(config.upstreamRequestTimeoutMs || process.env.UPSTREAM_REQUEST_TIMEOUT_MS || 25000);
  const insecureTls = !/^(0|false)$/i.test(String(config.upstreamNodeInsecureTls ?? process.env.UPSTREAM_NODE_INSECURE_TLS ?? "1"));
  const fetchRetryLimit = Number(config.fetchRetryLimit || 0);
  const proxyTimeoutFailureLimit = Math.max(1, Number(config.upstreamProxyTimeoutFailureLimit || process.env.UPSTREAM_PROXY_TIMEOUT_FAILURE_LIMIT || 3));
  const proxyTimeoutCooldownMs = Math.max(
    30000,
    Number(config.upstreamProxyTimeoutCooldownMs || process.env.UPSTREAM_PROXY_TIMEOUT_COOLDOWN_MS || 15 * 60 * 1000),
  );
  const proxyPolicyFailureLimit = Math.max(
    1,
    Number(config.upstreamProxyPolicyFailureLimit || process.env.UPSTREAM_PROXY_POLICY_FAILURE_LIMIT || 1),
  );
  const proxyPolicyCooldownMs = Math.max(
    30000,
    Number(config.upstreamProxyPolicyCooldownMs || process.env.UPSTREAM_PROXY_POLICY_COOLDOWN_MS || 2 * 60 * 1000),
  );
  const mihomoSelectorCommand = String(config.mihomoSelectorCommand || process.env.MIHOMO_SELECTOR_COMMAND || "").trim();
  const mihomoSelectorCooldownMs = Math.max(
    0,
    Number(config.mihomoSelectorCooldownMs || process.env.MIHOMO_SELECTOR_COOLDOWN_MS || 5 * 60 * 1000),
  );
  const mihomoSelectorFailureLimit = Math.max(
    1,
    Number(config.mihomoSelectorFailureLimit || process.env.MIHOMO_SELECTOR_FAILURE_LIMIT || 2),
  );
  const mihomoSelectorTimeoutMs = Math.max(
    30000,
    Number(config.mihomoSelectorTimeoutMs || process.env.MIHOMO_SELECTOR_TIMEOUT_MS || 55 * 1000),
  );
  const mihomoRefreshCommand = String(config.mihomoRefreshCommand || process.env.MIHOMO_REFRESH_COMMAND || "").trim();
  const mihomoRefreshCheckFile = String(
    config.mihomoRefreshCheckFile || process.env.MIHOMO_REFRESH_CHECK_FILE || "/etc/mihomo/provider-last-check",
  );
  const mihomoSelectionFile = String(
    config.mihomoSelectionFile || process.env.MIHOMO_SELECTION_FILE || "/etc/mihomo/episode-selection.json",
  );
  const mihomoRefreshIntervalMs = Math.max(
    0,
    Number(config.mihomoRefreshIntervalMs || process.env.MIHOMO_REFRESH_INTERVAL_MS || 30 * 60 * 1000),
  );
  const mihomoRefreshTimeoutMs = Math.max(
    1000,
    Number(config.mihomoRefreshTimeoutMs || process.env.MIHOMO_REFRESH_TIMEOUT_MS || 10 * 60 * 1000),
  );
  const hedgeDelayMs = Math.max(0, Number(config.upstreamHedgeDelayMs || process.env.UPSTREAM_HEDGE_DELAY_MS || 300));
  const affinityHedgeDelayMs = Math.max(
    hedgeDelayMs,
    Number(config.upstreamAffinityHedgeDelayMs || process.env.UPSTREAM_AFFINITY_HEDGE_DELAY_MS || 2500),
  );
  const hedgeMaxProxies = Math.max(1, Number(config.upstreamHedgeMaxProxies || process.env.UPSTREAM_HEDGE_MAX_PROXIES || 5));
  const curlCffiClient =
    String(config.upstreamClient || process.env.UPSTREAM_CLIENT || "curl_cffi").toLowerCase() === "curl_cffi"
      ? dependencies.curlCffiClient || createCurlCffiClient(config)
      : null;
  const gates = new Map();
  const sessions = new Map();
  const originWarmups = new Set();
  const proxyHealth = new Map();
  let lastMihomoSelectorAt = null;
  let mihomoSelectorPromise = null;
  let lastSelectionSnapshot = null;
  let selectionFileCache = null;
  const refreshCoordinator = createRefreshCoordinator({
    intervalMs: mihomoRefreshIntervalMs,
    now,
    retryIntervalMs: Math.min(60000, mihomoRefreshIntervalMs),
    getCheckedAt() {
      try {
        return fsImpl.statSync(mihomoRefreshCheckFile).mtimeMs;
      } catch (error) {
        if (error.code === "ENOENT") {
          return 0;
        }

        throw error;
      }
    },
    refresh() {
      if (!mihomoRefreshCommand) {
        return;
      }

      return new Promise((resolve, reject) => {
        execFileImpl(
          mihomoRefreshCommand,
          [],
          {
            timeout: mihomoRefreshTimeoutMs,
            env: {
              ...process.env,
              MIHOMO_REFRESH_WAIT_SECONDS: "60",
            },
          },
          (error, stdout, stderr) => {
            if (stdout && stdout.trim()) {
              console.log(stdout.trim());
            }

            if (stderr && stderr.trim()) {
              console.warn(stderr.trim());
            }

            if (error) {
              reject(error);
              return;
            }

            resolve();
          },
        );
      });
    },
  });

  function scheduleProviderRefresh() {
    if (!proxyEnabled) {
      return;
    }

    // 使用 stale-while-revalidate：维护任务在后台单飞，当前请求继续使用最后一次成功节点。
    void refreshCoordinator.ensureFresh().catch((error) => {
      console.warn(`iGG provider 后台维护失败，继续使用现有节点：${errorMessage(error)}`);
    });
  }

  function getProxyKey(proxyItem) {
    return proxyItem.proxy || "direct";
  }

  function getGate(proxyItem) {
    const key = getProxyKey(proxyItem);

    if (!gates.has(key)) {
      gates.set(key, new RequestGate(config.upstreamMinIntervalMs || 0, config.upstreamJitterMs || 0));
    }

    return gates.get(key);
  }

  function getProxyHealth(proxyItem) {
    const key = getProxyKey(proxyItem);

    if (!proxyHealth.has(key)) {
      proxyHealth.set(key, {
        policyFailures: 0,
        timeoutFailures: 0,
        disabledUntilMs: 0,
        lastError: "",
      });
    }

    return proxyHealth.get(key);
  }

  function getDisabledRemainingMs(proxyItem) {
    const state = proxyHealth.get(getProxyKey(proxyItem));

    if (!state || !state.disabledUntilMs) {
      return 0;
    }

    const remainingMs = state.disabledUntilMs - now();

    if (remainingMs <= 0) {
      state.policyFailures = 0;
      state.timeoutFailures = 0;
      state.disabledUntilMs = 0;
      state.lastError = "";
      return 0;
    }

    return remainingMs;
  }

  function resetProxyFailures(proxyItem) {
    const state = proxyHealth.get(getProxyKey(proxyItem));

    if (!state) {
      return;
    }

    state.policyFailures = 0;
    state.timeoutFailures = 0;
    state.disabledUntilMs = 0;
    state.lastError = "";
  }

  function recordProxyFailure(proxyItem, error) {
    if (!proxyItem.proxy) {
      return "";
    }

    const kind = proxyFailureKind(error);
    if (!kind) {
      return "";
    }

    const state = getProxyHealth(proxyItem);
    if (kind === "policy") {
      state.policyFailures += 1;
      state.timeoutFailures = 0;
    } else {
      state.timeoutFailures += 1;
      state.policyFailures = 0;
    }
    state.lastError = error.message || String(error || "");
    const failureCount = kind === "policy" ? state.policyFailures : state.timeoutFailures;
    const failureLimit = kind === "policy" ? proxyPolicyFailureLimit : proxyTimeoutFailureLimit;
    const cooldownMs = kind === "policy" ? proxyPolicyCooldownMs : proxyTimeoutCooldownMs;

    if (failureCount < failureLimit || state.disabledUntilMs > now()) {
      return kind;
    }

    state.disabledUntilMs = now() + cooldownMs;
    const label = proxyItem.name || maskProxy(proxyItem.proxy || "");
    const reason = kind === "policy" ? "目标站策略拒绝" : "连接超时或传输失败";
    console.warn(
      `代理临时禁用：${label} 连续${reason} ${failureCount} 次，${Math.round(cooldownMs / 1000)}s 后重试：${state.lastError}`,
    );
    return kind;
  }

  function getProxyFailureCount(proxyItem, kind) {
    const state = getProxyHealth(proxyItem);
    return kind === "policy" ? state.policyFailures : state.timeoutFailures;
  }

  function shouldRunMihomoSelector(error, proxyItem) {
    if (!mihomoSelectorCommand) {
      return false;
    }

    if (!proxyItem || !/^https?:\/\/(127\.0\.0\.1|localhost):789[0-5](?:[/?]|$)/i.test(proxyItem.proxy || "")) {
      return false;
    }

    // Mihomo 本地端口拒绝连接时应交给 systemd 拉起服务，执行节点选择脚本只会继续失败。
    if (/ECONNREFUSED\s+(127\.0\.0\.1|localhost):789[0-5]/i.test(errorMessage(error))) {
      return false;
    }

    const kind = proxyFailureKind(error);
    if (kind === "policy") {
      return getProxyFailureCount(proxyItem, kind) >= proxyPolicyFailureLimit;
    }

    return kind === "transport" && getProxyFailureCount(proxyItem, kind) >= mihomoSelectorFailureLimit;
  }

  function resetProxyRuntimeState() {
    proxyHealth.clear();
    sessions.clear();
    originWarmups.clear();
    gates.clear();
    selectionFileCache = null;
    curlCffiClient?.reset?.();
  }

  async function runMihomoSelector(error) {
    if (!mihomoSelectorCommand) {
      return false;
    }

    if (mihomoSelectorPromise) {
      return mihomoSelectorPromise;
    }

    const elapsedMs = lastMihomoSelectorAt === null ? Number.POSITIVE_INFINITY : now() - lastMihomoSelectorAt;

    if (elapsedMs >= 0 && elapsedMs < mihomoSelectorCooldownMs) {
      console.warn(`Mihomo 节点重选跳过：距离上次重选 ${Math.round(elapsedMs)}ms，错误：${errorMessage(error)}`);
      return false;
    }

    lastMihomoSelectorAt = now();
    console.warn(`Mihomo 节点可能失效，触发自动重选：${errorMessage(error)}`);
    const selectorPromise = new Promise((resolve) => {
      execFileImpl(
        mihomoSelectorCommand,
        [],
        {
          timeout: mihomoSelectorTimeoutMs,
          env: {
            ...process.env,
            MIHOMO_SKIP_PREVIOUS: "1",
            MIHOMO_REQUIRE_VERIFIED: "1",
            MIHOMO_NODE_TEST_TIMEOUT_MS: String(config.mihomoRecoveryNodeTimeoutMs || 12 * 1000),
            MIHOMO_SELECTION_BUDGET_MS: String(Math.max(7000, mihomoSelectorTimeoutMs - 5000)),
            MIHOMO_MAX_CONSECUTIVE_FAILURES: String(config.mihomoRecoveryFailureLimit || 4),
            MIHOMO_HEDGE_NODE_COUNT: String(config.mihomoRecoveryHedgeNodeCount || 1),
          },
        },
        (execError, stdout, stderr) => {
          if (stdout && stdout.trim()) {
            console.warn(stdout.trim());
          }

          if (stderr && stderr.trim()) {
            console.warn(stderr.trim());
          }

          if (execError) {
            console.warn(`Mihomo 节点自动重选失败：${execError.message}`);
            resolve(false);
            return;
          }

          resetProxyRuntimeState();
          lastSelectionSnapshot = null;
          console.warn("Mihomo 节点自动重选完成，已重建上游会话并准备重试请求");
          resolve(true);
        },
      );
    });
    mihomoSelectorPromise = selectorPromise;

    try {
      return await selectorPromise;
    } finally {
      if (mihomoSelectorPromise === selectorPromise) {
        mihomoSelectorPromise = null;
      }
    }
  }

  function getSession(proxy) {
    const key = proxy;

    if (!sessions.has(key)) {
      sessions.set(key, new CookieJar(config.upstreamInitialCookie || ""));
    }

    return sessions.get(key);
  }

  function applyMihomoSelection(items) {
    if (!mihomoSelectionFile || typeof fsImpl.readFileSync !== "function") {
      return items;
    }

    try {
      const selection = readSelectionCached();
      const selectedNodes = Array.isArray(selection.hedgeNodes)
        ? selection.hedgeNodes.map((node) => String(node || "").trim()).filter(Boolean)
        : [];
      const effectiveNodes = selectedNodes.length > 0 ? selectedNodes : lastSelectionSnapshot?.nodes || [];
      const runtimeRevision = Math.max(0, Number(selection.runtimeRevision) || 0);
      const revision = JSON.stringify({ nodes: effectiveNodes, runtimeRevision });
      if (effectiveNodes.length > 0) {
        if (lastSelectionSnapshot && lastSelectionSnapshot.revision !== revision) {
          resetProxyRuntimeState();
          console.warn("检测到外部 Mihomo 节点变更，已清理旧出口会话和熔断状态");
        }
        lastSelectionSnapshot = { nodes: effectiveNodes, revision };
      }
      return applySelectionNodes(items, effectiveNodes);
    } catch {
      // 原子更新异常或短暂读失败时保留上一份有效映射，避免同一节点被重复竞速。
      if (lastSelectionSnapshot?.nodes?.length) {
        return applySelectionNodes(items, lastSelectionSnapshot.nodes);
      }
      return items;
    }
  }

  // 选点文件只在 stat 签名变化时才重新读取和解析，避免每次上游请求重复 IO。
  // 签名包含 ino：写入方是原子替换，即使 mtime/size 碰撞 inode 也必然变化。
  function readSelectionCached() {
    const stats = fsImpl.statSync(mihomoSelectionFile);
    const signature = `${stats.mtimeMs}:${stats.size}:${stats.ino ?? ""}`;
    if (selectionFileCache && selectionFileCache.signature === signature) {
      return selectionFileCache.value;
    }

    const value = JSON.parse(fsImpl.readFileSync(mihomoSelectionFile, "utf8"));
    selectionFileCache = { signature, value };
    return value;
  }

  function applySelectionNodes(items, selectedNodes) {
    const seenNodes = new Set();
    const output = [];

    for (const item of items) {
      const portIndex = String(item.proxy || "").match(/(?:127\.0\.0\.1|localhost):789([1-5])(?:[/?]|$)/i)?.[1];
      const node = portIndex ? String(selectedNodes[Number(portIndex) - 1] || "").trim() : "";
      if (node && seenNodes.has(node)) {
        continue;
      }
      if (node) {
        seenNodes.add(node);
      }
      output.push(node && !item.name ? { ...item, name: node } : item);
    }

    return output.length > 0 ? output : items;
  }

  function getProxyItems() {
    let items = [];

    try {
      items = applyMihomoSelection(proxyStore.getProxies());
    } catch (error) {
      throw createUpstreamError(error.message || "当前没有可用代理，请先运行维护脚本刷新代理", "EPROXY_CONFIG");
    }

    if (items.length === 0) {
      throw createUpstreamError("当前没有可用代理，请先运行维护脚本刷新代理", "EPROXY_CONFIG");
    }

    const activeItems = items.filter((item) => getDisabledRemainingMs(item) <= 0);

    if (activeItems.length === 0) {
      const nextRetryMs = Math.min(...items.map((item) => getDisabledRemainingMs(item)).filter((value) => value > 0));
      const waitText = Number.isFinite(nextRetryMs) ? `，约 ${Math.ceil(nextRetryMs / 1000)}s 后自动重试` : "";
      throw createUpstreamError(
        `当前所有代理已因连续失败被临时标记不可用${waitText}，请等待自动重选或运行维护脚本更换代理`,
        "EPROXY_DISABLED",
      );
    }

    return activeItems.slice(0, hedgeMaxProxies);
  }

  async function requestOnce(rawUrl, proxyItem, options = {}) {
    // 竞速落败方在排队节流前就已被取消：直接退出，不推后该出口的下一次真实请求。
    if (options.signal?.aborted) {
      throw createUpstreamError("代理请求已取消", "EABORT");
    }

    const proxy = proxyItem.proxy || "";
    const referer = options.referer === "" ? "" : options.referer || searchOriginUrl;

    const requestTimeoutMs = Math.max(1000, Number(options.timeoutMs || timeoutMs));

    await getGate(proxyItem).wait();

    if (options.signal?.aborted) {
      throw createUpstreamError("代理请求已取消", "EABORT");
    }

    try {
      if (curlCffiClient) {
        return await curlCffiClient.requestText(rawUrl, {
          proxy,
          referer,
          timeoutMs: requestTimeoutMs,
          signal: options.signal,
        });
      }

      const jar = getSession(proxy);
      return await requestTextImpl(rawUrl, {
        proxy,
        referer,
        jar,
        timeoutMs: requestTimeoutMs,
        insecureTls,
        signal: options.signal,
      });
    } catch (error) {
      if (error instanceof NodeUpstreamError) {
        throw error;
      }

      const message = proxy ? `代理连接失败：${error.message}` : `上游直连失败：${error.message}`;
      throw createUpstreamError(message, proxy ? "EPROXY_CONNECT" : "EUPSTREAM");
    }
  }

  async function ensureOriginVisited(rawUrl, proxyItem, options = {}) {
    if (options.skipOriginWarmup) {
      return;
    }

    if (!rawUrl || !sameOrigin(rawUrl, searchOriginUrl)) {
      return;
    }

    const parsed = new URL(rawUrl);

    if (parsed.pathname === "/" && !parsed.search && !parsed.hash) {
      return;
    }

    const key = `${proxyItem.proxy} ${searchOrigin}`;

    if (originWarmups.has(key)) {
      return;
    }

    await requestOnce(searchOriginUrl, proxyItem, {
      ...options,
      referer: "",
      skipOriginWarmup: true,
    });
    originWarmups.add(key);
  }

  async function fetchWithProxy(rawUrl, proxyItem, options = {}) {
    await ensureOriginVisited(rawUrl, proxyItem, { ...options, targetUrl: rawUrl });
    const result = await requestOnce(rawUrl, proxyItem, options);
    resetProxyFailures(proxyItem);
    return result;
  }

  function trackProxyError(proxyItem, error) {
    const kind = recordProxyFailure(proxyItem, error);
    if (!kind) {
      resetProxyFailures(proxyItem);
    }
    return shouldRunMihomoSelector(error, proxyItem);
  }

  // 启动预热：并发拉取各活跃出口的源站根路径，预付 Python worker 冷启动、
  // cdndefend 验证 Cookie 和 origin warmup 标记，消除用户首个搜索请求的排队延迟。
  async function warmup() {
    if (!proxyEnabled) {
      return;
    }

    scheduleProviderRefresh();

    let proxyItems;
    try {
      proxyItems = getProxyItems();
    } catch {
      // 维护脚本尚未产出可用出口时跳过预热，等待运行时按需建立。
      return;
    }

    const results = await Promise.allSettled(
      proxyItems.map((proxyItem) =>
        fetchWithProxy(searchOriginUrl, proxyItem, {
          referer: "",
          timeoutMs: Math.min(timeoutMs, 15000),
          skipOriginWarmup: true,
        }),
      ),
    );

    const failed = results.filter((item) => item.status === "rejected").length;
    if (failed > 0) {
      console.warn(`启动预热：${failed}/${proxyItems.length} 个出口预热失败，将在首次请求时重试`);
    }
  }

  async function fetchText(rawUrl, options = {}) {
    scheduleProviderRefresh();
    const preferredProxy = String(options.preferredProxy || "").trim();
    const proxyItems = prioritizeProxyItems(getProxyItems(), preferredProxy);
    const hasPreferredProxy = Boolean(preferredProxy && proxyItems.some((item) => item.proxy === preferredProxy));
    const requestHedgeDelayMs = hasPreferredProxy ? affinityHedgeDelayMs : hedgeDelayMs;
    const configuredAttempts = Number.isInteger(options.attempts)
      ? Math.max(0, options.attempts)
      : proxyItems.length > 1
        ? 0
        : fetchRetryLimit;
    let attemptLimit = configuredAttempts;
    let lastError = null;
    let selectorRecoveryAttempted = false;
    const allErrors = [];

    for (let attempt = 0; attempt <= attemptLimit; attempt += 1) {
      const currentProxyItems = attempt === 0 ? proxyItems : prioritizeProxyItems(getProxyItems(), preferredProxy);

      try {
        const { value, winnerIndex, errors } = await firstSuccessfulHedge(
          currentProxyItems.map((proxyItem) => (signal) => fetchWithProxy(rawUrl, proxyItem, { ...options, signal })),
          requestHedgeDelayMs,
        );

        for (let index = 0; index < errors.length; index += 1) {
          const error = errors[index];
          const proxyItem = currentProxyItems[index];

          if (!error || error.code === "EABORT") {
            continue;
          }

          if (trackProxyError(proxyItem, error)) {
            void runMihomoSelector(error);
          }
        }

        return {
          ...value,
          upstreamProxy: currentProxyItems[winnerIndex]?.proxy || "",
        };
      } catch (aggregate) {
        const errors = Array.isArray(aggregate.errors) ? aggregate.errors : [aggregate];
        let selectorError = null;

        for (let index = 0; index < currentProxyItems.length; index += 1) {
          const proxyItem = currentProxyItems[index];
          const error = errors[index];

          if (!error || error.code === "EABORT") {
            continue;
          }

          lastError = error;
          const label = proxyItem.name || maskProxy(proxyItem.proxy || "");
          allErrors.push(`${label}：${error.message}`);

          if (!selectorError && trackProxyError(proxyItem, error)) {
            selectorError = error;
          }
        }

        // 节点级失败达到阈值后，同步完成一次严格选点，并让本次请求直接重试。
        if (selectorError && !selectorRecoveryAttempted) {
          selectorRecoveryAttempted = true;
          const recovered = await runMihomoSelector(selectorError);
          if (recovered) {
            attemptLimit = Math.max(attemptLimit, attempt + 1);
          }
        }
      }

      if (attempt < attemptLimit) {
        await sleep(350 * (attempt + 1));
      }
    }

    if (proxyItems.length > 1) {
      throw createUpstreamError(`所有可用代理请求失败：${allErrors.join("；")}`, "EUPSTREAM_PROXY_POOL");
    }

    if (lastError) {
      throw lastError;
    }

    throw createUpstreamError("请求目标站失败", "EUPSTREAM");
  }

  return {
    close() {
      curlCffiClient?.close();
    },
    fetchText,
    warmup,
  };
}

function createUpstreamFetcher(config) {
  return createNodeUpstreamFetcher(config);
}

module.exports = {
  createNodeUpstreamFetcher,
  createRefreshCoordinator,
  createUpstreamFetcher,
  firstSuccessfulHedge,
  isProxyPolicyError,
  isProxyTransportError,
  isTimeoutError,
  prioritizeProxyItems,
  proxyFailureKind,
};
