import { useEffect, useId, useRef } from "preact/hooks";
import { confirmState, settleConfirm } from "../../stores/toast";

export function ConfirmSheet() {
  const pending = confirmState.value;
  const titleId = useId();
  const messageId = useId();
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!pending) {
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => {
      cancelButtonRef.current?.focus({ preventScroll: true });
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        settleConfirm(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [pending]);

  if (!pending) {
    return null;
  }

  return (
    <div
      class="confirm-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          settleConfirm(false);
        }
      }}
    >
      <section
        class="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
      >
        <h2 id={titleId} class="confirm-title">
          {pending.title}
        </h2>
        <p id={messageId} class="confirm-message">
          {pending.message}
        </p>
        <div class="confirm-actions">
          <button
            ref={cancelButtonRef}
            type="button"
            class="btn btn-ghost"
            onClick={() => settleConfirm(false)}
          >
            {pending.cancelLabel || "取消"}
          </button>
          <button
            type="button"
            class={pending.danger ? "btn btn-danger" : "btn btn-primary"}
            onClick={() => settleConfirm(true)}
          >
            {pending.confirmLabel || "确认"}
          </button>
        </div>
      </section>
    </div>
  );
}
