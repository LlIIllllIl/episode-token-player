import { createPortal } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Maximize2, RotateCw, X } from "lucide-preact";
import { acquireScrollLock } from "../../services/scrollLock";
import { enabledIdols } from "../../stores/idols";
import {
  closeLedBanner,
  ledBannerSlogansForIdols,
  ledColor,
  ledOpen,
  ledRotated,
  ledSpeed,
  ledText,
  setLedRotation,
} from "../../stores/concert";
import type { LedColor, LedSpeed } from "../../stores/concert";

const COLORS: Array<{ id: LedColor; label: string }> = [
  { id: "pink", label: "玫瑰粉" },
  { id: "purple", label: "星海紫" },
  { id: "gold", label: "香槟金" },
  { id: "gradient", label: "粉紫渐变" },
];

const SPEEDS: Array<{ id: LedSpeed; label: string }> = [
  { id: "slow", label: "慢" },
  { id: "normal", label: "中" },
  { id: "fast", label: "快" },
  { id: "still", label: "静止" },
];

const SPEED_SECONDS: Record<LedSpeed, number> = {
  slow: 14,
  normal: 9,
  fast: 6,
  still: 0,
};

export function LedBannerFullscreen() {
  const open = ledOpen.value;
  const text = ledText.value;
  const color = ledColor.value;
  const speed = ledSpeed.value;
  const rotated = ledRotated.value;
  const [controlsVisible, setControlsVisible] = useState(true);
  const slogans = ledBannerSlogansForIdols(enabledIdols.value);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    setControlsVisible(true);
    const unlock = acquireScrollLock();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeLedBanner();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      unlock();
    };
  }, [open]);

  useEffect(() => () => {
    if (ledOpen.value) {
      closeLedBanner();
    }
  }, []);

  if (!open) {
    return null;
  }

  const duration = SPEED_SECONDS[speed];
  const layer = (
    <div
      class={`led-fullscreen is-${color}${rotated ? " is-rotated" : ""}${speed === "still" ? " is-still" : ""}${controlsVisible ? " has-controls" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="全屏应援灯牌"
      style={{ "--led-duration": `${duration}s` } as Record<string, string>}
    >
      <button
        type="button"
        class="led-stage-toggle"
        aria-label={controlsVisible ? "隐藏灯牌控制浮条" : "显示灯牌控制浮条"}
        onClick={() => setControlsVisible((current) => !current)}
      >
        <span class="led-dot-grid" aria-hidden="true" />
        <span class="led-marquee" aria-label={text || "星光应援"}>
          <span>{text || "星光应援"}</span>
          <span aria-hidden="true">{text || "星光应援"}</span>
          <span aria-hidden="true">{text || "星光应援"}</span>
        </span>
      </button>

      {controlsVisible ? (
        <section class="led-controls" aria-label="灯牌控制台">
          <div class="led-controls-head">
            <span class="led-controls-title">
              <Maximize2 size={15} strokeWidth={1.5} aria-hidden="true" />
              全屏应援灯牌
            </span>
            <button type="button" class="led-exit" aria-label="退出全屏灯牌" onClick={closeLedBanner}>
              <X size={17} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <label class="led-text-field">
            <span class="visually-hidden">灯牌文字</span>
            <input
              type="text"
              maxLength={24}
              value={text}
              placeholder="输入应援文字"
              onInput={(event) => {
                ledText.value = (event.currentTarget as HTMLInputElement).value.slice(0, 24);
              }}
            />
          </label>

          {slogans.length > 0 ? (
            <div class="led-slogan-row" role="group" aria-label="预置应援口号">
              {slogans.map((item) => (
                <button
                  key={`${item.idolId}-${item.text}`}
                  type="button"
                  class={`led-slogan-chip${text === item.text ? " is-active" : ""}`}
                  onClick={() => { ledText.value = item.text; }}
                >
                  <span
                    class="led-slogan-dot"
                    style={{ background: item.accentColor }}
                    aria-hidden="true"
                  />
                  <span>{item.text}</span>
                </button>
              ))}
            </div>
          ) : null}

          <div class="led-option-row">
            <span class="led-option-label">颜色</span>
            <div class="led-option-group" role="group" aria-label="灯牌颜色">
              {COLORS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  class={`led-color-chip is-${entry.id}${color === entry.id ? " is-active" : ""}`}
                  aria-pressed={color === entry.id ? "true" : "false"}
                  onClick={() => { ledColor.value = entry.id; }}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </div>

          <div class="led-option-row">
            <span class="led-option-label">滚动</span>
            <div class="led-option-group" role="group" aria-label="灯牌滚动速度">
              {SPEEDS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  class={`led-speed-chip${speed === entry.id ? " is-active" : ""}`}
                  aria-pressed={speed === entry.id ? "true" : "false"}
                  onClick={() => { ledSpeed.value = entry.id; }}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            class="led-rotate-btn"
            aria-pressed={rotated ? "true" : "false"}
            onClick={() => setLedRotation(!rotated)}
          >
            <RotateCw size={16} strokeWidth={1.5} aria-hidden="true" />
            {rotated ? "恢复方向" : "旋转 90°"}
          </button>
        </section>
      ) : null}
    </div>
  );

  return typeof document === "undefined" ? layer : createPortal(layer, document.body);
}
