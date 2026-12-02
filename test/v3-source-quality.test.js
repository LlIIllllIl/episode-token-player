"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { importTs } = require("./helpers/import-ts");

const INPUT = {
  detailUrl: "/alpha/vod/101.html",
  sourceId: "sharedm3u8",
  sessionId: "playback-session-0001",
};

async function session(options = {}) {
  const { createSourceQualitySession } = await importTs("src/client/media/sourceQuality.ts");
  const requests = [];
  const tracker = createSourceQualitySession({
    ...INPUT,
    apiRequest(path, request) { requests.push({ path, ...request }); return Promise.resolve({ ok: true }); },
    ...options,
  });
  return { tracker, requests };
}

function observeSeconds(tracker, { start = 0, from = 0, seconds = 30, rate = 1, step = 1 } = {}) {
  for (let elapsed = 0; elapsed <= seconds; elapsed += step) {
    tracker.observe({ currentTime: from + elapsed * rate, playbackRate: rate }, start + elapsed * 1000);
  }
}

test("client quality only reports after thirty real seconds and sends one authenticated-client PUT", async () => {
  const { tracker, requests } = await session();
  tracker.observe({ currentTime: 200 }, 0);
  assert.equal(requests.length, 0, "A resume position must not count as watched time");
  observeSeconds(tracker, { from: 200, seconds: 29 });
  assert.equal(requests.length, 0);
  assert.equal(tracker.observe({ currentTime: 230 }, 30000), 30);
  assert.deepEqual(requests, [{ path: "/api/source-metrics", method: "PUT", body: { ...INPUT, outcome: "success" } }]);
  observeSeconds(tracker, { from: 230, start: 30000, seconds: 60 });
  assert.equal(requests.length, 1);
});

test("client quality ignores seeking to thirty seconds, reverse seeks and explicit seeking events", async () => {
  const { tracker, requests } = await session();
  tracker.observe({ currentTime: 0 }, 0);
  assert.equal(tracker.observe({ currentTime: 30 }, 1000), 0);
  assert.equal(tracker.observe({ currentTime: 300 }, 2000), 0);
  assert.equal(tracker.observe({ currentTime: 200 }, 3000), 0);
  assert.equal(tracker.observe({ currentTime: 201, seeking: true }, 4000), 0);
  assert.equal(tracker.observe({ currentTime: 500 }, 5000), 0);
  assert.equal(requests.length, 0);
  observeSeconds(tracker, { from: 500, start: 5000 });
  assert.equal(requests.length, 1);
});

test("client quality needs thirty wallclock seconds at fast and slow playback rates", async () => {
  for (const rate of [0.5, 2, 4]) {
    const { tracker, requests } = await session();
    observeSeconds(tracker, { rate, seconds: 29 });
    assert.equal(requests.length, 0, `Rate ${rate} must not report early`);
    assert.equal(tracker.observe({ currentTime: 30 * rate, playbackRate: rate }, 30000), 30);
    assert.equal(requests.length, 1);
  }
});

test("client quality counts cumulative playback but not pauses, stalls, background gaps or reset intervals", async () => {
  const { tracker, requests } = await session();
  observeSeconds(tracker, { seconds: 10 });
  assert.equal(tracker.observe({ currentTime: 10, paused: true }, 11000), 10);
  assert.equal(tracker.observe({ currentTime: 10, paused: true }, 110000), 10);
  observeSeconds(tracker, { from: 10, start: 111000, seconds: 10 });
  assert.equal(tracker.observe({ currentTime: 20, waiting: true }, 122000), 20);
  assert.equal(tracker.observe({ currentTime: 20 }, 123000), 20);
  assert.equal(tracker.observe({ currentTime: 20 }, 124000), 20);
  assert.equal(tracker.observe({ currentTime: 35 }, 140000), 20);
  tracker.resetObservation();
  assert.equal(tracker.observe({ currentTime: 40 }, 141000), 20);
  observeSeconds(tracker, { from: 40, start: 141000, seconds: 9 });
  assert.equal(requests.length, 0);
  assert.equal(tracker.observe({ currentTime: 50 }, 151000), 30);
  assert.equal(requests.length, 1);
});

test("client quality ignores malformed observations, backwards clocks and rate changes", async () => {
  const { tracker, requests } = await session();
  const invalid = [
    null, {}, { currentTime: "30" }, { currentTime: Infinity }, { currentTime: -1 },
    { currentTime: 30, playbackRate: 0 }, { currentTime: 30, playbackRate: Infinity },
    { currentTime: 30, playing: false }, { currentTime: 30, ended: true },
  ];
  for (const progress of invalid) assert.equal(tracker.observe(progress, 1000), 0);
  assert.equal(tracker.observe({ currentTime: 30 }, NaN), 0);
  tracker.observe({ currentTime: 0 }, 1000);
  assert.equal(tracker.observe({ currentTime: 1 }, 0), 0);
  assert.equal(tracker.observe({ currentTime: 1 }, 0), 0);
  assert.equal(tracker.observe({ currentTime: 3, playbackRate: 2 }, 1000), 0);
  assert.equal(tracker.observe({ currentTime: 5, playbackRate: 2 }, 2000), 1);
  assert.equal(requests.length, 0);
});

test("client quality reports failure once, suppresses later success, and isolates disposed sessions", async () => {
  const { tracker, requests } = await session();
  observeSeconds(tracker, { seconds: 29 });
  assert.equal(tracker.failure(), true);
  assert.equal(tracker.failure(), false);
  observeSeconds(tracker, { from: 29, start: 29000, seconds: 60 });
  assert.deepEqual(requests.map((request) => request.body.outcome), ["failure"]);
  const next = await session({ sessionId: "playback-session-0002" });
  next.tracker.dispose();
  observeSeconds(next.tracker);
  assert.equal(next.tracker.failure(), false);
  assert.equal(next.requests.length, 0);
});

test("client quality can report one later failure after a successful playback", async () => {
  const { tracker, requests } = await session();
  observeSeconds(tracker);
  tracker.failure();
  tracker.failure();
  assert.deepEqual(requests.map((request) => request.body.outcome), ["success", "failure"]);
});

test("client quality absorbs sync and async API failures without retrying every progress event", async () => {
  for (const mode of ["throw", "reject"]) {
    let calls = 0;
    const { tracker } = await session({
      apiRequest() {
        calls += 1;
        if (mode === "throw") throw new Error("Client unavailable");
        return Promise.reject(new Error("Metrics endpoint unavailable"));
      },
    });
    observeSeconds(tracker, { seconds: 60 });
    tracker.failure();
    tracker.failure();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls, 2);
  }
});

test("client quality disables incomplete/manual playback identities and accepts injected clocks", async () => {
  for (const options of [{ detailUrl: "" }, { sourceId: "" }, { sessionId: "bad" }, { apiRequest: null }]) {
    const { tracker, requests } = await session(options);
    observeSeconds(tracker);
    assert.equal(tracker.failure(), false);
    assert.equal(requests.length, 0);
  }
  let at = 0;
  const { tracker, requests } = await session({ now: () => at });
  for (let second = 0; second <= 30; second += 1) {
    at = second * 1000;
    tracker.observe({ currentTime: second });
  }
  assert.equal(requests.length, 1);
});

test("client quality generates distinct session tokens without network dependencies", async () => {
  const { createSourceQualitySession } = await importTs("src/client/media/sourceQuality.ts");
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  let counter = 0;
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { getRandomValues(bytes) { bytes.fill(++counter); return bytes; } },
  });
  try {
    const options = { ...INPUT, sessionId: undefined, apiRequest() {} };
    const first = createSourceQualitySession(options);
    const second = createSourceQualitySession(options);
    assert.match(first.sessionId, /^[a-f0-9]{32}$/);
    assert.notEqual(first.sessionId, second.sessionId);
  } finally {
    if (originalCrypto) Object.defineProperty(globalThis, "crypto", originalCrypto);
    else delete globalThis.crypto;
  }
});
