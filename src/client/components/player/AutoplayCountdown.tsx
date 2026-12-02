import { useEffect, useState } from "preact/hooks";
import { getCompanionNextEpisode } from "../../features/companion";
import { companionDuty } from "../../stores/companion";
import { dutyMascot, fanTheme } from "../../stores/fan";
import {
  autoplayCountdown,
  cancelAutoplayCountdown,
  confirmAutoplayNext,
} from "../../stores/player";

const RADIUS = 20;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function AutoplayCountdown() {
  const countdown = autoplayCountdown.value;
  const [remaining, setRemaining] = useState<number>(countdown?.duration || 5);

  useEffect(() => {
    if (!countdown) {
      return undefined;
    }

    const totalMs = countdown.duration * 1000;
    const startAt = Date.now();
    setRemaining(countdown.duration);

    const timer = window.setInterval(() => {
      const elapsedMs = Date.now() - startAt;
      const nextRemaining = Math.max(0, (totalMs - elapsedMs) / 1000);
      setRemaining(nextRemaining);
      if (nextRemaining <= 0) {
        window.clearInterval(timer);
        confirmAutoplayNext();
      }
    }, 100);

    return () => {
      window.clearInterval(timer);
    };
  }, [countdown]);

  if (!countdown) {
    return null;
  }

  const ratio = Math.max(0, Math.min(1, remaining / countdown.duration));
  const strokeDashoffset = CIRCUMFERENCE * (1 - ratio);

  return (
    <div class="autoplay-countdown" role="status" aria-live="polite">
      <div class="autoplay-countdown-content">
        <div class="autoplay-countdown-ring" aria-hidden="true">
          <svg viewBox="0 0 48 48">
            <circle class="autoplay-countdown-ring-bg" cx="24" cy="24" r={RADIUS} />
            <circle
              class="autoplay-countdown-ring-progress"
              cx="24"
              cy="24"
              r={RADIUS}
              stroke-dasharray={CIRCUMFERENCE}
              stroke-dashoffset={strokeDashoffset}
            />
          </svg>
          <span class="autoplay-countdown-number">{Math.ceil(remaining)}</span>
        </div>

        <div class="autoplay-countdown-message">
          <span class="autoplay-countdown-companion">
            {getCompanionNextEpisode(fanTheme.value, dutyMascot.value, companionDuty.value)}
          </span>
          <p>{`${Math.ceil(remaining)} 秒后播放：${countdown.nextTitle}`}</p>
          <div class="autoplay-countdown-actions">
            <button
              type="button"
              class="autoplay-countdown-play"
              onClick={confirmAutoplayNext}
            >
              立即播放
            </button>
            <button
              type="button"
              class="autoplay-countdown-cancel"
              onClick={cancelAutoplayCountdown}
            >
              取消
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
