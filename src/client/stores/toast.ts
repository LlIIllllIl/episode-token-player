import { signal } from "@preact/signals";
import type { StatusTone } from "../types";

export interface ToastItem {
  id: number;
  message: string;
  tone: StatusTone;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (accepted: boolean) => void;
}

let toastSeq = 0;
export const toasts = signal<ToastItem[]>([]);
export const confirmState = signal<PendingConfirm | null>(null);

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((item) => item.id !== id);
}

export function showToast(
  message: string,
  tone: StatusTone = "",
  options: { durationMs?: number; actionLabel?: string; onAction?: () => void } = {},
): number {
  const id = ++toastSeq;
  const durationMs = options.durationMs ?? 2800;
  toasts.value = [
    ...toasts.value.slice(-2),
    {
      id,
      message,
      tone,
      actionLabel: options.actionLabel,
      onAction: options.onAction,
    },
  ];
  if (durationMs > 0) {
    window.setTimeout(() => dismissToast(id), durationMs);
  }
  return id;
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (confirmState.value) {
    confirmState.value.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    confirmState.value = { ...options, resolve };
  });
}

export function settleConfirm(accepted: boolean): void {
  const current = confirmState.value;
  if (!current) {
    return;
  }
  confirmState.value = null;
  current.resolve(accepted);
}
