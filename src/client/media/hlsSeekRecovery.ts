/**
 * iOS 17.1+ ManagedMediaSource seek 恢复与三阶段卡死看门狗。
 *
 * 背景：MMS 触发 endstreaming 后 hls.js 会 pauseBuffering()，之后用户拖动进度条
 * 往往既没有 waiting 也没有 hls-error，形成静默卡死。这里精确包装 hls.js 1.6.16
 * 的私有回调形状，并在用户 seek 时只消费一次恢复资格；任何主动 pause 都会撤销资格。
 */

export const HLS_SEEK_RECOVERY_POLICY = Object.freeze({
  seekSettleMs: 250,
  initialStallMs: 8_000,
  restartGraceMs: 6_000,
  reloadGraceMs: 12_000,
  progressSeconds: 0.25,
  endToleranceSeconds: 1,
  providerResetTimeoutMs: 250,
  stallProbeMs: 1_000,
  fragGrantLimit: 3,
});

export interface HlsSeekRecoveryState {
  currentTime?: number;
  duration?: number;
  paused?: boolean;
  ended?: boolean;
  seeking?: boolean;
  hasHls?: boolean;
  bufferingEnabled?: boolean;
}

export interface ManagedMediaSourceSeekRecovery {
  resumeForSeek: () => boolean;
  dispose: () => void;
}

export interface ManagedMediaSourceSeekRecoveryOptions {
  ManagedMediaSource?: unknown;
}

export interface HlsSeekRecoveryPolicy {
  seekSettleMs: number;
  initialStallMs: number;
  restartGraceMs: number;
  reloadGraceMs: number;
  progressSeconds: number;
  endToleranceSeconds: number;
  providerResetTimeoutMs: number;
  stallProbeMs: number;
  fragGrantLimit: number;
}

export interface HlsSeekRestartPayload {
  time: number;
  shouldResume: boolean;
  session: unknown;
}

export interface HlsSeekReloadPayload extends HlsSeekRestartPayload {}

export interface HlsSeekRecoveryMonitorOptions {
  target: EventTarget;
  readState: () => HlsSeekRecoveryState;
  restartLoad?: (payload: HlsSeekRestartPayload) => boolean | "suppressed";
  reloadSource?: (payload: HlsSeekReloadPayload) => boolean | Promise<boolean>;
  onExhausted?: (error: Error & { code?: string }, session: unknown) => void;
  onDebug?: (message: string) => void;
  setTimeoutFn?: (handler: () => void, delay?: number) => unknown;
  clearTimeoutFn?: (id: unknown) => void;
  nowFn?: () => number;
  policy?: Partial<HlsSeekRecoveryPolicy>;
  visible?: boolean;
}

export interface HlsSeekRecoveryMonitor {
  activate: (session: unknown) => void;
  deactivate: () => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const SEEK_STALL_HLS_ERRORS = new Set([
  "bufferStalledError",
  "fragLoadError",
  "fragLoadTimeOut",
]);

const FRAG_LOADED_EVENT = "hls-frag-loaded";

const DEFAULT_MANAGED_MEDIA_SOURCE = (
  globalThis as unknown as { ManagedMediaSource?: unknown }
).ManagedMediaSource;

type AnyRecord = Record<string, any>;

function readMediaTime(event: any, readState: () => HlsSeekRecoveryState): number {
  const detail = event?.detail;
  if (Number.isFinite(detail?.currentTime)) {
    return detail.currentTime;
  }
  if (Number.isFinite(detail)) {
    return detail;
  }
  return Number(readState().currentTime) || 0;
}

function isNearEnd(state: HlsSeekRecoveryState, tolerance: number): boolean {
  const duration = Number(state.duration);
  const currentTime = Number(state.currentTime);
  return Number.isFinite(duration)
    && duration > 0
    && Number.isFinite(currentTime)
    && duration - currentTime <= tolerance;
}

function createStallError(): Error & { code: string } {
  const error = new Error("跳转后播放长时间没有进展，播放地址可能已失效") as Error & { code: string };
  error.code = "HLS_SEEK_STALL";
  return error;
}

export function createManagedMediaSourceSeekRecovery(
  hls: AnyRecord | null,
  {
    ManagedMediaSource = DEFAULT_MANAGED_MEDIA_SOURCE,
  }: ManagedMediaSourceSeekRecoveryOptions = {},
): ManagedMediaSourceSeekRecovery | null {
  const bufferController = hls?.bufferController;
  const originalEndStreaming = bufferController?._onEndStreaming;
  if (
    !hls
    || typeof ManagedMediaSource !== "function"
    || bufferController?.appendSource !== true
    || typeof originalEndStreaming !== "function"
    || typeof hls.pauseBuffering !== "function"
    || typeof hls.resumeBuffering !== "function"
  ) {
    return null;
  }

  const MediaSourceConstructor = ManagedMediaSource as new (...args: any[]) => any;
  const originalPauseBuffering = hls.pauseBuffering;
  const originalResumeBuffering = hls.resumeBuffering;
  const events = (hls.constructor as { Events?: Record<string, string> } | undefined)?.Events;
  let pausedByEndStreaming = false;
  let disposed = false;

  const isManagedMediaSource = (mediaSource: unknown) => {
    try {
      return mediaSource instanceof MediaSourceConstructor;
    } catch {
      return false;
    }
  };
  const replaceAttachedEndStreamingListener = (from: unknown, to: unknown) => {
    const mediaSource = bufferController.mediaSource;
    if (!isManagedMediaSource(mediaSource)) {
      return;
    }
    (mediaSource as AnyRecord).removeEventListener("endstreaming", from);
    (mediaSource as AnyRecord).addEventListener("endstreaming", to);
  };
  const clearEligibility = () => {
    pausedByEndStreaming = false;
  };
  const wrappedPauseBuffering = function (this: unknown, ...args: unknown[]) {
    if (!disposed) {
      // 任何后续主动暂停（例如 interstitial）都使旧的 MMS 资格失效。
      pausedByEndStreaming = false;
    }
    return originalPauseBuffering.apply(this, args);
  };
  const wrappedResumeBuffering = function (this: unknown, ...args: unknown[]) {
    if (!disposed) {
      pausedByEndStreaming = false;
    }
    return originalResumeBuffering.apply(this, args);
  };
  const wrappedEndStreaming = function (this: unknown, ...args: unknown[]) {
    if (disposed) {
      return originalEndStreaming.apply(this, args);
    }

    const wasEligible = pausedByEndStreaming;
    const wasEnabled = hls.bufferingEnabled;
    pausedByEndStreaming = false;
    const result = originalEndStreaming.apply(this, args);
    // 首次 true→false 建立资格；buffering 已停时重复 endstreaming 不能撤销尚未
    // 消费的资格。若中间发生过主动 pause，wrappedPauseBuffering 已清除资格。
    pausedByEndStreaming = Boolean(
      hls.bufferingEnabled === false
      && (wasEligible || wasEnabled)
    );
    return result;
  };

  hls.pauseBuffering = wrappedPauseBuffering;
  hls.resumeBuffering = wrappedResumeBuffering;
  bufferController._onEndStreaming = wrappedEndStreaming;
  // 兼容 tracker 晚于 attachMedia 创建：把已挂载 MediaSource 上的原回调原位替换。
  replaceAttachedEndStreamingListener(originalEndStreaming, wrappedEndStreaming);

  const mediaAttachingEvent = events?.MEDIA_ATTACHING;
  const mediaDetachingEvent = events?.MEDIA_DETACHING;
  if (mediaAttachingEvent && typeof hls.on === "function") {
    hls.on(mediaAttachingEvent, clearEligibility);
  }
  if (mediaDetachingEvent && typeof hls.on === "function") {
    hls.on(mediaDetachingEvent, clearEligibility);
  }

  return {
    resumeForSeek() {
      if (disposed || !pausedByEndStreaming || hls.bufferingEnabled !== false) {
        return false;
      }
      pausedByEndStreaming = false;
      hls.resumeBuffering();
      return hls.bufferingEnabled !== false;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      pausedByEndStreaming = false;
      if (mediaAttachingEvent && typeof hls.off === "function") {
        hls.off(mediaAttachingEvent, clearEligibility);
      }
      if (mediaDetachingEvent && typeof hls.off === "function") {
        hls.off(mediaDetachingEvent, clearEligibility);
      }
      if (bufferController._onEndStreaming === wrappedEndStreaming) {
        replaceAttachedEndStreamingListener(wrappedEndStreaming, originalEndStreaming);
        bufferController._onEndStreaming = originalEndStreaming;
      }
      if (hls.pauseBuffering === wrappedPauseBuffering) {
        hls.pauseBuffering = originalPauseBuffering;
      }
      if (hls.resumeBuffering === wrappedResumeBuffering) {
        hls.resumeBuffering = originalResumeBuffering;
      }
    },
  };
}

export function createHlsSeekRecoveryMonitor(
  options: HlsSeekRecoveryMonitorOptions,
): HlsSeekRecoveryMonitor {
  const {
    target,
    readState,
    restartLoad,
    reloadSource,
    onExhausted,
    onDebug,
    setTimeoutFn = globalThis.setTimeout.bind(globalThis),
    clearTimeoutFn = globalThis.clearTimeout.bind(globalThis),
    nowFn = Date.now,
    policy: policyOverrides = {},
    visible = true,
  } = options;

  if (!target?.addEventListener || typeof readState !== "function") {
    throw new TypeError("HLS seek recovery requires an EventTarget and readState()");
  }

  const clearTimer = clearTimeoutFn as (id: unknown) => void;

  const policy: HlsSeekRecoveryPolicy = {
    ...HLS_SEEK_RECOVERY_POLICY,
    ...policyOverrides,
  };

  const debug = (message: string) => {
    try {
      onDebug?.(message);
    } catch {
      // 调试回调绝不能影响恢复流程。
    }
  };
  const probeReadState = (): HlsSeekRecoveryState | null => {
    try {
      return readState();
    } catch (error) {
      debug(`readState failed: ${(error as Error)?.message || error}`);
      return null;
    }
  };

  let session: unknown = null;
  let phase = "idle";
  let cycleSerial = 0;
  let settleTimerId: unknown = null;
  let watchdogTimerId: unknown = null;
  let watchdogDeadline = 0;
  let probeTimerId: unknown = null;
  let settled = false;
  let unresolved = false;
  let seekPending = false;
  let previousPlaybackTime = 0;
  let bufferingEvidence = false;
  let playbackIntended = false;
  let reloadInFlight = false;
  let phaseBaselineTime = 0;
  let maxMediaTime = 0;
  let lastProbeTime = 0;
  let probeStallCount = 0;
  let isVisible = Boolean(visible);
  let disposed = false;
  let fragGrantsUsed = 0;

  const clearSettleTimer = () => {
    if (settleTimerId !== null) {
      clearTimer(settleTimerId);
      settleTimerId = null;
    }
  };
  const clearProbeTimer = () => {
    if (probeTimerId !== null) {
      clearTimer(probeTimerId);
      probeTimerId = null;
      probeStallCount = 0;
    }
  };
  const clearWatchdog = ({ keepDeadline = false } = {}) => {
    if (watchdogTimerId !== null) {
      clearTimer(watchdogTimerId);
      watchdogTimerId = null;
    }
    if (!keepDeadline) {
      watchdogDeadline = 0;
    }
  };
  const clearTimers = () => {
    clearSettleTimer();
    clearProbeTimer();
    clearWatchdog();
  };
  const isCycleCurrent = (expectedSession: unknown, expectedSerial: number) => (
    !disposed && session === expectedSession && cycleSerial === expectedSerial
  );
  const resetObservation = () => {
    const state = readState();
    phaseBaselineTime = Number.isFinite(state.currentTime) ? Number(state.currentTime) : 0;
    maxMediaTime = phaseBaselineTime;
  };
  const resolveCycle = () => {
    clearTimers();
    cycleSerial += 1;
    phase = "idle";
    settled = false;
    unresolved = false;
    seekPending = false;
    previousPlaybackTime = phaseBaselineTime;
    bufferingEvidence = false;
    playbackIntended = false;
    reloadInFlight = false;
    maxMediaTime = phaseBaselineTime;
    fragGrantsUsed = 0;
  };

  // iOS WebKit 停滞时可能不派发 waiting/stalled/hls-error。
  // 仅在 seek 尚未完成且媒体时间持续不动时补充证据，避免把普通暂停误判为卡死。
  const probePlaybackStall = () => {
    probeTimerId = null;
    debug(`probe tick unresolved=${unresolved} settled=${settled} phase=${phase} seekPending=${seekPending}`);
    if (!session || !unresolved || !settled || phase === "terminal" || reloadInFlight) {
      return;
    }

    const state = probeReadState();
    if (!state) {
      return;
    }
    if (state.ended || state.paused || !isVisible) {
      debug(`probe idle paused=${state.paused} ended=${state.ended} visible=${isVisible}`);
      return;
    }

    const currentTime = Number(state.currentTime) || 0;
    if (currentTime > lastProbeTime + 0.1 || maxMediaTime - phaseBaselineTime >= policy.progressSeconds) {
      lastProbeTime = currentTime;
      probeStallCount = 0;
      if (maxMediaTime - phaseBaselineTime >= policy.progressSeconds) {
        resolveCycle();
        return;
      }
      schedulePlaybackProbe();
      return;
    }

    probeStallCount += 1;
    lastProbeTime = currentTime;
    if (probeStallCount >= 2 && (seekPending || state.seeking)) {
      debug(`probe stall ct=${currentTime.toFixed(2)} seekPending=${seekPending} seeking=${Boolean(state.seeking)}`);
      bufferingEvidence = true;
      armWatchdog();
    }
    schedulePlaybackProbe();
  };
  const schedulePlaybackProbe = () => {
    if (probeTimerId !== null || disposed) {
      return;
    }
    const delay = Math.max(50, Number(policy.stallProbeMs) || 1_000);
    probeTimerId = setTimeoutFn(probePlaybackStall, delay);
  };
  const startPlaybackProbe = () => {
    lastProbeTime = Number(readState().currentTime) || 0;
    probeStallCount = 0;
    schedulePlaybackProbe();
  };

  const canWatch = () => {
    if (!session || !unresolved || !settled || !isVisible || !playbackIntended) {
      return false;
    }

    const state = readState();
    if (state.ended || isNearEnd(state, policy.endToleranceSeconds)) {
      resolveCycle();
      return false;
    }
    // false 表示 hls.js 被 MMS/interstitial/业务逻辑显式暂停。
    // 其余来源不可由看门狗间接 startLoad/reload。
    if (state.bufferingEnabled === false) {
      clearWatchdog();
      return false;
    }
    if (state.paused && phase !== "source-reloaded" && !reloadInFlight) {
      return false;
    }
    if (!state.hasHls && phase !== "source-reloading" && phase !== "source-reloaded") {
      return false;
    }
    if (phase === "idle" && !bufferingEvidence) {
      return false;
    }

    return phase !== "terminal";
  };

  const exhaust = (expectedSession: unknown, expectedSerial: number) => {
    if (!isCycleCurrent(expectedSession, expectedSerial) || phase === "terminal") {
      return;
    }
    clearTimers();
    phase = "terminal";
    reloadInFlight = false;
    onExhausted?.(createStallError(), expectedSession);
  };

  const beginSourceReload = (expectedSession: unknown, expectedSerial: number) => {
    if (!isCycleCurrent(expectedSession, expectedSerial) || !canWatch()) {
      return;
    }

    clearWatchdog();
    phase = "source-reloading";
    reloadInFlight = true;
    const state = readState();
    const time = Number.isFinite(state.currentTime) ? Number(state.currentTime) : maxMediaTime;

    Promise.resolve(
      typeof reloadSource === "function"
        ? reloadSource({ time, shouldResume: playbackIntended, session: expectedSession })
        : false,
    ).then((reloaded) => {
      if (!isCycleCurrent(expectedSession, expectedSerial)) {
        return;
      }
      reloadInFlight = false;
      if (reloaded === false) {
        exhaust(expectedSession, expectedSerial);
        return;
      }
      phase = "source-reloaded";
      settled = true;
      bufferingEvidence = true;
      resetObservation();
      armWatchdog({ fresh: true });
    }).catch(() => {
      if (isCycleCurrent(expectedSession, expectedSerial)) {
        reloadInFlight = false;
        exhaust(expectedSession, expectedSerial);
      }
    });
  };

  const restartHlsLoad = (expectedSession: unknown, expectedSerial: number) => {
    if (!isCycleCurrent(expectedSession, expectedSerial) || !canWatch()) {
      return;
    }

    clearWatchdog();
    phase = "load-restarted";
    const state = readState();
    const time = seekPending && Number.isFinite(previousPlaybackTime)
      ? previousPlaybackTime
      : Number.isFinite(state.currentTime) ? Number(state.currentTime) : maxMediaTime;
    let restartResult: boolean | "suppressed" = false;

    debug(`watchdog restart ct=${Number(state.currentTime).toFixed(2)} time=${time.toFixed(2)} seekPending=${seekPending}`);

    try {
      restartResult = typeof restartLoad === "function"
        ? restartLoad({ time, shouldResume: playbackIntended, session: expectedSession })
        : false;
    } catch {
      restartResult = false;
    }

    if (restartResult === "suppressed") {
      // buffering 在回调执行前可能被 interstitial/业务逻辑暂停。
      // 此时终止本轮恢复预算，不能把“跳过 startLoad”误判为成功并升级。
      resolveCycle();
      return;
    }
    if (restartResult === false) {
      beginSourceReload(expectedSession, expectedSerial);
      return;
    }

    resetObservation();
    armWatchdog({ fresh: true });
  };

  const armWatchdog = ({ fresh = false } = {}) => {
    if (!canWatch()) {
      return;
    }

    let delay = 0;
    let callback: (() => void) | null = null;
    const expectedSession = session;
    const expectedSerial = cycleSerial;
    if (phase === "idle") {
      delay = policy.initialStallMs;
      callback = () => restartHlsLoad(expectedSession, expectedSerial);
    } else if (phase === "load-restarted") {
      delay = policy.restartGraceMs;
      callback = () => beginSourceReload(expectedSession, expectedSerial);
    } else if (phase === "source-reloaded") {
      delay = policy.reloadGraceMs;
      callback = () => exhaust(expectedSession, expectedSerial);
    }
    if (!callback) {
      return;
    }

    if (fresh) {
      clearWatchdog();
    } else if (watchdogTimerId !== null) {
      return;
    }

    const now = nowFn();
    if (!watchdogDeadline || fresh) {
      watchdogDeadline = now + delay;
    }
    watchdogTimerId = setTimeoutFn(callback, Math.max(0, watchdogDeadline - now));
  };

  const settleSeek = () => {
    settleTimerId = null;
    if (!session || phase === "terminal") {
      return;
    }
    settled = true;
    resetObservation();
    const state = readState();
    debug(`seek settled ct=${(Number(state.currentTime) || 0).toFixed(2)} paused=${state.paused}`);
    if (!state.paused) {
      startPlaybackProbe();
    }
    armWatchdog();
  };
  const scheduleSeekSettle = () => {
    clearSettleTimer();
    settleTimerId = setTimeoutFn(settleSeek, policy.seekSettleMs);
  };
  const handleSeeking = () => {
    if (!session || phase === "terminal" || !readState().hasHls) {
      return;
    }

    const isNewCycle = !unresolved;
    if (isNewCycle) {
      clearWatchdog();
    } else {
      clearWatchdog({ keepDeadline: true });
    }
    clearProbeTimer();
    if (!seekPending) {
      previousPlaybackTime = Number(readState().currentTime) || 0;
    }
    unresolved = true;
    seekPending = true;
    settled = false;
    bufferingEvidence = false;
    maxMediaTime = phaseBaselineTime;
    if (isNewCycle) {
      phase = "idle";
      cycleSerial += 1;
      const state = readState();
      playbackIntended = !state.paused && !state.ended;
    }
    scheduleSeekSettle();
  };
  const handleSeeked = () => {
    if (session && unresolved && phase !== "terminal") {
      seekPending = false;
      scheduleSeekSettle();
    }
  };
  const handleSeekRequest = (event: any) => {
    if (!session || phase === "terminal" || !readState().hasHls) {
      return;
    }
    const targetTime = readMediaTime(event, readState);
    previousPlaybackTime = Number(readState().currentTime) || 0;
    if (Number.isFinite(targetTime)) {
      phaseBaselineTime = targetTime;
    }
    seekPending = true;
  };
  const handleBuffering = () => {
    if (!session || !unresolved || phase === "terminal") {
      return;
    }
    bufferingEvidence = true;
    armWatchdog();
  };
  const handleHlsError = (event: any) => {
    if (event.detail?.fatal || SEEK_STALL_HLS_ERRORS.has(event.detail?.details)) {
      handleBuffering();
    }
  };
  const handleFragLoaded = (event: any) => {
    if (
      !session
      || !unresolved
      || phase === "terminal"
      || reloadInFlight
      || fragGrantsUsed >= policy.fragGrantLimit
      || watchdogTimerId === null
    ) {
      return;
    }

    const frag = event.detail?.frag;
    const fragStart = Number(frag?.start);
    const fragEnd = fragStart + (Number(frag?.duration) || 0);
    const head = Number(readState().currentTime) || 0;
    // 只有落在当前播放头或其前方的分片才有助于完成这次 seek。
    if (!Number.isFinite(fragStart) || fragEnd < head) {
      return;
    }

    fragGrantsUsed += 1;
    debug(`frag-loaded grants watchdog relaunch #${fragGrantsUsed} phase=${phase} frag=[${fragStart},${fragEnd}] head=${head}`);
    resetObservation();
    armWatchdog({ fresh: true });
  };
  const handleTimeUpdate = (event: any) => {
    if (!session || !unresolved || !settled || reloadInFlight) {
      return;
    }
    const currentTime = readMediaTime(event, readState);
    if (!Number.isFinite(currentTime)) {
      return;
    }
    maxMediaTime = Math.max(maxMediaTime, currentTime);
    if (maxMediaTime - phaseBaselineTime >= policy.progressSeconds) {
      resolveCycle();
    }
  };
  const resumePlaybackWatch = () => {
    if (!session || !unresolved || phase === "terminal") {
      return;
    }
    // request 只恢复播放意图；等实际 play 后再开始完整宽限期。
    playbackIntended = true;
  };
  const suspendPlaybackWatch = () => {
    if (!session) {
      return;
    }
    playbackIntended = false;
    clearWatchdog();
    clearProbeTimer();
  };
  const handlePlay = () => {
    if (!session || !unresolved || phase === "terminal") {
      return;
    }
    playbackIntended = true;
    resetObservation();
    startPlaybackProbe();
    armWatchdog({ fresh: true });
  };
  const handlePause = () => {
    if (reloadInFlight || phase === "source-reloaded") {
      // 清空旧 provider 会产生非用户触发的 pause。
      return;
    }
    suspendPlaybackWatch();
  };
  const handleEnded = () => {
    if (unresolved) {
      resolveCycle();
    }
  };

  const listeners: Array<[string, EventListener]> = [
    ["media-seek-request", handleSeekRequest as EventListener],
    ["seeking", handleSeeking as EventListener],
    ["seeked", handleSeeked as EventListener],
    ["waiting", handleBuffering as EventListener],
    ["stalled", handleBuffering as EventListener],
    ["time-update", handleTimeUpdate as EventListener],
    ["timeupdate", handleTimeUpdate as EventListener],
    ["media-play-request", resumePlaybackWatch as EventListener],
    ["media-pause-request", suspendPlaybackWatch as EventListener],
    ["play", handlePlay as EventListener],
    ["pause", handlePause as EventListener],
    ["end", handleEnded as EventListener],
    ["ended", handleEnded as EventListener],
    ["hls-error", handleHlsError as EventListener],
    [FRAG_LOADED_EVENT, handleFragLoaded as EventListener],
  ];
  listeners.forEach(([type, listener]) => target.addEventListener(type, listener));

  return {
    activate(nextSession: unknown) {
      clearTimers();
      cycleSerial += 1;
      session = nextSession || null;
      phase = "idle";
      settled = false;
      unresolved = false;
      seekPending = false;
      bufferingEvidence = false;
      playbackIntended = false;
      reloadInFlight = false;
      maxMediaTime = phaseBaselineTime;
      fragGrantsUsed = 0;
    },
    deactivate() {
      clearTimers();
      cycleSerial += 1;
      session = null;
      phase = "idle";
      settled = false;
      unresolved = false;
      seekPending = false;
      bufferingEvidence = false;
      playbackIntended = false;
      reloadInFlight = false;
      maxMediaTime = phaseBaselineTime;
      fragGrantsUsed = 0;
    },
    setVisible(nextVisible: boolean) {
      const wasVisible = isVisible;
      isVisible = Boolean(nextVisible);
      if (!isVisible) {
        clearWatchdog();
        clearProbeTimer();
        return;
      }
      if (!wasVisible && session && unresolved && phase !== "terminal") {
        resetObservation();
        startPlaybackProbe();
        armWatchdog({ fresh: true });
      }
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      clearTimers();
      session = null;
      listeners.forEach(([type, listener]) => target.removeEventListener(type, listener));
    },
  };
}
