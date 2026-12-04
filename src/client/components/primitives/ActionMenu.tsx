import type { ComponentType } from "preact";
import { BottomSheet } from "./BottomSheet";

export interface ActionMenuItem {
  id: string;
  label: string;
  description?: string;
  Icon?: ComponentType<{ size?: number; strokeWidth?: number }>;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ActionMenuProps {
  open: boolean;
  title: string;
  subtitle?: string;
  items: ActionMenuItem[];
  onClose: () => void;
}

export function ActionMenu({ open, title, subtitle, items, onClose }: ActionMenuProps) {
  return (
    <BottomSheet
      open={open}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      tier="nested"
      class="action-menu-sheet"
    >
      <div class="action-menu" role="menu" aria-label={title}>
        {items.map((item) => {
          const Icon = item.Icon;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              class={`action-menu-item${item.danger ? " is-danger" : ""}`}
              disabled={item.disabled}
              onClick={() => {
                if (item.disabled) {
                  return;
                }
                onClose();
                item.onSelect();
              }}
            >
              {Icon ? (
                <span class="action-menu-icon" aria-hidden="true">
                  <Icon size={19} strokeWidth={1.5} />
                </span>
              ) : null}
              <span class="action-menu-copy">
                <strong>{item.label}</strong>
                {item.description ? <small>{item.description}</small> : null}
              </span>
            </button>
          );
        })}
      </div>
    </BottomSheet>
  );
}
