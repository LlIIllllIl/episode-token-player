import { Flame, Maximize2, Sparkles } from "lucide-preact";
import {
  defaultLedSloganForMode,
  lightstickMode,
  lightstickPulse,
  openLedBanner,
  setLightstickMode,
  tapLightstick,
} from "../../stores/concert";
import { journalState } from "../../stores/journal";
import { enabledIdols } from "../../stores/idols";
import { Button } from "../primitives/Button";
import type { LightstickMode } from "../../types";

const HEAT_GOAL = 30;

const MODES: Array<{ id: LightstickMode; label: string; hint: string; colorA: string; colorB: string }> = [
  { id: "volt", label: "十万伏特", hint: "粉金脉冲", colorA: "#FF4D97", colorB: "#FFD166" },
  { id: "sanctuary", label: "圣所星海", hint: "紫蓝呼吸", colorA: "#9D6BFF", colorB: "#7DD3FC" },
  { id: "duo", label: "粉紫双海", hint: "双担浪潮", colorA: "#F05A97", colorB: "#A682F5" },
  { id: "tap", label: "自由打拍", hint: "连点定节拍", colorA: "#E8C988", colorB: "#F7E2B2" },
];

export function LightstickStudio() {
  const mode = lightstickMode.value;
  const pulse = lightstickPulse.value;
  const heat = journalState.value.heat;
  const active = MODES.find((entry) => entry.id === mode) || MODES[0];
  const slogan = defaultLedSloganForMode(mode, enabledIdols.value);
  const heatLit = heat >= HEAT_GOAL;
  const heatPercent = Math.min(100, Math.round((heat / HEAT_GOAL) * 100));

  return (
    <section class="concert-module lightstick-module" aria-labelledby="lightstick-title">
      <div class="section-head">
        <h2 id="lightstick-title">应援荧光棒</h2>
        <span
          class={`lightstick-heat numeric${heatLit ? " is-lit" : ""}`}
          aria-label={heatLit ? `应援热力 ${heat}，已点亮星海点灯人` : `应援热力 ${heat} / ${HEAT_GOAL}，满 ${HEAT_GOAL} 点亮星海点灯人星章`}
        >
          <Flame size={13} strokeWidth={1.6} aria-hidden="true" />
          <span>{heatLit ? heat : `${heat}/${HEAT_GOAL}`}</span>
          {!heatLit ? (
            <span class="lightstick-heat-bar" aria-hidden="true">
              <i style={{ width: `${heatPercent}%` }} />
            </span>
          ) : null}
        </span>
      </div>

      <div class="lightstick-mode-rail" role="group" aria-label="荧光棒灯海模式">
        {MODES.map((entry) => (
          <button
            key={entry.id}
            type="button"
            class={`lightstick-mode-chip${mode === entry.id ? " is-active" : ""}`}
            aria-pressed={mode === entry.id ? "true" : "false"}
            style={{ "--mode-a": entry.colorA, "--mode-b": entry.colorB } as Record<string, string>}
            onClick={() => setLightstickMode(entry.id)}
          >
            <span class="lightstick-mode-dot" aria-hidden="true" />
            {entry.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        class={`lightstick-stage is-${mode}`}
        style={{ "--mode-a": active.colorA, "--mode-b": active.colorB } as Record<string, string>}
        aria-label={`点亮荧光棒，当前模式：${active.label}`}
        onClick={tapLightstick}
      >
        <span class="lightstick-halo" aria-hidden="true" />
        <span class="lightstick-rod" aria-hidden="true">
          <span class="lightstick-core" />
          <span class="lightstick-star">
            <Sparkles size={20} strokeWidth={1.4} />
          </span>
        </span>
        <span key={pulse} class="lightstick-ripple" aria-hidden="true" />
        <span class="lightstick-tap-copy">
          <strong>轻点应援</strong>
          <small>{active.hint}</small>
        </span>
      </button>

      <div class="lightstick-actions">
        <Button variant="foil" block onClick={() => openLedBanner(slogan)}>
          <Maximize2 size={15} strokeWidth={1.5} aria-hidden="true" />
          全屏应援灯牌
        </Button>
      </div>
    </section>
  );
}
