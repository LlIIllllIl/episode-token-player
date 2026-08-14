#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const DEFAULT_STATE_FILE = "/etc/mihomo/episode-selection.json";
const DEFAULT_API = "http://127.0.0.1:9090";
const DEFAULT_PROXY = "http://127.0.0.1:7890";
const DEFAULT_MATCH_GROUP = "🐟 漏网之鱼";
const DEFAULT_MANUAL_GROUP = "🚀 手动切换";
const DEFAULT_PRIMARY_GROUP = "⚡ 主出口";
const DEFAULT_SECONDARY_GROUP = "🛡 备用出口";
const DEFAULT_HEDGE_GROUPS = [DEFAULT_PRIMARY_GROUP, DEFAULT_SECONDARY_GROUP, "🔁 竞速出口 3", "🔁 竞速出口 4", "🔁 竞速出口 5"];
const DEFAULT_KEYWORD = "玛丽外宿中";
const DEFAULT_ALLOWED_REGION_PATTERN = "台湾|台灣|香港|新加坡|Taiwan|Hong\\s*Kong|Singapore|🇹🇼|🇭🇰|🇸🇬";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readJson(path, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(path, payload) {
  const tmp = `${path}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, path);
}

function createRegionMatcher(pattern) {
  const source = String(pattern || DEFAULT_ALLOWED_REGION_PATTERN).trim();
  return new RegExp(source, "i");
}

function unique(items) {
  const seen = new Set();
  const output = [];

  for (const item of items) {
    if (!item || seen.has(item)) {
      continue;
    }

    seen.add(item);
    output.push(item);
  }

  return output;
}

function sameStringArray(left, right) {
  return JSON.stringify(Array.isArray(left) ? left : []) === JSON.stringify(Array.isArray(right) ? right : []);
}

function completeWorkingNodes({
  allNodes,
  desiredNodeCount,
  failedNodeNames,
  groups,
  previousNodes,
  previousVerifiedNodes,
  regionNodes,
  requireVerified,
  workingNodes,
}) {
  const completed = [...workingNodes];

  // CDN/WAF 恢复期间只能使用本轮真实访问目标站成功的节点。
  if (requireVerified) {
    return completed;
  }

  for (const node of previousVerifiedNodes) {
    if (
      completed.length >= desiredNodeCount ||
      failedNodeNames.has(node) ||
      !regionNodes.includes(node) ||
      completed.some((item) => item.node === node)
    ) {
      continue;
    }

    completed.push({
      node,
      result: { ok: true, preservedVerification: true, ms: Number.POSITIVE_INFINITY },
    });
  }

  const healthFallbacks = regionNodes
    .map((node) => {
      const proxy = groups[node] || {};
      const history = Array.isArray(proxy.history) ? proxy.history : [];
      const delay = Number(history.at(-1)?.delay || Number.POSITIVE_INFINITY);
      return { node, alive: proxy.alive !== false, delay };
    })
    .filter((item) => !failedNodeNames.has(item.node) && item.alive && Number.isFinite(item.delay) && item.delay > 0)
    .sort((left, right) => left.delay - right.delay);

  for (const fallback of healthFallbacks) {
    if (completed.length >= desiredNodeCount || completed.some((item) => item.node === fallback.node)) {
      continue;
    }

    completed.push({
      node: fallback.node,
      result: { ok: false, healthFallback: true, ms: fallback.delay },
    });
  }

  // Mihomo 刚启动时健康检查历史可能尚未产生，仍需用本轮未失败节点补齐独立出口。
  for (const node of regionNodes) {
    if (
      completed.length >= desiredNodeCount ||
      failedNodeNames.has(node) ||
      completed.some((item) => item.node === node)
    ) {
      continue;
    }

    completed.push({
      node,
      result: { ok: false, untestedFallback: true, ms: Number.POSITIVE_INFINITY },
    });
  }

  for (const previousNode of previousNodes) {
    if (
      completed.length >= desiredNodeCount ||
      !previousNode ||
      failedNodeNames.has(previousNode) ||
      !allNodes.includes(previousNode) ||
      completed.some((item) => item.node === previousNode)
    ) {
      continue;
    }

    completed.push({ node: previousNode, result: null });
  }

  return completed;
}

async function apiRequest(apiBase, path, { method = "GET", body } = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    throw new Error(`${method} ${path} => HTTP ${response.status}`);
  }

  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function waitForMihomo(apiBase) {
  const deadline = Date.now() + Number(process.env.MIHOMO_API_WAIT_MS || 15000);
  let lastError = null;

  while (Date.now() < deadline) {
    try {
      await apiRequest(apiBase, "/version");
      return;
    } catch (error) {
      lastError = error;
      await sleep(300);
    }
  }

  throw lastError || new Error("Mihomo API 启动超时");
}

async function selectGroup(apiBase, group, name) {
  await apiRequest(apiBase, `/proxies/${encodeURIComponent(group)}`, {
    method: "PUT",
    body: { name },
  });
}

function curlCffiSearch({ proxyUrl, keyword, timeoutMs }) {
  const script = path.join(__dirname, "probe-curl-cffi-search.py");
  const python = process.env.UPSTREAM_PYTHON_PATH || "python3";

  return new Promise((resolve, reject) => {
    execFile(
      python,
      [
        script,
        "--proxy",
        proxyUrl,
        "--keyword",
        keyword,
        "--origin",
        process.env.SEARCH_ORIGIN || "https://tskscn.com",
        "--timeout-ms",
        String(timeoutMs),
      ],
      {
        timeout: timeoutMs * 2 + 5000,
        maxBuffer: 1024 * 1024,
        env: process.env,
      },
      (error, stdout, stderr) => {
        let payload;
        try {
          payload = JSON.parse(String(stdout || "").trim().split("\n").filter(Boolean).at(-1) || "{}");
        } catch {
          reject(new Error(`curl_cffi 节点探针返回无效 JSON：${String(stderr || stdout).trim()}`));
          return;
        }

        if (error || !payload.ok) {
          reject(new Error(payload.message || stderr.trim() || error?.message || "搜索无结果"));
          return;
        }
        resolve(payload);
      },
    );
  });
}

async function testNode({ apiBase, matchGroup, manualGroup, nodeName, proxyUrl, keyword, restoreGroup, timeoutMs }) {
  await selectGroup(apiBase, matchGroup, manualGroup);
  await selectGroup(apiBase, manualGroup, nodeName);
  await sleep(Number(process.env.MIHOMO_SELECT_SETTLE_MS || 250));

  try {
    const result = await curlCffiSearch({
      keyword,
      proxyUrl,
      timeoutMs,
    });

    return {
      ok: Boolean(result.ok),
      count: result.count || 0,
      first: result.first || "",
      ms: result.ms || 0,
    };
  } finally {
    // 探针期间临时切到手动组；无论成功失败都立即恢复业务主出口。
    await selectGroup(apiBase, matchGroup, restoreGroup);
  }
}

async function probeCandidates({
  candidates,
  desiredNodeCount,
  maxConsecutiveFailures,
  maxDurationMs = Number.POSITIVE_INFINITY,
  minimumProbeBudgetMs = 0,
  now = Date.now,
  probe,
  log = console.log,
}) {
  const failures = [];
  const workingNodes = [];
  const deadline = Number.isFinite(maxDurationMs) ? now() + Math.max(0, maxDurationMs) : Number.POSITIVE_INFINITY;
  let consecutiveFailures = 0;
  let budgetExhausted = false;

  for (let index = 0; index < candidates.length; index += 1) {
    const nodeName = candidates[index];
    const remainingMs = deadline - now();
    if (remainingMs < minimumProbeBudgetMs) {
      budgetExhausted = true;
      log(`mihomo selector: 本轮选点时间预算已耗尽，停止前安全退出`);
      break;
    }

    try {
      const result = await probe(nodeName, { remainingMs });
      log(
        JSON.stringify({
          index: index + 1,
          node: nodeName,
          ok: Boolean(result.ok),
          count: result.count || 0,
          first: result.first || "",
          ms: result.ms || 0,
        }),
      );

      if (result.ok) {
        workingNodes.push({ node: nodeName, result });
        consecutiveFailures = 0;

        if (workingNodes.length >= desiredNodeCount) {
          break;
        }

        continue;
      }

      consecutiveFailures += 1;
      failures.push({ node: nodeName, message: "搜索无结果", result });
    } catch (error) {
      consecutiveFailures += 1;
      const message = String(error && error.message ? error.message : error).slice(0, 200);
      failures.push({ node: nodeName, message });
      log(JSON.stringify({ index: index + 1, node: nodeName, ok: false, message }));
    }

    // 连续失败只用于告警，不能停止严格扫描，否则会漏掉候选列表后部的可用节点。
    if (consecutiveFailures === maxConsecutiveFailures) {
      log(`mihomo selector: 已连续 ${consecutiveFailures} 个节点不可用，继续检查剩余候选节点`);
    }
  }

  return { budgetExhausted, failures, workingNodes };
}

async function main() {
  const stateFile = process.env.MIHOMO_SELECTION_FILE || DEFAULT_STATE_FILE;
  const apiBase = (process.env.MIHOMO_API || DEFAULT_API).replace(/\/$/, "");
  const proxyUrl = process.env.MIHOMO_PROXY_URL || DEFAULT_PROXY;
  const keyword = process.env.MIHOMO_NODE_TEST_KEYWORD || DEFAULT_KEYWORD;
  const timeoutMs = Number(process.env.MIHOMO_NODE_TEST_TIMEOUT_MS || 12000);
  const selectionBudgetMs = Math.max(7000, Number(process.env.MIHOMO_SELECTION_BUDGET_MS || 8 * 60 * 1000));
  const state = readJson(stateFile, {});
  let matchGroup = process.env.MIHOMO_MATCH_GROUP || state.matchGroup || DEFAULT_MATCH_GROUP;
  let manualGroup = process.env.MIHOMO_MANUAL_GROUP || state.manualGroup || DEFAULT_MANUAL_GROUP;
  let primaryGroup = process.env.MIHOMO_PRIMARY_GROUP || state.primaryGroup || DEFAULT_PRIMARY_GROUP;
  let secondaryGroup = process.env.MIHOMO_SECONDARY_GROUP || state.secondaryGroup || DEFAULT_SECONDARY_GROUP;
  const previousPrimaryNode = state.primaryNode || state.node || "";
  const previousSecondaryNode = state.secondaryNode || "";
  const configuredHedgeGroups = [primaryGroup, secondaryGroup, ...DEFAULT_HEDGE_GROUPS.slice(2)];
  const previousNodes = unique([...(Array.isArray(state.hedgeNodes) ? state.hedgeNodes : []), previousPrimaryNode, previousSecondaryNode]);
  const previousVerifiedNodes = unique(
    (Array.isArray(state.lastTests) ? state.lastTests : [])
      .filter((item) => item?.node && item?.result?.ok)
      .map((item) => item.node),
  );
  const requireVerified =
    process.argv.includes("--require-verified") || /^(1|true)$/i.test(process.env.MIHOMO_REQUIRE_VERIFIED || "");
  const restoreStateOnly = process.argv.includes("--restore-state");
  const providerChanged = /^(1|true)$/i.test(process.env.MIHOMO_PROVIDER_CHANGED || "");
  const allowedRegionPattern = process.env.MIHOMO_ALLOWED_REGION_PATTERN || DEFAULT_ALLOWED_REGION_PATTERN;
  const allowedRegionRe = createRegionMatcher(allowedRegionPattern);
  const maxConsecutiveFailures = Math.max(1, Number(process.env.MIHOMO_MAX_CONSECUTIVE_FAILURES || 5));

  await waitForMihomo(apiBase);

  const proxiesPayload = await apiRequest(apiBase, "/proxies");
  const groups = proxiesPayload.proxies || {};

  // 配置迁移后忽略状态文件里的旧分组名。
  if (!groups[manualGroup]) {
    manualGroup = DEFAULT_MANUAL_GROUP;
  }

  if (!groups[matchGroup]) {
    matchGroup = DEFAULT_MATCH_GROUP;
  }

  if (!groups[primaryGroup]) {
    primaryGroup = DEFAULT_PRIMARY_GROUP;
  }

  if (!groups[secondaryGroup]) {
    secondaryGroup = DEFAULT_SECONDARY_GROUP;
  }

  const hedgeGroups = unique(configuredHedgeGroups.map((group, index) => (groups[group] ? group : DEFAULT_HEDGE_GROUPS[index]))).filter(
    (group) => groups[group],
  );
  const manual = groups[manualGroup] || {};
  const allNodes = (manual.all || []).filter((name) => name && name !== "DIRECT");
  const regionNodes = allNodes.filter((name) => allowedRegionRe.test(name));
  if (hedgeGroups.length === 0) {
    throw new Error("Mihomo 中没有可用的竞速出口分组");
  }
  const desiredNodeCount = Math.max(
    1,
    Math.min(Number(process.env.MIHOMO_HEDGE_NODE_COUNT || 5), hedgeGroups.length, regionNodes.length || hedgeGroups.length),
  );

  if (restoreStateOnly) {
    const savedNodes = Array.isArray(state.hedgeNodes) ? state.hedgeNodes.map((node) => String(node || "").trim()) : [];
    if (savedNodes.length === 0) {
      throw new Error("状态文件中没有可恢复的竞速出口");
    }

    for (let index = 0; index < hedgeGroups.length; index += 1) {
      const group = hedgeGroups[index];
      const node = savedNodes[index] || savedNodes[index % savedNodes.length];
      if (!node || !Array.isArray(groups[group]?.all) || !groups[group].all.includes(node)) {
        throw new Error(`无法恢复分组 ${group}：节点 ${node || "为空"} 不在当前 provider`);
      }
      await selectGroup(apiBase, group, node);
    }

    await selectGroup(apiBase, matchGroup, hedgeGroups[0]);
    writeJsonAtomic(stateFile, {
      ...state,
      hedgeGroups,
      runtimeRevision: Math.max(0, Number(state.runtimeRevision) || 0) + 1,
      lastRestoredAt: new Date().toISOString(),
      lastSelectionStatus: "restored-from-state",
    });
    console.log(`mihomo selector: 已从状态文件恢复 ${hedgeGroups.length} 个竞速出口`);
    return;
  }

  if (allNodes.length === 0) {
    if (requireVerified) {
      throw new Error("没有可测试节点，无法完成严格目标站验证");
    }
    console.log("mihomo selector: 没有可测试节点，保留旧选择");
    return;
  }

  if (regionNodes.length === 0) {
    if (requireVerified) {
      throw new Error("没有符合地区条件的节点，无法完成严格目标站验证");
    }
    console.log(`mihomo selector: 文件里没有台湾/香港/新加坡节点，保留旧竞速出口：${previousNodes.join(" / ") || "无"}`);
    if (previousNodes.length > 0) {
      for (let index = 0; index < hedgeGroups.length; index += 1) {
        await selectGroup(apiBase, hedgeGroups[index], previousNodes[index % previousNodes.length]);
      }
      await selectGroup(apiBase, matchGroup, hedgeGroups[0]);
    }
    return;
  }

  const maxNodes = Math.max(1, Number(process.env.MIHOMO_NODE_TEST_LIMIT || regionNodes.length));
  const orderedNodes = /^(1|true)$/i.test(process.env.MIHOMO_SKIP_PREVIOUS || "")
    ? [...regionNodes.filter((name) => !previousNodes.includes(name)), ...previousNodes]
    : [...previousNodes, ...regionNodes];
  const candidates = unique(orderedNodes).slice(0, maxNodes);
  console.log(
    `mihomo selector: 测试 ${desiredNodeCount} 个竞速出口 ${candidates.length}/${allNodes.length}，连续失败告警阈值=${maxConsecutiveFailures}，严格验证=${requireVerified ? "是" : "否"}，上次=${previousNodes.join(" / ") || "无"}`,
  );

  const probeResult = await probeCandidates({
    candidates,
    desiredNodeCount,
    maxConsecutiveFailures,
    maxDurationMs: selectionBudgetMs,
    minimumProbeBudgetMs: 7000,
    probe(nodeName, { remainingMs }) {
      const boundedTimeoutMs = Math.max(1000, Math.min(timeoutMs, Math.floor((remainingMs - 5000) / 2)));
      return testNode({
        apiBase,
        keyword,
        manualGroup,
        matchGroup,
        nodeName,
        proxyUrl,
        restoreGroup: hedgeGroups[0],
        timeoutMs: boundedTimeoutMs,
      });
    },
  });
  const failures = probeResult.failures;
  let workingNodes = probeResult.workingNodes;

  const failedNodeNames = new Set(failures.map((item) => item.node));
  workingNodes = completeWorkingNodes({
    allNodes,
    desiredNodeCount,
    failedNodeNames,
    groups,
    previousNodes,
    previousVerifiedNodes,
    regionNodes,
    requireVerified,
    workingNodes,
  });

  if (workingNodes.length > 0) {
    workingNodes.sort((left, right) => {
      const verificationOrder = Number(Boolean(right.result?.ok)) - Number(Boolean(left.result?.ok));
      return verificationOrder || (left.result?.ms ?? Number.POSITIVE_INFINITY) - (right.result?.ms ?? Number.POSITIVE_INFINITY);
    });
    const primary = workingNodes[0];
    const secondary = workingNodes[1] || workingNodes[0];
    const verifiedCount = workingNodes.filter((item) => item.result?.ok).length;
    const selectedNodes = hedgeGroups.map((_, index) => workingNodes[index]?.node || workingNodes[index % workingNodes.length].node);
    const runtimeChanged = providerChanged || !sameStringArray(state.hedgeNodes, selectedNodes);
    const selectionStatus = requireVerified
      ? verifiedCount >= desiredNodeCount
        ? "selected-verified-hedge-set"
        : "selected-degraded-verified-set"
      : verifiedCount >= desiredNodeCount
        ? "selected-working-hedge-set"
        : workingNodes.length >= desiredNodeCount
          ? "selected-health-fallback-set"
          : "single-working-node-fallback";

    for (let index = 0; index < hedgeGroups.length; index += 1) {
      await selectGroup(apiBase, hedgeGroups[index], selectedNodes[index]);
    }

    await selectGroup(apiBase, matchGroup, hedgeGroups[0]);
    writeJsonAtomic(stateFile, {
      ...state,
      matchGroup,
      manualGroup,
      primaryGroup,
      secondaryGroup,
      node: primary.node,
      primaryNode: primary.node,
      secondaryNode: secondary.node,
      hedgeGroups,
      hedgeNodes: selectedNodes,
      allowedRegionPattern,
      maxConsecutiveFailures,
      selectionGeneration: Math.max(0, Number(state.selectionGeneration) || 0) + 1,
      runtimeRevision: Math.max(0, Number(state.runtimeRevision) || 0) + Number(runtimeChanged),
      desiredNodeCount,
      testedCandidateCount: failures.length + verifiedCount,
      verifiedNodeCount: verifiedCount,
      selectionBudgetExhausted: probeResult.budgetExhausted,
      lastSelectedAt: new Date().toISOString(),
      lastSelectionCheckedAt: new Date().toISOString(),
      lastSelectionStatus: selectionStatus,
      lastTests: workingNodes.map((item) => ({ node: item.node, result: item.result })),
      lastFailures: failures.slice(-10),
    });
    console.log(`mihomo selector: 已设置 ${selectedNodes.length} 个竞速出口：${selectedNodes.join(" / ")}`);
    return;
  }

  writeJsonAtomic(stateFile, {
    ...state,
    matchGroup,
    manualGroup,
    node: previousPrimaryNode,
    primaryNode: previousPrimaryNode,
    secondaryNode: previousSecondaryNode,
    allowedRegionPattern,
    maxConsecutiveFailures,
    desiredNodeCount,
    testedCandidateCount: failures.length,
    verifiedNodeCount: 0,
    selectionBudgetExhausted: probeResult.budgetExhausted,
    lastSelectionCheckedAt: new Date().toISOString(),
    lastSelectionStatus: requireVerified ? "strict-verification-failed" : "no-region-working-node-and-no-previous-node",
    lastFailures: failures.slice(-10),
  });
  if (requireVerified) {
    throw new Error("没有节点通过目标站严格验证，保留原有节点选择");
  }
  console.log("mihomo selector: 本轮台湾/香港/新加坡节点不可用，也没有可保留的旧节点");
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`mihomo selector: ${error.stack || error.message || error}`);
    process.exitCode = 1;
  });
}

module.exports = {
  completeWorkingNodes,
  main,
  probeCandidates,
  sameStringArray,
  unique,
};
