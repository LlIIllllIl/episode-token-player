import { useEffect, useRef, useState } from "preact/hooks";
import { getCompanionNowPlaying } from "../../features/companion";
import { mountPlayerKeyboardShortcuts } from "../../features/playerKeyboard";
import {
  closeCompanionSheet,
  companionDuty,
  companionGlow,
  companionSheetOpen,
  openCompanionSheet,
} from "../../stores/companion";
import { dutyMascot, fanTheme, quietMode } from "../../stores/fan";
import { showToast } from "../../stores/toast";
import { mountEpisodeSelectionReset, requestLocateCurrentEpisode } from "../../stores/episodeSelection";
import { EpisodeControls } from "./EpisodeControls";
import { isWatchlisted, isWatchlistToggling, toggleWatchlist, togglingWatchlistUrls, watchlist } from "../../stores/library";
import {
  canSeekPlayback,
  currentIndex,
  currentSourceId,
  dramaName,
  episodePanelTitle,
  episodes,
  episodeSheetOpen,
  getCurrentWatchlistCandidate,
  nowTitle,
  playbackRate,
  PLAYBACK_RATE_PRESETS,
  playPreviousEpisode,
  playNextEpisode,
  playerStatus,
  playerStatusState,
  registeredMediaPlayer,
  seekBySeconds,
  setPlaybackRate,
  surfaceMode,
  retryCurrentEpisode,
  setSourceStatus,
  showRecoveryActions,
  sourceDetail,
  sourceStatus,
  switchingSourceId,
  switchSource,
  switchToAlternateSource,
} from "../../stores/player";
import { isCompactLandscape, isDesktop } from "../../stores/viewport";
import { ChatCue } from "../layout/ChatCue";
import { MascotButton } from "../layout/MascotButton";
import { BottomSheet } from "../primitives/BottomSheet";
import { CompanionPanel } from "./CompanionPanel";
import { EpisodeGrid } from "./EpisodeGrid";
import { ResumePrompt } from "./ResumePrompt";
import { VideoSurface } from "./VideoSurface";

export function PlayerView() {
  const title = dramaName.value;
  const episodeList = episodes.value;
  const activeIdx = currentIndex.value;
  const detail = sourceDetail.value;
  const activeSourceId = currentSourceId.value;
  const switchingId = switchingSourceId.value;
  const desktop = isDesktop.value;
  const compactLandscape = isCompactLandscape.value;
  const companionOpen = companionSheetOpen.value;
  const companionEnabled = !quietMode.value;
  const showCompanionEntry = companionEnabled && !compactLandscape;
  const glowMood = companionGlow.value;
  const srcStatus = sourceStatus.value;
  const recoveryVisible = showRecoveryActions.value;
  const drawerOpen = episodeSheetOpen.value;
  const videoMode = surfaceMode.value === "video";
  const rate = playbackRate.value;
  void registeredMediaPlayer.value;
  const seekEnabled = canSeekPlayback();
  const validIndex = activeIdx >= 0 && activeIdx < episodeList.length;

  useEffect(mountPlayerKeyboardShortcuts, []);
  useEffect(mountEpisodeSelectionReset, []);

  // Trigger subscription for watchlist state.
  void watchlist.value;
  void togglingWatchlistUrls.value;

  const candidate = getCurrentWatchlistCandidate();
  const watchlisted = isWatchlisted(candidate.detailUrl);
  const watchlistBusy = isWatchlistToggling(candidate.detailUrl);
  const activeEpisode = episodeList[activeIdx];
  const currentEpisodeNumber = activeEpisode?.number || activeIdx + 1;
  const locateCurrent = typeof requestLocateCurrentEpisode === "function" ? requestLocateCurrentEpisode : undefined;
  const companionLabel = getCompanionNowPlaying(fanTheme.value, dutyMascot.value, companionDuty.value);

  const sourceListRef = useRef<HTMLDivElement | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [playlistTab, setPlaylistTab] = useState<"episodes" | "companion">("episodes");

  useEffect(() => {
    sourceListRef.current?.querySelector<HTMLElement>(".source-switch.is-active")
      ?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [activeSourceId, detail]);

  useEffect(() => {
    // 纯净模式关闭陪看入口时，已停留的陪看席自动回到选集。
    if (!companionEnabled && playlistTab === "companion") {
      setPlaylistTab("episodes");
    }
  }, [companionEnabled, playlistTab]);

  const handleSourceWheel = (event: WheelEvent) => {
    const list = sourceListRef.current;
    if (!list || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) {
      return;
    }
    const maxScrollLeft = list.scrollWidth - list.clientWidth;
    if (maxScrollLeft <= 0) {
      return;
    }
    event.preventDefault();
    list.scrollLeft = Math.max(0, Math.min(list.scrollLeft + event.deltaY, maxScrollLeft));
  };

  const handleSourceKeyDown = (event: KeyboardEvent) => {
    const list = sourceListRef.current;
    if (!list || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) {
      return;
    }
    event.preventDefault();
    list.scrollBy({
      left: event.key === "ArrowLeft" ? -180 : 180,
      behavior: "smooth",
    });
  };

  return (
    <>
      <main class="player-grid">
        <header class="player-heading">
          <MascotButton
            mascot="sulong"
            figureClass="player-heading-mascot"
            sizes="(max-width: 959px) 64px, 84px"
          />

          <div class="player-heading-copy">
            <span class="player-kicker">NOW PLAYING</span>
            <h1 class="player-drama-title">{title || "SANCTUARY"}</h1>
            {candidate.detailUrl ? (
              <button
                type="button"
                class={`btn btn-ghost watchlist-toggle player-watchlist-toggle${watchlisted ? " is-active" : ""}`}
                aria-pressed={watchlisted}
                disabled={watchlistBusy}
                onClick={() => {
                  void toggleWatchlist(candidate, (text, tone) => setSourceStatus(text, tone));
                }}
              >
                {watchlisted ? "★ 已加入待看" : "☆ 加入待看"}
              </button>
            ) : null}
          </div>

          <MascotButton
            mascot="pangbao"
            figureClass="player-heading-mascot"
            sizes="(max-width: 959px) 64px, 84px"
          />
        </header>

        <ChatCue />

        <section
          class={`card player-card${glowMood ? " is-fan-glow" : ""}`}
          data-fan-glow={glowMood || undefined}
        >
          <span class="player-tape" aria-hidden="true" />
          <VideoSurface />

          <div class="now-row">
            <div class="now-meta">
              <div class="now-meta-top">
                <p class="muted">{companionLabel}</p>
                {!desktop && showCompanionEntry ? (
                  <button
                    type="button"
                    class="btn companion-entry"
                    aria-haspopup="dialog"
                    aria-expanded={companionOpen}
                    onClick={openCompanionSheet}
                  >
                    🎭 陪看 · 应援
                  </button>
                ) : null}
                <p
                  class="player-status"
                  data-state={playerStatusState.value || undefined}
                  role="status"
                  aria-live="polite"
                >
                  {playerStatus.value || "等待播放"}
                </p>
              </div>
              <h2>{nowTitle.value || activeEpisode?.title || "未选择"}</h2>
            </div>

            {recoveryVisible ? (
              <div class="playback-recovery-actions">
                <button
                  type="button"
                  class="btn btn-primary btn-compact"
                  onClick={retryCurrentEpisode}
                >
                  重试本集
                </button>
                <button
                  type="button"
                  class="btn btn-ghost btn-compact"
                  onClick={switchToAlternateSource}
                >
                  切换播放源
                </button>
              </div>
            ) : null}

            <div class="now-controls-bar">
              <div class="episode-navigation" role="group" aria-label="切换集数">
                <button type="button" class="btn btn-tool btn-compact"
                  disabled={!validIndex || activeIdx === 0 || Boolean(switchingId)}
                  onClick={playPreviousEpisode} aria-keyshortcuts="Shift+P">
                  上一集
                </button>
                <button type="button" class="btn btn-tool btn-tool-accent btn-compact"
                  disabled={!validIndex || activeIdx >= episodeList.length - 1 || Boolean(switchingId)}
                  onClick={playNextEpisode} aria-keyshortcuts="Shift+N">
                  下一集
                </button>
                {!desktop ? (
                  <button
                    type="button"
                    class="btn episode-drawer-trigger"
                    aria-expanded={drawerOpen}
                    aria-label={`选集，共 ${episodeList.length} 集，当前第 ${currentEpisodeNumber} 集`}
                    onClick={() => { episodeSheetOpen.value = true; }}
                  >
                    {`选集 · ${currentEpisodeNumber}/${episodeList.length}`}
                  </button>
                ) : null}
              </div>
              <div class="playback-tools" role="group" aria-label="播放设置">
                <button type="button" class="btn btn-tool btn-compact"
                  disabled={!videoMode}
                  aria-label={`播放倍速 ${rate} 倍，点击切换`}
                  onClick={() => {
                    const next = PLAYBACK_RATE_PRESETS.find((preset) => preset > rate) ?? PLAYBACK_RATE_PRESETS[0];
                    setPlaybackRate(next);
                  }}>
                  {`倍速 ${rate}×`}
                </button>
                <button type="button" class="btn btn-tool btn-compact"
                  disabled={!seekEnabled}
                  onClick={() => {
                    if (seekBySeconds(90)) showToast("已快进 90 秒", "ok");
                  }}>
                  跳片头 +90s
                </button>
                {desktop && companionEnabled ? (
                  <button
                    type="button"
                    class="btn btn-tool btn-tool-accent btn-compact companion-desktop-trigger"
                    onClick={() => setPlaylistTab("companion")}
                  >
                    ✨ 应援 / 记高能
                  </button>
                ) : null}
                {desktop ? (
                  <button
                    type="button"
                    class="btn btn-tool btn-compact keyboard-hints-toggle"
                    aria-expanded={shortcutsOpen}
                    onClick={() => setShortcutsOpen((open) => !open)}
                  >
                    快捷键
                  </button>
                ) : null}
              </div>
            </div>
            {desktop && shortcutsOpen ? (
              <p class="keyboard-hints-panel" role="note">
                空格 / K 播放暂停 · ← / → 10 秒 · Shift+N / P 切集 · C 打 Call · L 深夜模式 · M 静音 · F 全屏
              </p>
            ) : null}
          </div>
        </section>

        <aside class="card playlist-card" aria-label="播放源与选集">
          <div class="source-header">
            {srcStatus.text ? (
              <p
                class="source-status"
                data-type={srcStatus.tone || undefined}
                role="status"
                aria-live="polite"
              >
                {srcStatus.text}
              </p>
            ) : null}

            <div
              ref={sourceListRef}
              class="player-source-list"
              role="tablist"
              aria-label="播放源"
              onWheel={handleSourceWheel}
              onKeyDown={handleSourceKeyDown}
            >
              {(detail?.sources || []).map((source) => {
                const isActive = String(source.sourceId) === String(activeSourceId);
                const isLoading = switchingId === String(source.sourceId);
                const label = source.sourceName || `播放${source.sourceId}`;

                return (
                  <button
                    key={source.sourceId}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    class={`source-switch${isActive ? " is-active" : ""}${isLoading ? " is-loading" : ""}`}
                    title={isActive ? "当前播放源" : `切换到${label}`}
                    disabled={Boolean(switchingId)}
                    onClick={() => void switchSource(source.sourceId)}
                  >
                    {`${label} · ${source.count} 集`}
                  </button>
                );
              })}
            </div>
          </div>

          {desktop ? (
            <>
              <div
                class={`playlist-tabs${companionEnabled ? "" : " is-single"}`}
                role="tablist"
                aria-label={companionEnabled ? "选集与陪看席" : "选集"}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!companionEnabled || playlistTab === "episodes"}
                  class={`playlist-tab${!companionEnabled || playlistTab === "episodes" ? " is-active" : ""}`}
                  tabIndex={!companionEnabled || playlistTab === "episodes" ? 0 : -1}
                  onClick={() => setPlaylistTab("episodes")}
                >
                  {`选集 (${episodeList.length})`}
                </button>
                {companionEnabled ? (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={playlistTab === "companion"}
                    class={`playlist-tab${playlistTab === "companion" ? " is-active" : ""}`}
                    tabIndex={playlistTab === "companion" ? 0 : -1}
                    onClick={() => setPlaylistTab("companion")}
                  >
                    🎭 陪看席
                  </button>
                ) : null}
              </div>
              {!companionEnabled || playlistTab === "episodes" ? (
                <div class="episode-body">
                  <div class="episode-head">
                    <h3>选集</h3>
                    <span class="episode-count-pill">{`共 ${episodeList.length} 集`}</span>
                  </div>
                  <EpisodeControls onLocateCurrent={locateCurrent} />
                  <EpisodeGrid visible />
                </div>
              ) : (
                <div class="playlist-companion">
                  <CompanionPanel variant="desktop" />
                </div>
              )}
            </>
          ) : null}
        </aside>
      </main>

      {!desktop ? (
        <BottomSheet
          id="episodeSheet"
          open={drawerOpen}
          title={`选集 · 共 ${episodeList.length} 集`}
          accent="purple"
          onClose={() => {
            episodeSheetOpen.value = false;
          }}
        >
          <div class="episode-body" style={{ maxHeight: "min(68dvh, calc(88dvh - 120px))", padding: 0, background: "transparent" }}>
            <EpisodeControls onLocateCurrent={locateCurrent} />
            <EpisodeGrid
              visible={drawerOpen}
              onSelect={() => {
                episodeSheetOpen.value = false;
              }}
            />
          </div>
        </BottomSheet>
      ) : null}

      {!desktop ? (
        <BottomSheet
          id="companionSheet"
          open={companionOpen}
          title="陪看席"
          accent="pink"
          onClose={closeCompanionSheet}
        >
          <CompanionPanel variant="sheet" />
        </BottomSheet>
      ) : null}

      <ResumePrompt />
    </>
  );
}
