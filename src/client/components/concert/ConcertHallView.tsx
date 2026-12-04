import { useEffect } from "preact/hooks";
import { ChevronRight, KeyRound, Sparkles } from "lucide-preact";
import "../../styles/concert.css";
import { LightstickIcon } from "../icons";
import {
  concertTab,
  ensureWatchlistLoaded,
  openVault,
  setConcertTab,
  tickMilestones,
} from "../../stores/concert";
import { MilestoneCountdown } from "./MilestoneCountdown";
import { LightstickStudio } from "./LightstickStudio";
import { LedBannerFullscreen } from "./LedBannerFullscreen";
import { ConcertTicketForge } from "./ConcertTicketForge";
import { DailyOracleCard } from "./DailyOracleCard";
import { LyricChallengeGame } from "./LyricChallengeGame";

export function ConcertHallView() {
  const tab = concertTab.value;

  useEffect(() => {
    tickMilestones();
    ensureWatchlistLoaded();
  }, []);

  return (
    <div class="view-container concert-view">
      <header class="concert-head">
        <p class="eyebrow">STARLIGHT CONCERT HALL · 0917 × 0327</p>
        <div class="concert-title-row">
          <h1 class="type-title-lg">超话演唱会企划馆</h1>
          <span class="badge is-foil">
            <Sparkles size={11} strokeWidth={1.5} aria-hidden="true" />
            THE VAULT
          </span>
        </div>
        <p class="concert-sub">
          荧光棒、3D 烫金电子票、全屏星海灯牌与每日星光签，把线上演唱会搬进手机。
        </p>
      </header>

      <div class="concert-tabs" role="tablist" aria-label="企划馆分区">
        <button
          type="button"
          role="tab"
          id="concert-tab-live"
          aria-selected={tab === "live" ? "true" : "false"}
          aria-controls="concert-panel-live"
          class={`concert-tab${tab === "live" ? " is-active" : ""}`}
          onClick={() => setConcertTab("live")}
        >
          <LightstickIcon size={17} strokeWidth={1.5} aria-hidden="true" />
          演唱会现场
        </button>
        <button
          type="button"
          role="tab"
          id="concert-tab-arcade"
          aria-selected={tab === "arcade" ? "true" : "false"}
          aria-controls="concert-panel-arcade"
          class={`concert-tab${tab === "arcade" ? " is-active" : ""}`}
          onClick={() => setConcertTab("arcade")}
        >
          <Sparkles size={17} strokeWidth={1.5} aria-hidden="true" />
          星光游乐厅
        </button>
      </div>

      <section
        id={`concert-panel-${tab}`}
        class="concert-panel"
        role="tabpanel"
        aria-labelledby={`concert-tab-${tab}`}
      >
        {tab === "live" ? (
          <div class="concert-live-grid">
            <MilestoneCountdown />
            <LightstickStudio />
            <ConcertTicketForge />
          </div>
        ) : (
          <div class="concert-arcade-grid">
            <DailyOracleCard />
            <LyricChallengeGame />
          </div>
        )}
      </section>

      <button type="button" class="concert-vault-entry" onClick={openVault}>
        <span class="concert-vault-icon" aria-hidden="true">
          <KeyRound size={22} strokeWidth={1.4} />
        </span>
        <span class="concert-vault-copy">
          <small>THE VAULT · 秘密金库</small>
          <strong>查看 12 枚星光星章与限定密信</strong>
        </span>
        <ChevronRight size={18} strokeWidth={1.5} aria-hidden="true" />
      </button>

      <LedBannerFullscreen />
    </div>
  );
}
