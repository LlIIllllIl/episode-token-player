import { createPortal } from "preact";
import { AlertTriangle, Check, CircleAlert } from "lucide-preact";
import { toasts } from "../../stores/ui";
import type { StatusTone } from "../../types";

function ToneIcon({ tone }: { tone: StatusTone }) {
  if (tone === "warn") {
    return <AlertTriangle size={16} strokeWidth={1.5} aria-hidden="true" />;
  }
  if (tone === "error") {
    return <CircleAlert size={16} strokeWidth={1.5} aria-hidden="true" />;
  }
  return <Check size={16} strokeWidth={1.8} aria-hidden="true" />;
}

export function ToastHost() {
  const items = toasts.value;
  if (items.length === 0) {
    return null;
  }

  const host = (
    <div class="toast-host" aria-live="polite" aria-atomic="false">
      {items.map((item) => (
        <div
          key={item.id}
          class={`toast is-${item.tone || "ok"}`}
          role="status"
        >
          <span class={`toast-icon is-${item.tone || "ok"}`} aria-hidden="true">
            <ToneIcon tone={item.tone} />
          </span>
          <span>{item.message}</span>
        </div>
      ))}
    </div>
  );

  // .app-shell 的 isolation: isolate 会形成独立层叠上下文，若把 Toast 留在壳内，
  // 无论 --z-toast 多大都会被挂到 document.body 的抽屉/灯箱遮盖。
  return typeof document === "undefined" ? host : createPortal(host, document.body);
}
