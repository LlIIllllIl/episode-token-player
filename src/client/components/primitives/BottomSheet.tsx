import { createPortal } from "preact";
import type { ComponentChildren } from "preact";
import { signal } from "@preact/signals";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { X } from "lucide-preact";
import { acquireScrollLock } from "../../services/scrollLock";

export const hasOpenSheet = signal(false);
const openSheetStack: symbol[] = [];

export type SheetTier = "sheet" | "modal" | "nested" | "confirm";

export interface BottomSheetProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  tier?: SheetTier;
  tall?: boolean;
  id?: string;
  class?: string;
  children: ComponentChildren;
  footer?: ComponentChildren;
  closeLabel?: string;
}

export function BottomSheet({
  open,
  title,
  subtitle,
  onClose,
  tier = "sheet",
  tall = false,
  id,
  class: className,
  children,
  footer,
  closeLabel,
}: BottomSheetProps) {
  const titleId = useId();
  const subtitleId = useId();
  const panelRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const sheetKeyRef = useRef<symbol>(Symbol("bottom-sheet"));
  const onCloseRef = useRef(onClose);
  const dragStartRef = useRef<{ y: number; at: number } | null>(null);
  const dragDeltaRef = useRef(0);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      dragStartRef.current = null;
      dragDeltaRef.current = 0;
      setDragY(0);
      setDragging(false);
      return undefined;
    }

    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const unlock = acquireScrollLock();
    const sheetKey = sheetKeyRef.current;
    openSheetStack.push(sheetKey);
    hasOpenSheet.value = true;

    const frame = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus({ preventScroll: true });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (openSheetStack[openSheetStack.length - 1] !== sheetKey) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current();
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
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null || element === document.activeElement);
      if (focusables.length === 0) {
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = Boolean(active && panel.contains(active));
      if (event.shiftKey) {
        if (active === first || !inside) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (active === last || !inside) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown);
      const stackIndex = openSheetStack.lastIndexOf(sheetKey);
      if (stackIndex >= 0) {
        openSheetStack.splice(stackIndex, 1);
      }
      hasOpenSheet.value = openSheetStack.length > 0;
      unlock();
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    dragStartRef.current = { y: event.clientY, at: Date.now() };
    dragDeltaRef.current = 0;
    setDragging(true);
    setDragY(0);
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      // 合成事件可能没有活动 pointerId。
    }
  };

  const handlePointerMove = (event: PointerEvent) => {
    if (!dragStartRef.current) {
      return;
    }
    const delta = Math.max(0, event.clientY - dragStartRef.current.y);
    dragDeltaRef.current = delta;
    setDragY(delta);
  };

  const finishDrag = () => {
    if (!dragStartRef.current) {
      return;
    }
    const delta = Math.max(dragDeltaRef.current, dragY);
    const elapsed = Math.max(1, Date.now() - dragStartRef.current.at);
    const velocity = delta / elapsed;
    dragStartRef.current = null;
    dragDeltaRef.current = 0;
    setDragging(false);
    if (delta > 92 || (delta > 36 && velocity > 0.5)) {
      setDragY(0);
      onCloseRef.current();
      return;
    }
    setDragY(0);
  };

  const layerClass = [
    "sheet-layer",
    tier === "modal" ? "is-modal" : "",
    tier === "nested" ? "is-nested" : "",
    tier === "confirm" ? "is-confirm" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const panelClass = [
    "bottom-sheet",
    tall ? "is-tall" : "",
    dragging ? "is-dragging" : "",
    className || "",
  ]
    .filter(Boolean)
    .join(" ");

  const cleanSubtitle = typeof subtitle === "string" ? subtitle.trim() : "";

  const layer = (
    <div id={id} class={layerClass}>
      <div
        class="sheet-scrim"
        onClick={() => onCloseRef.current()}
        aria-hidden="true"
      />
      <section
        ref={panelRef}
        class={panelClass}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={cleanSubtitle ? subtitleId : undefined}
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
      >
        <div
          class="sheet-handle-area"
          aria-hidden="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        >
          <span class="sheet-handle" />
        </div>
        <header class={`sheet-head${cleanSubtitle ? "" : " is-single"}`}>
          {cleanSubtitle ? (
            <div class="sheet-head-copy">
              <h2 id={titleId} class="sheet-title">{title}</h2>
              <p id={subtitleId} class="sheet-subtitle">{cleanSubtitle}</p>
            </div>
          ) : (
            <h2 id={titleId} class="sheet-title">{title}</h2>
          )}
          <button
            ref={closeButtonRef}
            type="button"
            class="icon-btn is-bordered"
            aria-label={closeLabel || `关闭${title}`}
            onClick={() => onCloseRef.current()}
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>
        <div class="sheet-body">{children}</div>
        {footer ? <footer class="sheet-footer">{footer}</footer> : null}
      </section>
    </div>
  );

  // 浮层必须脱离可能带 transform 的视图容器，否则 fixed 会以该祖先为包含块，
  // 在列表内触发长按菜单时会被裁进滚动区域。
  return typeof document === "undefined" ? layer : createPortal(layer, document.body);
}
