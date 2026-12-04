import { useEffect, useRef, useState } from "preact/hooks";
import "../../styles/player.css";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FastForward,
  ListVideo,
  PanelRight,
  RectangleHorizontal,
  RefreshCw,
  Shuffle,
  Sparkles,
  Star,
} from "lucide-preact";
import { quietMode } from "../../stores/era";
import {
  canSeek,
  currentEpisode,
  currentIndex,
  currentSourceId,
  currentSourceName,
  detailUrl,
  dramaName,
  episodeCountText,
  episodes,
  goBackFromPlayer,
  hasNextEpisode,
  hasPreviousEpisode,
  isPlaying,
  playbackPhase,
  playbackRate,
  playerError,
  playerReady,
  playerStatus,
  playNextEpisode,
  playPreviousEpisode,
  retryCurrentEpisode,
  retryPlayerLoad,
  showRecoveryActions,
  skipIntro,
  sourceDetail,
  surfaceMode,
  switchSource,
  switchToAlternateSource,
  switchingSourceId,
  cyclePlaybackRate,
  mountPlayer,
  unmountPlayer,
} from "../../stores/player";
import {
  isWatchlisted,
  isWatchlistToggling,
  toggleWatchlist,
} from "../../stores/library";
import { companionGlow } from "../../stores/companion";
import { setRoute } from "../../stores/router";
import { TheaterVideoSurface } from "./TheaterVideoSurface";
import { ResumePrompt } from "./ResumePrompt";
import { EpisodePanel } from "./EpisodePanel";
import { CompanionPanel } from "./CompanionPanel";

type PlayerTab = "episodes" | "companion";

export function PlayerView() {
  const [tab, setTab] = useState<PlayerTab>("episodes");
  const [theaterWide, setTheaterWide] = useState(false);
  const tablistRef = useRef<HTMLDivElement | null>(null);
  const title = dramaName.value;
  const episode = currentEpisode.value;
  const episodeList = episodes.value;
  const activeSourceId = currentSourceId.value;
  const sources = sourceDetail.value?.sources || [];
  const busySource = switchingSourceId.value;
  const error = playerError.value;
  const showCompanion = !quietMode.value;
  const iframe = surfaceMode.value === "iframe";
  const watchlisted = isWatchlisted(detailUrl.value);
  const watchlistBusy = isWatchlistToggling(detailUrl.value);
  const status = playerStatus.value;
  const canSeekNow = canSeek.value && surfaceMode.value === "video";
  const loadingEpisodes = playbackPhase.value === "importing";
  const glow = companionGlow.value;

  useEffect(() => {
    void mountPlayer();
    return () => unmountPlayer();
  }, []);

  useEffect(() => {
    if (!showCompanion && tab === "companion") {
      setTab("episodes");
    }
  }, [showCompanion, tab]);

  useEffect(() => {
    const nextTitle = title && episode ? `${title} · ${episode.title}` : title;
    document.title = nextTitle ? `${nextTitle} - 發發的放映室` : "發發的放映室 · SANCTUARY";
    return () => {
      document.title = "發發的放映室 · SANCTUARY";
    };
  }, [title, episode?.title]);

  const handleTabKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    const buttons = Array.from(
      tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') || [],
    );
    if (buttons.length === 0) {
      return;
    }
    const index = Math.max(0, buttons.findIndex((button) => button.getAttribute("aria-selected") === "true"));
    const step = event.key === "ArrowRight" ? 1 : -1;
    const nextButton = buttons[(index + step + buttons.length) % buttons.length];
    const nextTab = nextButton.dataset.tab as PlayerTab | undefined;
    if (nextTab) {
      setTab(nextTab);
      nextButton.focus();
    }
  };

  const handleWatchlistToggle = () => {
    if (!detailUrl.value || !title) {
      return;
    }
    void toggleWatchlist({
      detailUrl: detailUrl.value,
      dramaName: title,
      remark: episodeCountText.value,
      meta: currentSourceName.value,
    });
  };

  return (
    <div
      class={`player-view${quietMode.value ? " is-quiet" : ""}`}
      data-glow={glow || undefined}
      aria-busy={loadingEpisodes ? "true" : undefined}
    >
      <header class="player-topbar">
        <button
          type="button"
          class="player-back-btn"
          aria-label="返回上一页"
          onClick={goBackFromPlayer}
        >
          <ArrowLeft size={21} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <div class="player-top-copy">
          <p class="player-top-eyebrow">IMMERSIVE THEATER</p>
          <h1 class="player-top-title">{title || "沉浸观影剧场"}</h1>
        </div>
        <div class="player-top-actions">
          {episode ? (
            <button
              type="button"
              class={`player-layout-btn${theaterWide ? " is-active" : ""}`}
              aria-label={theaterWide ? "恢复侧栏选集布局" : "切换宽屏剧场布局"}
              aria-pressed={theaterWide ? "true" : "false"}
              title={theaterWide ? "侧栏选集" : "宽屏剧场"}
              onClick={() => setTheaterWide((current) => !current)}
            >
              {theaterWide ? (
                <PanelRight size={17} strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <RectangleHorizontal size={17} strokeWidth={1.5} aria-hidden="true" />
              )}
              <span>{theaterWide ? "侧栏选集" : "宽屏剧场"}</span>
            </button>
          ) : null}
          <button
            type="button"
            class={`player-watchlist-btn${watchlisted ? " is-active" : ""}`}
            aria-label={watchlisted ? "移出待看" : "加入待看"}
            aria-pressed={watchlisted ? "true" : "false"}
            disabled={watchlistBusy || !detailUrl.value}
            onClick={handleWatchlistToggle}
          >
            {watchlistBusy ? (
              <span class="spinner" aria-hidden="true" />
            ) : (
              <Star
                size={20}
                strokeWidth={1.5}
                fill={watchlisted ? "currentColor" : "none"}
                aria-hidden="true"
              />
            )}
          </button>
        </div>
      </header>

      <div class={`player-workspace${theaterWide ? " is-theater-wide" : ""}`}>
        <div class="player-primary">
          <div class={`player-stage${iframe ? " is-iframe" : ""}`}>
            <TheaterVideoSurface />
          </div>

          <ResumePrompt />

          {error ? (
            <section class="player-error-card" role="alert">
              <span class="player-error-icon" aria-hidden="true">
                <AlertTriangle size={20} strokeWidth={1.5} />
              </span>
              <div class="player-error-copy">
                <strong>星幕暂时暗了一下</strong>
                <p>{error}</p>
              </div>
              {showRecoveryActions.value ? (
                <div class="player-error-actions">
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    onClick={() => {
                      if (episodeList.length > 0) {
                        retryCurrentEpisode();
                      } else {
                        retryPlayerLoad();
                      }
                    }}
                  >
                    <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
                    重试
                  </button>
                  {sources.length > 1 ? (
                    <button type="button" class="btn btn-ghost btn-sm" onClick={switchToAlternateSource}>
                      <Shuffle size={15} strokeWidth={1.5} aria-hidden="true" />
                      切换播放源
                    </button>
                  ) : null}
                  <button type="button" class="btn btn-quiet btn-sm" onClick={() => setRoute("stage")}>
                    回星光大厅
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}

          {episode ? (
            <>
              <section class="player-now" aria-label="当前播放信息">
                <div class="player-now-head">
                  <div class="player-now-copy">
                    <p class={`player-status${status.tone ? ` is-${status.tone}` : ""}`} role="status" aria-live="polite">
                      <span class="player-status-dot" aria-hidden="true" />
                      {status.text || (isPlaying.value ? "正在播放" : "已就绪")}
                    </p>
                    <h2 class="player-now-title">
                      {episode.title || `第 ${episode.number} 集`}
                    </h2>
                    <p class="player-now-sub">
                      {episodeCountText.value}
                      <span aria-hidden="true"> · </span>
                      {currentSourceName.value || "默认线路"}
                    </p>
                  </div>
                  <button
                    type="button"
                    class="player-rate-btn"
                    aria-label={`当前 ${playbackRate.value} 倍速，点击切换`}
                    disabled={iframe}
                    onClick={cyclePlaybackRate}
                  >
                    {playbackRate.value}×
                  </button>
                </div>

                <div class="player-action-row" role="group" aria-label="播放快捷操作">
                  <button
                    type="button"
                    class="player-action-btn"
                    disabled={!hasPreviousEpisode.value || Boolean(busySource)}
                    onClick={playPreviousEpisode}
                  >
                    <ChevronLeft size={17} strokeWidth={1.5} aria-hidden="true" />
                    上一集
                  </button>
                  <button
                    type="button"
                    class="player-action-btn is-accent"
                    disabled={!hasNextEpisode.value || Boolean(busySource)}
                    onClick={playNextEpisode}
                  >
                    下一集
                    <ChevronRight size={17} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    class="player-action-btn"
                    aria-label="跳片头 90 秒"
                    disabled={!canSeekNow || iframe}
                    onClick={skipIntro}
                  >
                    <FastForward size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span class="player-action-label-full">跳片头 +90s</span>
                    <span class="player-action-label-short">+90s</span>
                  </button>
                  <button
                    type="button"
                    class="player-action-btn"
                    disabled={sources.length <= 1 || Boolean(busySource)}
                    onClick={switchToAlternateSource}
                  >
                    <Shuffle size={16} strokeWidth={1.5} aria-hidden="true" />
                    {busySource ? "换源中…" : "换源"}
                  </button>
                </div>
              </section>

              {sources.length > 0 ? (
                <section class="player-source-section" aria-label="播放线路">
                  <div class="player-source-head">
                    <span class="eyebrow">PLAYBACK LINES</span>
                    <span>{sources.length} 条线路</span>
                  </div>
                  <div class="player-source-rail">
                    {sources.map((source) => {
                      const active = source.sourceId === activeSourceId;
                      const busy = busySource === source.sourceId;
                      return (
                        <button
                          key={source.sourceId}
                          type="button"
                          class={`player-source-pill${active ? " is-active" : ""}`}
                          aria-pressed={active ? "true" : "false"}
                          disabled={active || Boolean(busySource)}
                          onClick={() => void switchSource(source.sourceId)}
                        >
                          {busy ? <span class="spinner" aria-hidden="true" /> : null}
                          <span>{source.sourceName}</span>
                          <small>{source.count} 集</small>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </>
          ) : !error ? (
            <section class="player-loading-card" aria-live="polite">
              {loadingEpisodes ? (
                <>
                  <span class="spinner" aria-hidden="true" />
                  <strong>正在导入播放列表</strong>
                  <span>星幕、线路与选集都在这条星轨上赶来。</span>
                </>
              ) : (
                <>
                  <strong>还没有选中剧集</strong>
                  <span>回星光大厅搜一部剧，或者从待看片单重新打开。</span>
                  <button type="button" class="btn btn-primary" onClick={() => setRoute("stage")}>
                    去星光大厅
                  </button>
                </>
              )}
            </section>
          ) : null}
        </div>

        {episode ? (
          <aside class="player-sidebar" aria-label="选集与星光陪看">
            <div
              ref={tablistRef}
              class="player-tabs"
              role="tablist"
              aria-label="播放器面板"
              onKeyDown={handleTabKeyDown}
            >
              <button
                type="button"
                role="tab"
                id="player-tab-episodes"
                data-tab="episodes"
                aria-selected={tab === "episodes" ? "true" : "false"}
                aria-controls="player-panel-episodes"
                tabIndex={tab === "episodes" ? 0 : -1}
                class={`player-tab${tab === "episodes" ? " is-active" : ""}`}
                onClick={() => setTab("episodes")}
              >
                <ListVideo size={17} strokeWidth={1.5} aria-hidden="true" />
                选集剧场
                <span class="player-tab-count">{episodeList.length}</span>
              </button>
              {showCompanion ? (
                <button
                  type="button"
                  role="tab"
                  id="player-tab-companion"
                  data-tab="companion"
                  aria-selected={tab === "companion" ? "true" : "false"}
                  aria-controls="player-panel-companion"
                  tabIndex={tab === "companion" ? 0 : -1}
                  class={`player-tab${tab === "companion" ? " is-active" : ""}`}
                  onClick={() => setTab("companion")}
                >
                  <Sparkles size={17} strokeWidth={1.5} aria-hidden="true" />
                  星光陪看席
                </button>
              ) : null}
            </div>

            <section
              id={`player-panel-${tab}`}
              class="player-panel"
              role="tabpanel"
              aria-labelledby={`player-tab-${tab}`}
            >
              {tab === "episodes" || !showCompanion ? <EpisodePanel /> : <CompanionPanel />}
            </section>
          </aside>
        ) : null}
      </div>

      {!playerReady.value && episode && surfaceMode.value === "video" && !error ? (
        <span class="visually-hidden" role="status">正在准备播放器</span>
      ) : null}

      {currentIndex.value >= 0 && episodeList.length > 0 ? (
        <span class="visually-hidden" aria-live="polite">
          第 {currentIndex.value + 1} 集，共 {episodeList.length} 集
        </span>
      ) : null}
    </div>
  );
}
