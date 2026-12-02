export type HapticPattern = "tap" | "success" | "warn" | "heartbeat";

const PATTERNS: Record<HapticPattern, number | number[]> = {
  tap: 12,
  success: [14, 40, 18],
  warn: [24, 50, 24],
  heartbeat: [10, 80, 12, 80, 16],
};

export function vibrate(pattern: HapticPattern = "tap"): void {
  try {
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
      return;
    }
    navigator.vibrate(PATTERNS[pattern]);
  } catch {
    // 部分浏览器在无用户手势时拒绝振动，静默降级。
  }
}
