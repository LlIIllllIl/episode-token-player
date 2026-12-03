import { createPortal } from "preact";
import { useEffect, useId, useRef } from "preact/hooks";
import { Sparkles, X } from "lucide-preact";
import { acquireScrollLock } from "../../services/scrollLock";
import { announcement, dismissAnnouncement } from "../../stores/auth";
import { StarlightMark } from "../icons";
import { Button } from "../primitives/Button";

export function UpdateAnnouncementModal() {
  const current = announcement.value;
  const titleId = useId();
  const summaryId = useId();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!current) {
      return undefined;
    }
    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const unlock = acquireScrollLock();
    const frame = requestAnimationFrame(() => {
      closeButtonRef.current?.focus({ preventScroll: true });
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        dismissAnnouncement();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      const panel = panelRef.current;
      if (!panel) {
        return;
      }
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (focusables.length === 0) {
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (active === first || !active || !panel.contains(active)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (active === last || !active || !panel.contains(active)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown, true);
      unlock();
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [current]);

  if (!current) {
    return null;
  }

  const layer = (
    <div class="modal-layer is-announcement">
      <div
        class="sheet-scrim"
        aria-hidden="true"
        onClick={() => dismissAnnouncement()}
      />
      <section
        ref={panelRef}
        class="announcement-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={summaryId}
      >
        <button
          ref={closeButtonRef}
          type="button"
          class="icon-btn announcement-close"
          aria-label="关闭更新公告"
          onClick={() => dismissAnnouncement()}
        >
          <X size={18} strokeWidth={1.5} aria-hidden="true" />
        </button>

        <div class="announcement-emblem">
          <StarlightMark size={22} />
        </div>
        <p class="eyebrow announcement-label">{current.label || "星光放映室 · 更新"}</p>
        <h2 id={titleId} class="announcement-title">{current.title}</h2>
        <p id={summaryId} class="announcement-summary">{current.summary}</p>

        {current.items.length > 0 ? (
          <ul class="announcement-list">
            {current.items.map((item, index) => (
              <li key={`${index}-${item.slice(0, 12)}`}>
                <Sparkles size={14} strokeWidth={1.5} aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : null}

        <Button variant="primary" block onClick={() => dismissAnnouncement()}>
          知道了 · 入场
        </Button>
        <p class="announcement-footnote">本设备只会再看到一次这条星光来信。</p>
      </section>
    </div>
  );

  // 与抽屉、灯箱、Toast 共用 document.body 根层叠上下文，避免被 .app-shell 隔离。
  return typeof document === "undefined" ? layer : createPortal(layer, document.body);
}
