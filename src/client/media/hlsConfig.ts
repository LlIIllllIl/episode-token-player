/**
 * 三档 HLS 缓冲策略，参数与经过线上验证的旧版内核严格一致。
 * 省流与移动端必须收敛前向缓冲，避免 iOS ManagedMediaSource 内存压力。
 */

export const HLS_DESKTOP_BUFFER_CONFIG = Object.freeze({
  enableWorker: true,
  lowLatencyMode: false,
  backBufferLength: 30,
  maxBufferLength: 120,
  maxMaxBufferLength: 120,
  maxBufferSize: 128 * 1024 * 1024,
  maxBufferHole: 0.5,
  frontBufferFlushThreshold: 120,
});

export const HLS_MOBILE_BUFFER_CONFIG = Object.freeze({
  enableWorker: true,
  lowLatencyMode: false,
  backBufferLength: 15,
  maxBufferLength: 30,
  maxMaxBufferLength: 60,
  maxBufferSize: 32 * 1024 * 1024,
  maxBufferHole: 0.5,
  frontBufferFlushThreshold: 30,
});

export const HLS_SAVE_DATA_BUFFER_CONFIG = Object.freeze({
  enableWorker: true,
  lowLatencyMode: false,
  backBufferLength: 10,
  maxBufferLength: 15,
  maxMaxBufferLength: 30,
  maxBufferSize: 16 * 1024 * 1024,
  maxBufferHole: 0.5,
  frontBufferFlushThreshold: 15,
});

interface BufferPolicyWindow {
  navigator?: {
    connection?: {
      saveData?: boolean;
      effectiveType?: string;
    };
  };
  matchMedia?: (query: string) => { matches: boolean };
  innerWidth?: number;
}

/** 省流/2G/3G > 粗指针或窄屏 > 桌面。每次返回独立副本，避免调用方污染常量。 */
export function getHlsBufferConfig(win: BufferPolicyWindow = globalThis as BufferPolicyWindow) {
  const connection = win?.navigator?.connection;
  const saveData = Boolean(connection?.saveData)
    || /^(slow-2g|2g|3g)$/i.test(String(connection?.effectiveType || ""));
  if (saveData) {
    return { ...HLS_SAVE_DATA_BUFFER_CONFIG };
  }

  const isCoarsePointer = Boolean(win?.matchMedia?.("(pointer: coarse)").matches);
  const isNarrowViewport = typeof win?.innerWidth === "number"
    && win.innerWidth > 0
    && win.innerWidth <= 900;
  if (isCoarsePointer || isNarrowViewport) {
    return { ...HLS_MOBILE_BUFFER_CONFIG };
  }

  return { ...HLS_DESKTOP_BUFFER_CONFIG };
}
