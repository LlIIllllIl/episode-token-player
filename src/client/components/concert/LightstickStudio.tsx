import { Maximize2, Sparkles } from "lucide-preact";
import {
  lightstickMode,
  lightstickPulse,
  openLedBanner,
  setLightstickMode,
  tapLightstick,
} from "../../stores/concert";
import { journalState } from "../../stores/journal";
import { primaryIdol } from "../../stores/idols";
import { Button } from "../primitives/Button";
import type { LightstickMode } from "../../types";

const MODES: Array<{ id: LightstickMode; label: string; hint: string; colorA: string; colorB: string }> = [
  { id: "volt", label: "十万伏特 · 粉金脉冲", hint: "粉金节奏脉冲", colorA: "#FF4D97", colorB: "#FFD166" },
  { id: "sanctuary", label: "圣所 · 星海呼吸", hint: "紫蓝长呼吸", colorA: "#9D6BFF", colorB: "#7DD3FC" },
  { id: "duo", label: "粉紫双海 · 应援浪潮", hint: "双担交错波浪", colorA: "#F05A97", colorB: "#A682F5" },
  { id: "tap", label: "自由打拍 · Tap Tempo", hint: "连点即按你的 BPM 闪烁", colorA: "#E8C988", colorB: "#F7E2B2" },
];

export function LightstickStudio() {
  const mode = lightstickMode.value;
  const pulse = lightstickPulse.value;
  const heat = journalState.value.heat;
  const active = MODES.find((entry) => entry.id === mode) || MODES[0];
  const slogan = primaryIdol.value.supportSlogans[0] || "星光不负赶路人";

  return (
    <section class="concert-module lightstick-module" aria-labelledby="lightstick-title">
      <div class="section-head">
        <div>
          <p class="eyebrow">LIGHTSTICK STUDIO</p>
          <h2 id="lightstick-title">虚拟应援荧光棒</h2>
        </div>
        <span class="state-chip numeric">热力 {heat}</span>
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
          <small>{mode === "tap" ? `当前已累计 ${heat} 次星海热力` : active.hint}</small>
        </span>
      </button>

      <div class="lightstick-actions">
        <p>每次轻点都会累积星光应援热力；满 30 次点亮「星海点灯人」星章。</p>
        <Button variant="foil" size="sm" onClick={() => openLedBanner(slogan)}>
          <Maximize2 size={15} strokeWidth={1.5} aria-hidden="true" />
          展开全屏应援灯牌
        </Button>
      </div>
    </section>
  );
}
