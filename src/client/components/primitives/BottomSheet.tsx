import type { ComponentChildren } from "preact";
import { signal } from "@preact/signals";
import { useEffect, useId, useRef, useState } from "preact/hooks";

let openSheetCount = 0;
let savedBodyOverflow = "";
// 模块级浮层栈：Escape 只关闭栈顶，避免票根预览关闭时穿透到底层片单抽屉。
const openSheetStack: symbol[] = [];

export const hasOpenSheet = signal(false);

function lockBodyScroll(): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }
  if (openSheetCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.body?.classList?.add?.("has-modal-open");
    hasOpenSheet.value = true;
  }
  openSheetCount += 1;
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    openSheetCount = Math.max(0, openSheetCount - 1);
    if (openSheetCount === 0) {
      document.body.style.overflow = savedBodyOverflow;
      document.body?.classList?.remove?.("has-modal-open");
      hasOpenSheet.value = false;
    }
  };
}

export interface BottomSheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  accent?: "pink" | "green" | "purple";
  size?: "md" | "lg";
  id?: string;
  children: ComponentChildren;
}

export function BottomSheet({
  open,
  title,
  onClose,
  accent = "pink",
  size = "md",
  id,
  children,
}: BottomSheetProps) {
  const headingId = useId();
  const sheetIdRef = useRef<symbol>(Symbol("sheet"));
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef<number>(0);
  const dragDeltaRef = useRef<number>(0);
  const panelRef = useRef<HTMLElement | null>(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [snapping, setSnapping] = useState(false);

  useEffect(() => {
    if (!open) {
      dragStartYRef.current = null;
      dragDeltaRef.current = 0;
      setDragY(0);
      setDragging(false);
      setSnapping(false);
      return undefined;
    }

    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = lockBodyScroll();
    const sheetId = sheetIdRef.current;
    openSheetStack.push(sheetId);

    const frame = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus({ preventScroll: true });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (openSheetStack[openSheetStack.length - 1] !== sheetId) {
        return;
      }
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      const panel = panelRef.current;
      if (!panel || typeof panel.querySelectorAll !== "function") {
        return;
      }
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) {
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = typeof panel.contains === "function"
        ? panel.contains(active)
        : Boolean(active && focusables.includes(active));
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
      const stackIndex = openSheetStack.lastIndexOf(sheetId);
      if (stackIndex >= 0) {
        openSheetStack.splice(stackIndex, 1);
      }
      unlock();
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0 && event.pointerType === "mouse") {
      return;
    }
    dragStartYRef.current = event.clientY;
    dragStartTimeRef.current = Date.now();
    dragDeltaRef.current = 0;
    setDragging(true);
    setSnapping(false);
    setDragY(0);
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointer events without active pointer id.
    }
  };

  const handlePointerMove = (event: PointerEvent) => {
    if (dragStartYRef.current === null) {
      return;
    }
    const delta = Math.max(0, event.clientY - dragStartYRef.current);
    dragDeltaRef.current = delta;
    setDragY(delta);
  };

  const finishDrag = () => {
    if (dragStartYRef.current === null && !dragging) {
      return;
    }
    const finalDelta = Math.max(dragDeltaRef.current, dragY);
    const elapsedMs = Math.max(1, Date.now() - dragStartTimeRef.current);
    const velocity = finalDelta / elapsedMs;
    dragStartYRef.current = null;
    dragDeltaRef.current = 0;
    setDragging(false);
    if (finalDelta > 80 || (finalDelta > 32 && velocity > 0.45)) {
      setDragY(0);
      onClose();
      return;
    }
    setSnapping(true);
    setDragY(0);
  };

  const panelClass = [
    "sheet-panel",
    dragging ? "is-dragging" : "",
    snapping ? "is-snapping" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      id={id}
      class="sheet-backdrop"
      style={dragY > 0 ? { backgroundColor: `rgba(41, 31, 41, ${Math.max(0.18, 0.52 - dragY / 500)})` } : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        ref={panelRef}
        class={panelClass}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        data-accent={accent}
        data-size={size}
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
        <header class="sheet-head">
          <h2 id={headingId}>{title}</h2>
          <button
            ref={closeButtonRef}
            type="button"
            class="btn sheet-close"
            aria-label={`关闭${title}`}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div class="sheet-body">{children}</div>
      </section>
    </div>
  );
}
