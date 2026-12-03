import { signal } from "@preact/signals";
import type { ToastItem } from "../types";

const toastItems = signal<ToastItem[]>([]);
export const toasts = toastItems;
let nextToastId = 1;
const toastTimers = new Map<number, ReturnType<typeof globalThis.setTimeout>>();

// 成功提示保持轻快；警告/错误需要更多阅读时间，避免用户来不及看清原因。
const TOAST_DURATION_OK = 2600;
const TOAST_DURATION_ALERT = 4200;

export function showToast(
  message: string,
  tone: "ok" | "warn" | "error" = "ok",
  { durationMs }: { durationMs?: number } = {},
): number {
  const id = nextToastId++;
  const resolvedDuration = durationMs === undefined
    ? (tone === "ok" ? TOAST_DURATION_OK : TOAST_DURATION_ALERT)
    : durationMs;
  toastItems.value = [...toastItems.value.slice(-2), { id, message: String(message), tone }];
  const timer = globalThis.setTimeout(() => {
    dismissToast(id);
  }, Math.max(800, resolvedDuration));
  toastTimers.set(id, timer);
  return id;
}

export function dismissToast(id: number): void {
  const timer = toastTimers.get(id);
  if (timer !== undefined) {
    globalThis.clearTimeout(timer);
    toastTimers.delete(id);
  }
  toastItems.value = toastItems.value.filter((item) => item.id !== id);
}

export interface ConfirmState {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
}

export const confirmState = signal<ConfirmState>({
  open: false,
  title: "",
  message: "",
  confirmLabel: "确定",
  cancelLabel: "取消",
  danger: false,
});

let confirmResolver: ((confirmed: boolean) => void) | null = null;

export function confirmAction(options: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  confirmResolver?.(false);
  confirmState.value = {
    open: true,
    title: options.title,
    message: options.message,
    confirmLabel: options.confirmLabel || "确定",
    cancelLabel: options.cancelLabel || "取消",
    danger: Boolean(options.danger),
  };
  return new Promise<boolean>((resolve) => {
    confirmResolver = resolve;
  });
}

export function resolveConfirm(confirmed: boolean): void {
  confirmState.value = { ...confirmState.value, open: false };
  const resolver = confirmResolver;
  confirmResolver = null;
  resolver?.(confirmed);
}

export type BurstKind = "sparkle" | "confetti" | "ticket" | "leaf" | "coffee" | "volt";

export function dispatchBurst(kind: BurstKind = "sparkle"): void {
  if (typeof document === "undefined") {
    return;
  }
  document.dispatchEvent(new CustomEvent("starlight:burst", { detail: { kind } }));
}
