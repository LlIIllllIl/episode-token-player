import { useEffect } from "preact/hooks";
import { MoonStar, Search, Sparkles } from "lucide-preact";
import {
  currentOracle,
  drawOracle,
  isOracleDrawn,
  oracleFlipped,
  searchFromConcert,
} from "../../stores/concert";

export function DailyOracleCard() {
  const oracle = currentOracle.value;
  const flipped = oracleFlipped.value;

  useEffect(() => {
    oracleFlipped.value = isOracleDrawn.value;
  }, []);

  return (
    <section class="concert-module oracle-module" aria-labelledby="oracle-title">
      <div class="section-head">
        <div>
          <p class="eyebrow">DAILY STARLIGHT ORACLE</p>
          <h2 id="oracle-title">每日星光应援签</h2>
        </div>
        <span class="state-chip">{isOracleDrawn.value ? "今日已抽" : "一日一签"}</span>
      </div>

      <div class={`oracle-card${flipped ? " is-flipped" : ""}`}>
        <div class="oracle-card-inner">
          <div class="oracle-face is-back" aria-hidden={flipped ? "true" : undefined}>
            <span class="oracle-corner is-tl" aria-hidden="true" />
            <span class="oracle-corner is-tr" aria-hidden="true" />
            <span class="oracle-corner is-bl" aria-hidden="true" />
            <span class="oracle-corner is-br" aria-hidden="true" />
            <MoonStar size={38} strokeWidth={1.2} class="oracle-back-mark" aria-hidden="true" />
            <p class="oracle-back-eyebrow">STARLIGHT ORACLE</p>
            <strong class="oracle-back-title">今日星光签</strong>
            <p class="oracle-back-note">双宝把今天的运气折进了这张卡背。</p>
            <button
              type="button"
              class="oracle-draw-btn"
              disabled={flipped}
              onClick={() => drawOracle()}
            >
              <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" />
              翻开今日签文
            </button>
          </div>

          <div class="oracle-face is-front" aria-hidden={flipped ? undefined : "true"}>
            <div class="oracle-front-head">
              <span class={`oracle-level is-${oracle.level === "上上签" ? "best" : "good"}`}>{oracle.level}</span>
              <span class="oracle-lucky">幸运色 · {oracle.luckyColor}</span>
            </div>
            <p class="oracle-wish">{oracle.wish}</p>
            <div class="oracle-words">
              <p><span>素龙</span>{oracle.sulongWord}</p>
              <p><span>胖宝</span>{oracle.pangbaoWord}</p>
            </div>
            <p class="oracle-genre">今日宜看 · <strong>{oracle.genreKeyword}</strong></p>
            <button
              type="button"
              class="btn btn-foil btn-block"
              disabled={!flipped}
              onClick={() => searchFromConcert(oracle.genreKeyword)}
            >
              <Search size={16} strokeWidth={1.5} aria-hidden="true" />
              {oracle.actionLabel}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
