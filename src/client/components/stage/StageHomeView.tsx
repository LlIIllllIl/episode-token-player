import { useEffect } from "preact/hooks";
import { ChevronRight, Sparkles } from "lucide-preact";
import { gachaCollectedCount, gachaTotalCount, setConcertTab } from "../../stores/concert";
import { loadRecentPlays, loadWatchlist } from "../../stores/library";
import { setRoute } from "../../stores/router";
import { searchViewActive } from "../../stores/search";
import { BlindBoxIcon, LightstickIcon } from "../icons";
import { createAsyncView } from "../primitives/AsyncView";
import { ContinueWatchingRail } from "./ContinueWatchingRail";
import { FeedTeaserStrip } from "./FeedTeaserStrip";
import { SpotlightSearchBar } from "./SpotlightSearchBar";
import { StageHero } from "./StageHero";

const SearchResultsPanel = createAsyncView(
  "stage-search-results",
  () => import("./SearchResultsPanel"),
  "SearchResultsPanel",
);

export function StageHomeView() {
  useEffect(() => {
    void loadRecentPlays();
    void loadWatchlist();
  }, []);

  const searching = searchViewActive.value;

  return (
    <div class="view-container stage-view">
      {searching ? null : <StageHero />}
      <SpotlightSearchBar />

      {searching ? (
        <SearchResultsPanel />
      ) : (
        <div class="stage-home">
          <ContinueWatchingRail />
          <FeedTeaserStrip />

          <section class="stage-section business-section" aria-labelledby="stage-business-title">
            <div class="section-head">
              <h2 id="stage-business-title">今夜星光营业</h2>
              <button type="button" class="section-link" onClick={() => setRoute("concert")}>
                企划馆
                <ChevronRight size={15} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>

            <div class="business-grid">
              <button
                type="button"
                class="business-card is-gacha"
                onClick={() => {
                  setConcertTab("gacha");
                  setRoute("concert");
                }}
              >
                <span class="business-card-top" aria-hidden="true">
                  <span class="business-icon">
                    <BlindBoxIcon size={20} strokeWidth={1.6} />
                  </span>
                  <span class="business-card-meta numeric">
                    已集 {gachaCollectedCount.value}/{gachaTotalCount}
                  </span>
                  <ChevronRight size={16} strokeWidth={1.6} class="business-arrow" />
                </span>
                <span class="business-card-copy">
                  <strong>盲盒小卡册</strong>
                  <small>撕袋抽双宝 3D 镭射小卡</small>
                </span>
              </button>

              <button
                type="button"
                class="business-card is-oracle"
                onClick={() => {
                  // 今日星光签属于星光游乐厅，跳转前先切到 arcade。
                  setConcertTab("arcade");
                  setRoute("concert");
                }}
              >
                <span class="business-card-top" aria-hidden="true">
                  <span class="business-icon">
                    <Sparkles size={20} strokeWidth={1.5} />
                  </span>
                  <ChevronRight size={16} strokeWidth={1.6} class="business-arrow" />
                </span>
                <strong>今日星光签</strong>
              </button>

              <button
                type="button"
                class="business-card is-concert"
                onClick={() => {
                  setConcertTab("live");
                  setRoute("concert");
                }}
              >
                <span class="business-card-top" aria-hidden="true">
                  <span class="business-icon">
                    <LightstickIcon size={22} strokeWidth={1.5} />
                  </span>
                  <ChevronRight size={16} strokeWidth={1.6} class="business-arrow" />
                </span>
                <strong>演唱会企划</strong>
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
