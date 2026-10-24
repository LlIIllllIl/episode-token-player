"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const test = require("node:test");
const {
  createSourceQualityTracker,
  normalizeSourceMetric,
  rankSourcesByHealth,
} = require("../src/server/services/source-quality-tracker");

const EXTERNAL_ORIGIN = "https://catalog.example";
const NOW = 1788825600000;
const INPUT = {
  detailUrl: "/alpha/vod/101.html",
  sourceId: "sharedm3u8",
  outcome: "failure",
  sessionId: "playback-session-0001",
};

function detail(detailUrl = INPUT.detailUrl) {
  return {
    detailUrl,
    dramaName: "Example",
    sources: [
      { sourceId: "sharedm3u8", sourceName: "Shared", count: 2 },
      { sourceId: "backup", sourceName: "Backup", count: 2 },
    ],
  };
}

function createFakePool({ failAt = "" } = {}) {
  const calls = [];
  const sessions = new Map();
  const metrics = new Map();
  let transactionQueue = Promise.resolve();
  let operationToFail = failAt;

  function recordCall(type, sql = "", params = []) {
    calls.push({ type, sql, params });
    if (operationToFail && (operationToFail === type || sql.includes(operationToFail))) {
      throw new Error("Simulated storage failure");
    }
  }

  const pool = {
    async query(sql) {
      recordCall("query", sql);
      return [[], []];
    },
    async execute(sql, params = []) {
      recordCall("pool-execute", sql, params);
      if (sql.includes("DELETE FROM source_quality_sessions")) {
        let deleted = 0;
        for (const [key, session] of sessions) {
          if (session.expiresAt <= params[0] && deleted < 1000) {
            sessions.delete(key);
            deleted += 1;
          }
        }
        return [{ affectedRows: deleted }, []];
      }
      if (sql.includes("FROM source_quality_metrics")) {
        const [catalogId, ...sourceIds] = params;
        return [[...metrics.values()]
          .filter((row) => row.catalogId === catalogId && sourceIds.includes(row.sourceId))
          .map((row) => ({ ...row })), []];
      }
      throw new Error(`Unexpected pool query: ${sql}`);
    },
    async getConnection() {
      recordCall("get-connection");
      let releaseTransaction;
      let oldSessions;
      let oldMetrics;
      return {
        async beginTransaction() {
          const previous = transactionQueue;
          transactionQueue = new Promise((resolve) => { releaseTransaction = resolve; });
          await previous;
          recordCall("begin");
          oldSessions = new Map([...sessions].map(([key, row]) => [key, { ...row }]));
          oldMetrics = new Map([...metrics].map(([key, row]) => [key, { ...row }]));
        },
        async execute(sql, params = []) {
          recordCall("connection-execute", sql, params);
          if (sql.includes("INSERT IGNORE INTO source_quality_sessions")) {
            const [sessionId, catalogId, sourceId, detailId, expiresAt] = params;
            const exists = sessions.has(sessionId);
            if (!exists) sessions.set(sessionId, {
              catalogId, sourceId, detailId, expiresAt, successReported: 0, failureReported: 0,
            });
            return [{ affectedRows: exists ? 0 : 1 }, []];
          }
          if (sql.includes("FROM source_quality_sessions")) {
            const session = sessions.get(params[0]);
            return [session ? [{ ...session }] : [], []];
          }
          if (sql.includes("INSERT INTO source_quality_metrics")) {
            const [catalogId, sourceId, success, failure, lastFailureAt, updatedAt] = params;
            const key = JSON.stringify([catalogId, sourceId]);
            const row = metrics.get(key) || { catalogId, sourceId, totalSuccess: 0, totalFailure: 0 };
            row.totalSuccess += success;
            row.totalFailure += failure;
            if (lastFailureAt !== null) row.lastFailureAt = Math.max(row.lastFailureAt || 0, lastFailureAt);
            row.updatedAt = Math.max(row.updatedAt || 0, updatedAt);
            metrics.set(key, row);
            return [{ affectedRows: 1 }, []];
          }
          if (sql.includes("UPDATE source_quality_sessions")) {
            const [success, failure, sessionId] = params;
            const row = sessions.get(sessionId);
            row.successReported = Math.max(row.successReported, success);
            row.failureReported = Math.max(row.failureReported, failure);
            return [{ affectedRows: 1 }, []];
          }
          throw new Error(`Unexpected connection query: ${sql}`);
        },
        async commit() {
          recordCall("commit");
        },
        async rollback() {
          recordCall("rollback");
          if (oldSessions) {
            sessions.clear();
            for (const [key, row] of oldSessions) sessions.set(key, row);
            metrics.clear();
            for (const [key, row] of oldMetrics) metrics.set(key, row);
          }
        },
        release() {
          recordCall("release");
          releaseTransaction?.();
        },
      };
    },
  };
  return {
    calls, sessions, metrics, pool,
    failOn(operation) { operationToFail = operation; },
    metric(catalogId = "vod:alpha", sourceId = INPUT.sourceId) {
      return metrics.get(JSON.stringify([catalogId, sourceId]));
    },
    seed(catalogId, sourceId, totalSuccess, totalFailure) {
      metrics.set(JSON.stringify([catalogId, sourceId]), { catalogId, sourceId, totalSuccess, totalFailure });
    },
  };
}

function tracker(fake, options = {}) {
  return createSourceQualityTracker({
    pool: fake?.pool,
    getDetail: async (detailUrl) => detail(detailUrl),
    now: () => NOW,
    logger: { warn() {} },
    ...options,
  });
}

test("quality scope separates catalog provider IDs from playback line IDs", () => {
  assert.deepEqual(normalizeSourceMetric({ ...INPUT, catalogId: "vod:beta" }), {
    ...INPUT, catalogId: "vod:alpha",
  });
  const other = normalizeSourceMetric({ ...INPUT, detailUrl: "/beta/vod/101.html" });
  assert.equal(other.catalogId, "vod:beta");
  assert.equal(other.sourceId, INPUT.sourceId);

});

test("quality feedback rejects malformed fields and noncanonical or external detail URLs", () => {
  const invalid = [
    null, [], "feedback", {},
    { ...INPUT, detailUrl: 1 },
    { ...INPUT, detailUrl: "" },
    { ...INPUT, detailUrl: "x".repeat(2049) },
    { ...INPUT, detailUrl: "https://evil.example/detail/1.html" },
    { ...INPUT, detailUrl: "https://name:secret@catalog.example/detail/1.html" },
    { ...INPUT, detailUrl: `${EXTERNAL_ORIGIN}/alpha/vod/101.html` },
    { ...INPUT, detailUrl: `${EXTERNAL_ORIGIN}/play/1-2-3.html` },
    { ...INPUT, detailUrl: "/alpha/vod/101.html?provider=beta" },
    { ...INPUT, detailUrl: "/alpha/vod/9007199254740992.html" },
    { ...INPUT, detailUrl: "//evil.example/detail/1.html" },
    { ...INPUT, detailUrl: "javascript:alert(1)" },
    { ...INPUT, sourceId: 1 },
    { ...INPUT, sourceId: "" },
    { ...INPUT, sourceId: "x".repeat(129) },
    { ...INPUT, sourceId: "line\n1" },
    { ...INPUT, sourceId: "line/1" },
    { ...INPUT, outcome: "error" },
    { ...INPUT, outcome: {} },
    { ...INPUT, sessionId: "short" },
    { ...INPUT, sessionId: "x".repeat(129) },
    { ...INPUT, sessionId: "playback-session/1" },
  ];
  for (const input of invalid) {
    assert.throws(() => normalizeSourceMetric(input), (error) => error.statusCode === 400);
  }
});

test("quality initialization creates scoped counters and expiring durable sessions", async () => {
  const fake = createFakePool();
  assert.equal(await tracker(fake).initialize(), true);
  const metricTable = fake.calls.find((call) => call.sql.includes("CREATE TABLE IF NOT EXISTS source_quality_metrics"));
  assert.match(metricTable.sql, /PRIMARY KEY \(catalog_id, source_id\)/);
  assert.match(metricTable.sql, /total_success BIGINT UNSIGNED/);
  assert.match(metricTable.sql, /total_failure BIGINT UNSIGNED/);
  assert.match(metricTable.sql, /last_failure_at BIGINT UNSIGNED NULL/);
  const sessionTable = fake.calls.find((call) => call.sql.includes("CREATE TABLE IF NOT EXISTS source_quality_sessions"));
  assert.match(sessionTable.sql, /PRIMARY KEY \(session_id\)/);
  assert.match(sessionTable.sql, /KEY source_quality_sessions_expiry_idx \(expires_at\)/);
  assert.ok(fake.calls.some((call) => /DELETE FROM source_quality_sessions.*LIMIT 1000/.test(call.sql)));
});

test("quality records success, failure and last failure time atomically once per outcome", async () => {
  const fake = createFakePool();
  let at = NOW;
  const quality = tracker(fake, { now: () => at });
  assert.deepEqual(await quality.record({ ...INPUT, outcome: "success" }), { accepted: true, duplicate: false });
  assert.equal(fake.metric().totalSuccess, 1);
  assert.equal(fake.metric().lastFailureAt, undefined);
  at += 1000;
  assert.deepEqual(await quality.record(INPUT), { accepted: true, duplicate: false });
  assert.equal(fake.metric().lastFailureAt, NOW + 1000);
  at += 1000;
  assert.deepEqual(await quality.record(INPUT), { accepted: false, duplicate: true });
  assert.equal(fake.metric().totalFailure, 1);
  assert.equal(fake.metric().lastFailureAt, NOW + 1000);
  const insert = fake.calls.find((call) => call.sql.includes("INSERT INTO source_quality_metrics"));
  assert.match(insert.sql, /total_success = total_success \+ \?, total_failure = total_failure \+ \?/);
  assert.match(insert.sql, /GREATEST\(COALESCE\(last_failure_at, 0\), \?\)/);
  assert.equal(fake.calls.filter((call) => call.type === "release").length, 3);
  const session = [...fake.sessions.values()][0];
  assert.equal(session.expiresAt, NOW + 24 * 60 * 60 * 1000);
});

test("quality deduplicates across tracker instances and concurrent requests", async () => {
  const fake = createFakePool();
  const first = tracker(fake);
  const second = tracker(fake);
  const results = await Promise.all([first.record(INPUT), first.record(INPUT), second.record(INPUT)]);
  assert.equal(results.filter((result) => result.accepted).length, 1);
  assert.equal(results.filter((result) => result.duplicate).length, 2);
  assert.equal(fake.metric().totalFailure, 1);
  assert.ok(fake.calls.some((call) => /WHERE session_id = \? FOR UPDATE/.test(call.sql)));
  const sessionId = [...fake.sessions.keys()][0];
  assert.equal(sessionId, createHash("sha256").update(INPUT.sessionId).digest("hex"));
});

test("quality rejects session reuse for another line, title or provider", async () => {
  const fake = createFakePool();
  const quality = tracker(fake);
  await quality.record(INPUT);
  for (const input of [
    { ...INPUT, sourceId: "backup" },
    { ...INPUT, detailUrl: "/alpha/vod/102.html" },
    { ...INPUT, detailUrl: "/beta/vod/101.html" },
  ]) {
    await assert.rejects(() => quality.record(input), (error) => error.statusCode === 400);
  }
  assert.equal(fake.metrics.size, 1);
  assert.equal(fake.metric().totalFailure, 1);
  assert.equal(fake.calls.filter((call) => call.type === "rollback").length, 3);
});

test("quality validates membership before writes and rejects mismatched returned detail", async () => {
  const fake = createFakePool();
  const quality = tracker(fake);
  await assert.rejects(() => quality.record({ ...INPUT, sourceId: "alpha" }), (error) => error.statusCode === 400);
  assert.equal(fake.calls.length, 0);
  const mismatch = tracker(fake, { getDetail: async () => detail("/beta/vod/101.html") });
  await assert.rejects(() => mismatch.record(INPUT), (error) => error.statusCode === 400);
  assert.equal(fake.calls.length, 0);
});

test("quality aggregates a line within its provider but never contaminates another provider", async () => {
  const fake = createFakePool();
  const quality = tracker(fake);
  for (let index = 0; index < 5; index += 1) {
    await quality.record({ ...INPUT, detailUrl: `/alpha/vod/${101 + index}.html`, sessionId: `playback-session-${1000 + index}` });
  }
  const original = detail();
  Object.freeze(original.sources);
  Object.freeze(original);
  assert.deepEqual((await quality.prioritizeDetail(original)).sources.map((source) => source.sourceId), ["backup", "sharedm3u8"]);
  assert.deepEqual(original.sources.map((source) => source.sourceId), ["sharedm3u8", "backup"]);
  assert.deepEqual((await quality.prioritizeDetail(detail("/alpha/vod/900.html"))).sources.map((source) => source.sourceId), ["backup", "sharedm3u8"]);
  assert.deepEqual((await quality.prioritizeDetail(detail("/beta/vod/101.html"))).sources.map((source) => source.sourceId), ["sharedm3u8", "backup"]);
});

test("quality needs at least five samples and stably orders equal scores", () => {
  const sources = ["bad", "unseen", "good", "tie", "few"].map((sourceId) => ({ sourceId }));
  const rows = [
    { sourceId: "bad", totalSuccess: 1, totalFailure: 4 },
    { sourceId: "good", totalSuccess: 4, totalFailure: 1 },
    { sourceId: "tie", totalSuccess: "8", totalFailure: "2" },
    { sourceId: "few", totalSuccess: 0, totalFailure: 4 },
  ];
  assert.deepEqual(rankSourcesByHealth(sources, rows).map((source) => source.sourceId), ["unseen", "few", "good", "tie", "bad"]);
  assert.deepEqual(rankSourcesByHealth(sources, []).map((source) => source.sourceId), sources.map((source) => source.sourceId));
});

test("quality keeps explicit import choices, only changes the default, and preserves delegation", async () => {
  const fake = createFakePool();
  fake.seed("vod:alpha", "sharedm3u8", 0, 5);
  const quality = tracker(fake);
  const imports = [];
  const raw = {
    async getDetail(detailUrl) { return detail(detailUrl); },
    async importSource(detailUrl, requestedSourceId, dramaName) {
      imports.push([detailUrl, requestedSourceId, dramaName]);
      const current = detail(detailUrl);
      const selected = current.sources.find((source) => source.sourceId === requestedSourceId) || current.sources[0];
      return { ...current, ...selected, dramaName, episodes: [{ title: selected.sourceName }] };
    },
    search: () => "search-result",
    resolveEpisode: () => "resolved",
    listSources: () => "admin-sources",
  };
  const wrapped = quality.wrapCatalogService(raw);
  assert.equal((await wrapped.getDetail(INPUT.detailUrl)).sources[0].sourceId, "backup");
  const imported = await wrapped.importSource(INPUT.detailUrl, "", "Requested drama");
  assert.equal(imported.sourceId, "backup");
  assert.equal(imported.episodes[0].title, "Backup");
  assert.equal(imported.sources[0].sourceId, "backup");
  assert.equal(imported.dramaName, "Requested drama");
  assert.deepEqual(imports, [[INPUT.detailUrl, "", "Requested drama"], [INPUT.detailUrl, "backup", "Requested drama"]]);
  const readsBeforeExplicit = fake.calls.length;
  assert.equal((await wrapped.importSource(INPUT.detailUrl, "sharedm3u8", "Explicit")).sourceId, "sharedm3u8");
  assert.equal(fake.calls.length, readsBeforeExplicit);
  assert.equal(await quality.prioritizeDetail(detail(), "sharedm3u8").then((value) => value.sources[0].sourceId), "sharedm3u8");
  assert.equal(wrapped.search, raw.search);
  assert.equal(wrapped.resolveEpisode, raw.resolveEpisode);
  assert.equal(wrapped.listSources, raw.listSources);
});

test("quality stores fail open, roll back failed writes, release connections and allow retry", async () => {
  const fake = createFakePool({ failAt: "INSERT INTO source_quality_metrics" });
  const quality = tracker(fake);
  assert.deepEqual(await quality.record(INPUT), { accepted: false, duplicate: false, reason: "unavailable" });
  assert.equal(fake.metrics.size, 0);
  assert.equal(fake.sessions.size, 0);
  assert.ok(fake.calls.some((call) => call.type === "rollback"));
  assert.ok(fake.calls.some((call) => call.type === "release"));
  fake.failOn("");
  assert.equal((await quality.record(INPUT)).accepted, true);
  fake.failOn("pool-execute");
  const original = detail();
  assert.equal(await quality.prioritizeDetail(original), original);
  fake.failOn("query");
  assert.equal(await quality.initialize(), false);
});

test("quality absence is optional, while input validation still runs", async () => {
  const quality = tracker(null);
  assert.equal(await quality.initialize(), false);
  const original = detail();
  assert.equal(await quality.prioritizeDetail(original), original);
  assert.deepEqual(await quality.record(INPUT), { accepted: false, duplicate: false, reason: "unavailable" });
  await assert.rejects(() => quality.record({ ...INPUT, outcome: "invalid" }), (error) => error.statusCode === 400);
});

test("quality bounds timed-out operations instead of building an unbounded database queue", async () => {
  const pending = [];
  let reads = 0;
  const quality = tracker(null, {
    pool: {
      execute() {
        reads += 1;
        return new Promise((resolve) => pending.push(resolve));
      },
    },
    readTimeoutMs: 10,
  });
  const original = detail();
  assert.equal(await quality.prioritizeDetail(original), original);
  assert.equal(await quality.prioritizeDetail(original), original);
  for (let index = 0; index < 20; index += 1) {
    assert.equal(await quality.prioritizeDetail(original), original);
  }
  assert.equal(reads, 2);
  pending.splice(0).forEach((resolve) => resolve([[], []]));
  await new Promise((resolve) => setImmediate(resolve));
  const next = quality.prioritizeDetail(original);
  await Promise.resolve();
  assert.equal(reads, 3);
  pending[0]([[], []]);
  assert.deepEqual(await next, original);
});

test("quality isolates identical playback line IDs across providers", async () => {
  const fake = createFakePool();
  const quality = tracker(fake, {
    getDetail: async (detailUrl) => ({ ...detail(detailUrl), sources: [{ sourceId: "1" }, { sourceId: "2" }] }),
  });
  for (let index = 0; index < 5; index += 1) {
    await quality.record({
      ...INPUT,
      detailUrl: `/alpha/vod/${101 + index}.html`,
      sourceId: "1",
      sessionId: `provider-session-${1000 + index}`,
    });
  }
  const alphaDetail = { detailUrl: "/alpha/vod/999.html", sources: [{ sourceId: "1" }, { sourceId: "2" }] };
  assert.deepEqual((await quality.prioritizeDetail(alphaDetail)).sources.map((source) => source.sourceId), ["2", "1"]);
  const providerDetail = { ...alphaDetail, detailUrl: "/beta/vod/999.html" };
  assert.deepEqual((await quality.prioritizeDetail(providerDetail)).sources.map((source) => source.sourceId), ["1", "2"]);
  assert.equal(fake.metric("vod:alpha", "1").totalFailure, 5);
  assert.equal(fake.metric("vod:beta", "1"), undefined);
});

test("quality default import falls back to its usable original if health reselection fails", async () => {
  const fake = createFakePool();
  fake.seed("vod:alpha", "sharedm3u8", 0, 5);
  const original = { ...detail(), sourceId: "sharedm3u8", episodes: [{ title: "Original" }] };
  const wrapped = tracker(fake).wrapCatalogService({
    async importSource(detailUrl, sourceId) {
      if (sourceId) throw new Error("Catalog changed while choosing source");
      return original;
    },
  });
  assert.equal(await wrapped.importSource(INPUT.detailUrl), original);
  await assert.rejects(() => wrapped.importSource(INPUT.detailUrl, "backup"), /Catalog changed/);
});

test("quality does not load details or write on invalid input and bounds slow validation", async () => {
  const fake = createFakePool();
  const pending = [];
  let detailCalls = 0;
  const quality = tracker(fake, {
    getDetail() {
      detailCalls += 1;
      return new Promise((resolve) => pending.push(resolve));
    },
    writeTimeoutMs: 10,
    maxPendingOperations: 1,
  });
  await assert.rejects(() => quality.record({ ...INPUT, sessionId: "invalid" }), (error) => error.statusCode === 400);
  assert.equal(detailCalls, 0);
  assert.equal((await quality.record(INPUT)).reason, "unavailable");
  assert.equal((await quality.record(INPUT)).reason, "unavailable");
  assert.equal(detailCalls, 1);
  assert.equal(fake.calls.length, 0);
  pending[0](detail());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fake.metric().totalFailure, 1, "A timed-out request can still safely finish once");
});

test("quality retains the latest failure timestamp when write arrival order differs", async () => {
  const fake = createFakePool();
  let at = NOW;
  const quality = tracker(fake, { now: () => at });
  await quality.record(INPUT);
  at -= 1000;
  await quality.record({ ...INPUT, sessionId: "playback-session-0002" });
  assert.equal(fake.metric().totalFailure, 2);
  assert.equal(fake.metric().lastFailureAt, NOW);
});

test("quality expires durable sessions without losing lifetime aggregate counts", async () => {
  const fake = createFakePool();
  let at = NOW;
  const quality = tracker(fake, { now: () => at });
  await quality.record(INPUT);
  at += 24 * 60 * 60 * 1000;
  await quality.record({ ...INPUT, sessionId: "playback-session-0002" });
  assert.equal(fake.sessions.size, 1);
  assert.equal(fake.metric().totalFailure, 2);
});
