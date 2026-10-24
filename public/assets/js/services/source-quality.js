const SUCCESS_PLAYBACK_SECONDS = 30;
const MAX_OBSERVATION_GAP_MS = 5000;
const SOURCE_ID_PATTERN = /^[a-z0-9_-]{1,128}$/;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

function monotonicNow() {
  return globalThis.performance?.now?.() ?? Date.now();
}

function newSessionId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  // getRandomValues also works on non-secure LAN origins where randomUUID
  // can be absent. Never fall back to a short/constant deduplication token.
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return "";
}

function readObservation(progress, at) {
  if (
    !progress || typeof progress !== "object"
    || !Number.isFinite(progress.currentTime) || progress.currentTime < 0
    || !Number.isFinite(at)
    || progress.paused || progress.seeking || progress.waiting || progress.ended
    || progress.playing === false
  ) {
    return null;
  }
  const playbackRate = progress.playbackRate ?? 1;
  if (!Number.isFinite(playbackRate) || playbackRate <= 0) return null;
  return { currentTime: progress.currentTime, playbackRate, at };
}

// Create one tracker per actual episode/line playback attempt (not preloading).
// observe() expects milliseconds and should run on every time-update, before
// progress-persistence throttling. Pass pause/seek/wait states, or call
// resetObservation() on those events so hidden intervals cannot earn credit.
export function createSourceQualitySession({
  apiRequest,
  detailUrl,
  sourceId,
  sessionId = newSessionId(),
  now = monotonicNow,
} = {}) {
  const enabled = typeof apiRequest === "function"
    && typeof detailUrl === "string" && Boolean(detailUrl.trim()) && detailUrl.length <= 2048
    && typeof sourceId === "string" && SOURCE_ID_PATTERN.test(sourceId)
    && typeof sessionId === "string" && SESSION_ID_PATTERN.test(sessionId);
  let previous = null;
  let playedSeconds = 0;
  let successReported = false;
  let failureReported = false;
  let disposed = false;

  function report(outcome) {
    // The flags are set before any async work. Even an unavailable endpoint
    // must not turn subsequent time-updates/errors into repeated requests.
    try {
      void Promise.resolve(apiRequest("/api/source-metrics", {
        method: "PUT",
        body: { detailUrl: detailUrl.trim(), sourceId, outcome, sessionId },
      })).catch(() => {});
    } catch {
      // Injected clients may throw synchronously; telemetry is still optional.
    }
  }

  function observe(progress, at = now()) {
    if (!enabled || disposed || successReported || failureReported) return playedSeconds;
    const current = readObservation(progress, at);
    if (!current) {
      previous = null;
      return playedSeconds;
    }
    if (previous) {
      const elapsed = (current.at - previous.at) / 1000;
      const advanced = current.currentTime - previous.currentTime;
      // Rate changes, background suspension and discontinuities start a new
      // baseline. A seek to 30s never counts as 30s of playback. Clock time
      // caps playhead advance, so 2x playback still needs 30 real seconds.
      const expectedAdvance = elapsed * current.playbackRate;
      if (
        elapsed > 0 && elapsed * 1000 <= MAX_OBSERVATION_GAP_MS
        && current.playbackRate === previous.playbackRate
        && advanced > 0 && advanced <= expectedAdvance + 0.25
      ) {
        playedSeconds += Math.min(elapsed, advanced / current.playbackRate);
      }
    }
    previous = current;
    if (playedSeconds >= SUCCESS_PLAYBACK_SECONDS) {
      playedSeconds = SUCCESS_PLAYBACK_SECONDS;
      successReported = true;
      report("success");
    }
    return playedSeconds;
  }

  function failure() {
    if (!enabled || disposed || failureReported) return false;
    failureReported = true;
    previous = null;
    report("failure");
    return true;
  }

  function resetObservation() {
    previous = null;
  }

  function dispose() {
    disposed = true;
    previous = null;
  }

  return { observe, failure, resetObservation, dispose, sessionId };
}
