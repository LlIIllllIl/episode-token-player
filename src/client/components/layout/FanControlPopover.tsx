import { useEffect, useRef } from "preact/hooks";
import { fanPanelOpen } from "../../stores/fan";
import { hasOpenSheet } from "../primitives/BottomSheet";
import { FanControlPanel } from "./FanControlPanel";

export function FanControlPopover() {
  const open = fanPanelOpen.value;
  const panelRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const body = document.body;
    const alreadyModal = Boolean(body?.classList?.contains?.("has-modal-open"));
    body?.classList?.add?.("has-modal-open");
    const active = document.activeElement;
    previousFocusRef.current = active && typeof (active as HTMLElement).focus === "function"
      ? (active as HTMLElement)
      : null;
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        fanPanelOpen.value = false;
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown);
      if (!alreadyModal && !hasOpenSheet.value) {
        body?.classList?.remove?.("has-modal-open");
      }
      const previous = previousFocusRef.current;
      if (previous?.isConnected && typeof previous.focus === "function") {
        previous.focus({ preventScroll: true });
      }
      previousFocusRef.current = null;
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div
      class="fan-popover-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          fanPanelOpen.value = false;
        }
      }}
    >
      <section
        ref={panelRef}
        class="fan-popover"
        role="dialog"
        aria-modal="true"
        aria-label="应援灯控台"
      >
        <header class="fan-popover-head">
          <h2>应援灯控台</h2>
          <button
            type="button"
            class="btn sheet-close fan-popover-close"
            aria-label="关闭应援灯控台"
            onClick={() => {
              fanPanelOpen.value = false;
            }}
          >
            ×
          </button>
        </header>
        <FanControlPanel variant="popover" />
      </section>
    </div>
  );
}
