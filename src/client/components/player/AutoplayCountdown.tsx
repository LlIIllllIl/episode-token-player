import { useEffect, useState } from "preact/hooks";
import { Play, X } from "lucide-preact";
import {
  autoplayCountdown,
  cancelAutoplayCountdown,
  confirmAutoplayNext,
} from "../../stores/player";

const RADIUS = 19;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function AutoplayCountdown() {
  const countdown = autoplayCountdown.value;
  const [remaining, setRemaining] = useState(5);

  useEffect(() => {
    if (!countdown) {
      return undefined;
    }
    const tick = () => {
      setRemaining(Math.max(0, (countdown.expiresAt - Date.now()) / 1000));
    };
    tick();
    const timer = globalThis.setInterval(tick, 100);
    return () => globalThis.clearInterval(timer);
  }, [countdown]);

  if (!countdown) {
    return null;
  }

  const ratio = Math.max(0, Math.min(1, remaining / 5));
  const offset = CIRCUMFERENCE * (1 - ratio);

  return (
    <section class="autoplay-countdown" role="dialog" aria-label="自动连播">
      <div class="autoplay-card">
        <div class="autoplay-ring" aria-hidden="true">
          <svg viewBox="0 0 48 48">
            <circle class="autoplay-ring-bg" cx="24" cy="24" r={RADIUS} />
            <circle
              class="autoplay-ring-progress"
              cx="24"
              cy="24"
              r={RADIUS}
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={offset}
            />
          </svg>
          <span class="autoplay-number numeric">{Math.max(1, Math.ceil(remaining))}</span>
        </div>
        <div class="autoplay-copy">
          <p class="autoplay-eyebrow">UP NEXT · 自动连播</p>
          <strong>{countdown.nextTitle}</strong>
          <span>{Math.max(1, Math.ceil(remaining))} 秒后自动开场</span>
        </div>
        <div class="autoplay-actions">
          <button
            type="button"
            class="autoplay-btn is-primary"
            onClick={() => confirmAutoplayNext()}
          >
            <Play size={15} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
            立即播放
          </button>
          <button
            type="button"
            class="autoplay-btn is-ghost"
            aria-label="取消自动连播"
            onClick={() => cancelAutoplayCountdown()}
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
            取消
          </button>
        </div>
      </div>
    </section>
  );
}
