/**
 * 单集/单线路真实播放质量会话：
 * - 只有真实播放满 30 秒才上报 success，拖动/后台/暂停都不计入。
 * - 每个会话至多上报一次 success + 一次 failure，终端异常不重复刷接口。
 * - sessionId 仅用于服务端幂等去重，不携带任何用户身份。
 */

const SUCCESS_PLAYBACK_SECONDS = 30;
const MAX_OBSERVATION_GAP_MS = 5000;
const SOURCE_ID_PATTERN = /^[a-z0-9_-]{1,128}$/;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export interface SourceQualityProgress {
  currentTime?: number;
  playbackRate?: number;
  paused?: boolean;
  seeking?: boolean;
  waiting?: boolean;
  ended?: boolean;
  playing?: boolean;
}

export interface SourceQualityReportBody {
  detailUrl: string;
  sourceId: string;
  outcome: "success" | "failure";
  sessionId: string;
}

export type SourceQualityApiRequest = (
  path: string,
  options: { method: "PUT"; body: SourceQualityReportBody },
) => unknown;

export interface SourceQualitySessionOptions {
  apiRequest?: SourceQualityApiRequest | null;
  detailUrl?: string;
  sourceId?: string;
  sessionId?: string;
  now?: () => number;
}

export interface SourceQualitySession {
  observe: (progress: SourceQualityProgress | null | undefined, at?: number) => number;
  failure: () => boolean;
  resetObservation: () => void;
  dispose: () => void;
  sessionId: string;
}

function monotonicNow(): number {
  return globalThis.performance?.now?.() ?? Date.now();
}

function newSessionId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  // 不退回短常量 token，否则服务端幂等去重会吞掉不同播放会话。
  return "";
}

function readObservation(
  progress: SourceQualityProgress | null | undefined,
  at: number,
): { currentTime: number; playbackRate: number; at: number } | null {
  if (
    !progress || typeof progress !== "object"
    || !Number.isFinite(progress.currentTime) || Number(progress.currentTime) < 0
    || !Number.isFinite(at)
    || progress.paused || progress.seeking || progress.waiting || progress.ended
    || progress.playing === false
  ) {
    return null;
  }
  const playbackRate = progress.playbackRate ?? 1;
  if (!Number.isFinite(playbackRate) || playbackRate <= 0) {
    return null;
  }
  return { currentTime: Number(progress.currentTime), playbackRate, at };
}

export function createSourceQualitySession({
  apiRequest,
  detailUrl,
  sourceId,
  sessionId = newSessionId(),
  now = monotonicNow,
}: SourceQualitySessionOptions = {}): SourceQualitySession {
  const enabled = typeof apiRequest === "function"
    && typeof detailUrl === "string" && Boolean(detailUrl.trim()) && detailUrl.length <= 2048
    && typeof sourceId === "string" && SOURCE_ID_PATTERN.test(sourceId)
    && typeof sessionId === "string" && SESSION_ID_PATTERN.test(sessionId);
  let previous: { currentTime: number; playbackRate: number; at: number } | null = null;
  let playedSeconds = 0;
  let successReported = false;
  let failureReported = false;
  let disposed = false;

  function report(outcome: "success" | "failure"): void {
    // 标记先于异步请求落位，即使接口不可用也不会在每次 timeupdate 重试。
    try {
      void Promise.resolve(apiRequest?.("/api/source-metrics", {
        method: "PUT",
        body: { detailUrl: String(detailUrl).trim(), sourceId: String(sourceId), outcome, sessionId },
      })).catch(() => {});
    } catch {
      // 注入客户端同步抛错时，质量埋点仍应保持可选降级。
    }
  }

  function observe(progress: SourceQualityProgress | null | undefined, at = now()): number {
    if (!enabled || disposed || successReported || failureReported) {
      return playedSeconds;
    }
    const current = readObservation(progress, at);
    if (!current) {
      previous = null;
      return playedSeconds;
    }
    if (previous) {
      const elapsed = (current.at - previous.at) / 1000;
      const advanced = current.currentTime - previous.currentTime;
      // 倍速、后台挂起与不连续跳转都重新建立基线。
      // 拖动到 30s 不能算 30s 播放；墙钟上限保证 2x 仍需要 30 个真实秒。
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

  function failure(): boolean {
    if (!enabled || disposed || failureReported) {
      return false;
    }
    failureReported = true;
    previous = null;
    report("failure");
    return true;
  }

  function resetObservation(): void {
    previous = null;
  }

  function dispose(): void {
    disposed = true;
    previous = null;
  }

  return { observe, failure, resetObservation, dispose, sessionId };
}
