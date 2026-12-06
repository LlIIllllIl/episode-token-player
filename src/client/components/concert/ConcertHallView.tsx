import { useEffect } from "preact/hooks";
import { KeyRound, Sparkles } from "lucide-preact";
import "../../styles/concert.css";
import { BADGE_DEFINITIONS } from "../../config/fanContent";
import { BlindBoxIcon, LightstickIcon } from "../icons";
import { unlockedBadgeIds } from "../../stores/journal";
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
import { BlindBoxGachaMachine } from "./BlindBoxGachaMachine";
import { PhotocardBinder } from "./PhotocardBinder";

export function ConcertHallView() {
  const tab = concertTab.value;
  const unlockedCount = unlockedBadgeIds.value.length;

  useEffect(() => {
    tickMilestones();
    ensureWatchlistLoaded();
  }, []);

  return (
    <div class="view-container concert-view">
      <header class="concert-head">
        <h1 class="type-title-lg">超话演唱会企划馆</h1>
        <button
          type="button"
          class="concert-vault-btn"
          onClick={openVault}
          aria-label={`打开星章金库，已点亮 ${unlockedCount} / ${BADGE_DEFINITIONS.length} 枚`}
        >
          <KeyRound size={15} strokeWidth={1.6} aria-hidden="true" />
          <span>金库</span>
          <span class="concert-vault-count numeric" aria-hidden="true">
            {unlockedCount}/{BADGE_DEFINITIONS.length}
          </span>
        </button>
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
          <LightstickIcon size={16} strokeWidth={1.5} aria-hidden="true" />
          演唱会现场
        </button>
        <button
          type="button"
          role="tab"
          id="concert-tab-gacha"
          aria-selected={tab === "gacha" ? "true" : "false"}
          aria-controls="concert-panel-gacha"
          class={`concert-tab${tab === "gacha" ? " is-active" : ""}`}
          onClick={() => setConcertTab("gacha")}
        >
          <BlindBoxIcon size={16} strokeWidth={1.6} aria-hidden="true" />
          盲盒小卡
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
          <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" />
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
        ) : tab === "gacha" ? (
          <div class="concert-gacha-grid">
            <BlindBoxGachaMachine />
            <PhotocardBinder />
          </div>
        ) : (
          <div class="concert-arcade-grid">
            <DailyOracleCard />
            <LyricChallengeGame />
          </div>
        )}
      </section>

      <LedBannerFullscreen />
    </div>
  );
}
