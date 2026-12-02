import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { effectsEnabled, quietMode } from "../../stores/era";

export interface FoilCardProps {
  children: ComponentChildren;
  class?: string;
  disabled?: boolean;
  label?: string;
}

const MAX_TILT = 8;

export function FoilCard({
  children,
  class: className,
  disabled = false,
  label,
}: FoilCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef(0);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => () => {
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
    }
  }, []);

  const interactive = !disabled && effectsEnabled.value && !quietMode.value;

  const reset = () => {
    const card = cardRef.current;
    if (!card) {
      return;
    }
    pointerRef.current = null;
    card.style.setProperty("--tilt-x", "0deg");
    card.style.setProperty("--tilt-y", "0deg");
    card.style.setProperty("--foil-x", "50%");
    card.style.setProperty("--foil-y", "30%");
  };

  const applyPointer = () => {
    frameRef.current = 0;
    const card = cardRef.current;
    const pointer = pointerRef.current;
    if (!card || !pointer) {
      return;
    }
    const rect = card.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return;
    }
    const x = Math.min(1, Math.max(0, (pointer.x - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (pointer.y - rect.top) / rect.height));
    card.style.setProperty("--tilt-y", `${((x - 0.5) * 2 * MAX_TILT).toFixed(2)}deg`);
    card.style.setProperty("--tilt-x", `${((0.5 - y) * 2 * MAX_TILT).toFixed(2)}deg`);
    card.style.setProperty("--foil-x", `${(x * 100).toFixed(1)}%`);
    card.style.setProperty("--foil-y", `${(y * 100).toFixed(1)}%`);
  };

  return (
    <div
      ref={cardRef}
      class={`foil-card ${interactive ? "is-interactive" : ""} ${className || ""}`.trim()}
      aria-label={label}
      onPointerMove={(event) => {
        if (!interactive) {
          return;
        }
        pointerRef.current = { x: event.clientX, y: event.clientY };
        if (!frameRef.current) {
          frameRef.current = requestAnimationFrame(applyPointer);
        }
      }}
      onPointerLeave={reset}
      onPointerCancel={reset}
      onPointerUp={reset}
    >
      <div class="foil-card-inner">{children}</div>
      <span class="foil-card-sheen" aria-hidden="true" />
    </div>
  );
}
