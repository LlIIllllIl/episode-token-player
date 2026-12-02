import { useEffect } from "preact/hooks";
import { ChevronRight, Sparkles } from "lucide-preact";
import { setConcertTab } from "../../stores/concert";
import { loadRecentPlays, loadWatchlist } from "../../stores/library";
import { setRoute } from "../../stores/router";
import { searchViewActive } from "../../stores/search";
import { LightstickIcon } from "../icons";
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
                class="business-card is-oracle"
                onClick={() => {
                  // 今日星光签属于星光游乐厅，跳转前先切到 arcade。
                  setConcertTab("arcade");
                  setRoute("concert");
                }}
              >
                <span class="business-icon" aria-hidden="true">
                  <Sparkles size={20} strokeWidth={1.5} />
                </span>
                <span class="business-eyebrow">DAILY ORACLE</span>
                <strong>今日星光签</strong>
                <span class="business-copy">撕开双宝为你抽的今日寄语</span>
                <span class="business-foot">按签去搜一部好剧</span>
              </button>

              <button
                type="button"
                class="business-card is-concert"
                onClick={() => setRoute("concert")}
              >
                <span class="business-icon" aria-hidden="true">
                  <LightstickIcon size={22} strokeWidth={1.5} />
                </span>
                <span class="business-eyebrow">STARLIGHT CONCERT</span>
                <strong>演唱会企划</strong>
                <span class="business-copy">荧光棒、电子票与星海灯牌</span>
                <span class="business-foot">今夜一起点亮大屏</span>
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
