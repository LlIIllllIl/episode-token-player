export const HLS_SEEK_RECOVERY_POLICY = Object.freeze({
  seekSettleMs: 250,
  initialStallMs: 8_000,
  restartGraceMs: 6_000,
  reloadGraceMs: 12_000,
  progressSeconds: 0.25,
  endToleranceSeconds: 1,
  providerResetTimeoutMs: 250,
  // iOS WebKit 的 ManagedMediaSource 在 endstreaming 后由 hls.js pauseBuffering()，
  // 停滞时往往既无 waiting 事件也无 hls-error；用低频轮询补状态证据。
  stallProbeMs: 1_000,
  // 分片成功返回说明源与加载管线仍活着（慢但没死），允许重挂当前阶段宽限期。
  // 没有上限的话，一个“半死”源（分片能回来但都超时失败）会无限续命。
  fragGrantLimit: 3,
});

const SEEK_STALL_HLS_ERRORS = new Set([
  "bufferStalledError",
  "fragLoadError",
  "fragLoadTimeOut",
]);

// Vidstack 会把 hls.js 全部事件以 kebab-case 转发到 player 元素上；
// FRAG_LOADED 枚举值为 "hlsFragLoaded"，camelToKebabCase 后即此名。
const FRAG_LOADED_EVENT = "hls-frag-loaded";

function readMediaTime(event, readState) {
  const detail = event?.detail;
  if (Number.isFinite(detail?.currentTime)) {
    return detail.currentTime;
  }
  if (Number.isFinite(detail)) {
    return detail;
  }

  return readState().currentTime;
}

function isNearEnd(state, tolerance) {
  return Number.isFinite(state.duration)
    && state.duration > 0
    && Number.isFinite(state.currentTime)
    && state.duration - state.currentTime <= tolerance;
}

function createStallError() {
  const error = new Error("跳转后播放长时间没有进展，播放地址可能已失效");
  error.code = "HLS_SEEK_STALL";
  return error;
}

function safelyPlay(player) {
  try {
    Promise.resolve(player.play()).catch(() => {
      // 浏览器可能阻止自动播放，用户点击播放器后仍可继续。
    });
  } catch {
    // provider 尚未就绪时 play() 可能同步抛错，等待用户后续操作。
  }
}

export function createManagedMediaSourceSeekRecovery(
  hls,
  { ManagedMediaSource = globalThis.ManagedMediaSource } = {},
) {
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

  const originalPauseBuffering = hls.pauseBuffering;
  const originalResumeBuffering = hls.resumeBuffering;
  const events = hls.constructor?.Events;
  let pausedByEndStreaming = false;
  let disposed = false;

  const isManagedMediaSource = (mediaSource) => {
    try {
      return mediaSource instanceof ManagedMediaSource;
    } catch {
      return false;
    }
  };
  const replaceAttachedEndStreamingListener = (from, to) => {
    const mediaSource = bufferController.mediaSource;
    if (!isManagedMediaSource(mediaSource)) {
      return;
    }
    mediaSource.removeEventListener("endstreaming", from);
    mediaSource.addEventListener("endstreaming", to);
  };
  const clearEligibility = () => {
    pausedByEndStreaming = false;
  };
  const wrappedPauseBuffering = function (...args) {
    if (!disposed) {
      // 任何后续主动暂停（例如 interstitial）都使旧的 MMS 资格失效。
      pausedByEndStreaming = false;
    }
    return originalPauseBuffering.apply(this, args);
  };
  const wrappedResumeBuffering = function (...args) {
    if (!disposed) {
      pausedByEndStreaming = false;
    }
    return originalResumeBuffering.apply(this, args);
  };
  const wrappedEndStreaming = function (...args) {
    if (disposed) {
      return originalEndStreaming.apply(this, args);
    }

    const wasEligible = pausedByEndStreaming;
    const wasEnabled = hls.bufferingEnabled;
    pausedByEndStreaming = false;
    const result = originalEndStreaming.apply(this, args);
    // 直接包装 hls.js 1.6.16 注册给 MMS 的精确回调，不依赖 target 阶段
    // listener 排序。首次 true→false 建立资格；buffering 已停时重复收到
    // endstreaming 不能撤销尚未消费的资格。若中间发生过主动 pause，
    // wrappedPauseBuffering 已清除 wasEligible，重复事件也不会重新授权。
    pausedByEndStreaming = Boolean(
      hls.bufferingEnabled === false
      && (wasEligible || wasEnabled)
    );
    return result;
  };

  hls.pauseBuffering = wrappedPauseBuffering;
  hls.resumeBuffering = wrappedResumeBuffering;
  bufferController._onEndStreaming = wrappedEndStreaming;
  // 正常 Vidstack 路径会在 attachMedia 前创建 tracker；这里兼容晚绑定，
  // 把已注册的原回调原位替换为包装回调。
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

export async function forceReloadMediaSource(
  player,
  {
    source,
    time,
    shouldResume,
    isCurrent,
    shouldResumeNow = () => Boolean(shouldResume),
    resetTimeoutMs = HLS_SEEK_RECOVERY_POLICY.providerResetTimeoutMs,
    setTimeoutFn = globalThis.setTimeout.bind(globalThis),
    clearTimeoutFn = globalThis.clearTimeout.bind(globalThis),
  } = {},
) {
  if (!player || !source?.src || !isCurrent?.()) {
    return null;
  }

  player.autoPlay = false;
  player.autoplay = false;

  await new Promise((resolve) => {
    let timerId = null;
    let settled = false;

    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      if (timerId !== null) {
        clearTimeoutFn(timerId);
      }
      player.removeEventListener("provider-change", handleProviderChange);
      resolve();
    };
    const handleProviderChange = (event) => {
      if (event.detail == null) {
        finish();
      }
    };

    player.addEventListener("provider-change", handleProviderChange);
    timerId = setTimeoutFn(finish, resetTimeoutMs);
    player.src = "";
  });

  if (!isCurrent()) {
    return null;
  }

  let active = true;
  const restoreTime = () => {
    if (!active || !isCurrent() || !Number.isFinite(time) || time < 0) {
      return;
    }

    try {
      player.currentTime = time;
    } catch {
      // 新 provider 可能尚未接受 seek；can-play 时会再恢复一次。
    }
  };
  const handleCanPlay = () => {
    if (!active || !isCurrent()) {
      return;
    }

    restoreTime();
    if (shouldResumeNow()) {
      safelyPlay(player);
    }
  };
  const cleanup = () => {
    active = false;
    player.removeEventListener("can-play", handleCanPlay);
  };

  player.addEventListener("can-play", handleCanPlay, { once: true });
  player.src = { ...source };
  restoreTime();
  return cleanup;
}

export function createHlsSeekRecoveryMonitor({
  target,
  readState,
  restartLoad,
  reloadSource,
  onExhausted,
  onDebug,
  setTimeoutFn = globalThis.setTimeout.bind(globalThis),
  clearTimeoutFn = globalThis.clearTimeout.bind(globalThis),
  nowFn = Date.now,
  policy = HLS_SEEK_RECOVERY_POLICY,
  visible = true,
} = {}) {
  if (!target?.addEventListener || typeof readState !== "function") {
    throw new TypeError("HLS seek recovery requires an EventTarget and readState()");
  }

  const debug = (message) => {
    try {
      onDebug?.(message);
    } catch {
      // 调试回调绝不能影响恢复流程。
    }
  };
  const probeReadState = () => {
    try {
      return readState();
    } catch (error) {
      debug(`readState failed: ${error?.message || error}`);
      return null;
    }
  };

  let session = null;
  let phase = "idle";
  let cycleSerial = 0;
  let settleTimerId = null;
  let watchdogTimerId = null;
  let watchdogDeadline = 0;
  let probeTimerId = null;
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
      clearTimeoutFn(settleTimerId);
      settleTimerId = null;
    }
  };
  const clearProbeTimer = () => {
    if (probeTimerId !== null) {
      clearTimeoutFn(probeTimerId);
      probeTimerId = null;
    }
    probeStallCount = 0;
  };
  const clearWatchdog = ({ keepDeadline = false } = {}) => {
    if (watchdogTimerId !== null) {
      clearTimeoutFn(watchdogTimerId);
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
  const isCycleCurrent = (expectedSession, expectedSerial) => (
    !disposed && session === expectedSession && cycleSerial === expectedSerial
  );
  const resetObservation = () => {
    const state = readState();
    phaseBaselineTime = Number.isFinite(state.currentTime) ? state.currentTime : 0;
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

  // 状态证据轮询：iOS WebKit 停滞时可能不派发 waiting/stalled/hls-error
  // （ManagedMediaSource endstreaming → hls.js pauseBuffering() 死锁场景）。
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
      // 有实际进展：与 time-update 路径一致地结束本轮。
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
      // seek 一直没有完成且媒体时间连续两个周期无进展：认定为停滞证据。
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
    // false 表示 hls.js 被 MMS/interstitial/业务逻辑显式暂停。MMS seek
    // 资格应已由同步 tracker 消费；其余来源不可由看门狗间接 startLoad/reload。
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

  const exhaust = (expectedSession, expectedSerial) => {
    if (!isCycleCurrent(expectedSession, expectedSerial) || phase === "terminal") {
      return;
    }

    clearTimers();
    phase = "terminal";
    reloadInFlight = false;
    onExhausted?.(createStallError(), expectedSession);
  };

  const beginSourceReload = (expectedSession, expectedSerial) => {
    if (!isCycleCurrent(expectedSession, expectedSerial) || !canWatch()) {
      return;
    }

    clearWatchdog();
    phase = "source-reloading";
    reloadInFlight = true;
    const state = readState();
    const time = Number.isFinite(state.currentTime) ? state.currentTime : maxMediaTime;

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

  const restartHlsLoad = (expectedSession, expectedSerial) => {
    if (!isCycleCurrent(expectedSession, expectedSerial) || !canWatch()) {
      return;
    }

    clearWatchdog();
    phase = "load-restarted";
    const state = readState();
    const time = seekPending && Number.isFinite(previousPlaybackTime)
      ? previousPlaybackTime
      : Number.isFinite(state.currentTime) ? state.currentTime : maxMediaTime;
    let restartResult = false;

    debug(`watchdog restart ct=${state.currentTime.toFixed(2)} time=${time.toFixed(2)} seekPending=${seekPending}`);

    try {
      restartResult = restartLoad?.({
        time,
        shouldResume: playbackIntended,
        session: expectedSession,
      });
    } catch {
      restartResult = false;
    }

    if (restartResult === "suppressed") {
      // buffering 在回调执行前可能被 interstitial/业务逻辑暂停。此时终止
      // 本轮恢复预算，不能把“跳过 startLoad”误判为成功并升级到 source reload。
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
    let callback = null;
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
    debug(`seek settled ct=${(Number(readState().currentTime) || 0).toFixed(2)} paused=${readState().paused}`);
    if (!readState().paused) {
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
      playbackIntended = !readState().paused && !readState().ended;
    }
    scheduleSeekSettle();
  };
  const handleSeeked = () => {
    if (session && unresolved && phase !== "terminal") {
      seekPending = false;
      scheduleSeekSettle();
    }
  };
  const handleSeekRequest = (event) => {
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
  const handleHlsError = (event) => {
    if (event.detail?.fatal || SEEK_STALL_HLS_ERRORS.has(event.detail?.details)) {
      handleBuffering();
    }
  };
  const handleFragLoaded = (event) => {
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
    // 只有落在当前播放头或其前方的分片才有助于完成这次 seek；
    // seek 之前旧位置的在途分片完成并不能证明目标位置加载得动。
    if (!Number.isFinite(fragStart) || fragEnd < head) {
      return;
    }

    // 分片成功返回：源是活的，只是慢。重挂当前阶段宽限期，避免把
    // 移动端冷启动的正常慢 seek 误杀成 stopLoad/reload（restartLoad 会
    // 中止在途分片请求并从零重下，反而把一次可自愈的 seek 拖成数秒卡死）。
    fragGrantsUsed += 1;
    debug(`frag-loaded grants watchdog relaunch #${fragGrantsUsed} phase=${phase} frag=[${fragStart},${fragEnd}] head=${head}`);
    resetObservation();
    armWatchdog({ fresh: true });
  };
  const handleTimeUpdate = (event) => {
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
      // 清空旧 provider 会产生非用户触发的 pause；用户暂停由 request 事件单独处理。
      return;
    }

    suspendPlaybackWatch();
  };
  const handleEnded = () => {
    if (unresolved) {
      resolveCycle();
    }
  };

  const listeners = [
    ["media-seek-request", handleSeekRequest],
    ["seeking", handleSeeking],
    ["seeked", handleSeeked],
    ["waiting", handleBuffering],
    ["stalled", handleBuffering],
    ["time-update", handleTimeUpdate],
    ["media-play-request", resumePlaybackWatch],
    ["media-pause-request", suspendPlaybackWatch],
    ["play", handlePlay],
    ["pause", handlePause],
    ["end", handleEnded],
    ["ended", handleEnded],
    ["hls-error", handleHlsError],
    [FRAG_LOADED_EVENT, handleFragLoaded],
  ];
  listeners.forEach(([type, listener]) => target.addEventListener(type, listener));

  return {
    activate(nextSession) {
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
    setVisible(nextVisible) {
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
