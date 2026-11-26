import { dismissToast, toasts } from "../../stores/toast";

export function ToastHost() {
  const items = toasts.value;
  if (items.length === 0) {
    return null;
  }

  return (
    <div class="toast-host" aria-live="polite" aria-atomic="true">
      {items.map((item) => (
        <div
          key={item.id}
          class="toast-item"
          data-type={item.tone || undefined}
          role="status"
        >
          <span>{item.message}</span>
          {item.actionLabel && item.onAction ? (
            <button
              type="button"
              class="toast-action"
              onClick={() => {
                item.onAction?.();
                dismissToast(item.id);
              }}
            >
              {item.actionLabel}
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
