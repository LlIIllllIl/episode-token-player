import { StarlightMark } from "../icons";

export function BootGateView() {
  return (
    <div class="boot-screen" role="status" aria-live="polite">
      <span class="boot-emblem">
        <StarlightMark size={34} />
      </span>
      <p class="eyebrow boot-eyebrow">SANCTUARY</p>
      <p class="type-title-md">正在核对通行暗号</p>
      <span class="spinner" aria-hidden="true" />
    </div>
  );
}
