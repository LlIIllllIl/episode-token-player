import { useEffect, useRef, useState } from "preact/hooks";
import { isMobile } from "../../stores/viewport";
import { BottomSheet } from "./BottomSheet";

export interface ActionMenuItem {
  label: string;
  disabled?: boolean;
  onSelect: () => void | Promise<void>;
}

export interface ActionMenuProps {
  open: boolean;
  title: string;
  x: number;
  y: number;
  items: ActionMenuItem[];
  onClose: () => void;
}

export function ActionMenu({ open, title, x, y, items, onClose }: ActionMenuProps) {
  const mobile = isMobile.value;
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState({ left: x, top: y });

  useEffect(() => {
    if (!open || mobile) {
      return undefined;
    }

    const place = () => {
      const el = menuRef.current;
      const width = el?.offsetWidth || 196;
      const height = el?.offsetHeight || 110;
      const clampedLeft = Math.max(8, Math.min(x, window.innerWidth - width - 8));
      const clampedTop = Math.max(8, Math.min(y, window.innerHeight - height - 8));
      setPosition({ left: clampedLeft, top: clampedTop });
    };

    const frame = window.requestAnimationFrame(place);

    const handlePointerDown = (event: PointerEvent) => {
      if (menuRef.current && event.target instanceof Node && !menuRef.current.contains(event.target)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    const handleDismiss = () => onClose();

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleDismiss, true);
    window.addEventListener("resize", handleDismiss);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleDismiss, true);
      window.removeEventListener("resize", handleDismiss);
    };
  }, [open, mobile, x, y, onClose]);

  if (!open) {
    return null;
  }

  const triggerItem = async (item: ActionMenuItem) => {
    if (item.disabled) {
      return;
    }
    onClose();
    await item.onSelect();
  };

  if (mobile) {
    return (
      <BottomSheet open={open} title={title} onClose={onClose} accent="purple">
        <div class="sheet-action-list">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              class="btn btn-ghost sheet-action-button"
              disabled={item.disabled}
              onClick={() => void triggerItem(item)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </BottomSheet>
    );
  }

  return (
    <div
      ref={menuRef}
      class="context-menu-floating"
      role="menu"
      aria-label={title}
      style={{ left: `${position.left}px`, top: `${position.top}px` }}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          class="context-menu-action"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => void triggerItem(item)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
