import { useEffect, useRef, useState } from "preact/hooks";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ListVideo, LocateFixed } from "lucide-preact";
import {
  currentEpisode,
  currentIndex,
  episodeCountText,
  episodePanelTitle,
  episodes,
  playEpisodeByIndex,
  switchingSourceId,
} from "../../stores/player";

import {
  displayEpisodeIndex,
  isPureEpisodeTitle,
  shouldUseTitledLayout,
  stripEpisodePrefix,
} from "../../utils/episodeDisplay";

export function EpisodePanel() {
  const [descending, setDescending] = useState(true);
  const listRef = useRef<HTMLDivElement | null>(null);
  const list = episodes.value;
  const activeIndex = currentIndex.value;
  const activeEpisode = currentEpisode.value;
  const busy = Boolean(switchingSourceId.value);
  const titledLayout = shouldUseTitledLayout(list);

  const ordered = descending ? [...list].reverse() : list;

  const revealCurrent = () => {
    const container = listRef.current;
    if (!container) {
      return;
    }
    const active = container.querySelector<HTMLElement>(`[data-episode-index="${activeIndex}"]`);
    if (!active) {
      return;
    }
    // 只滚动选集容器，避免 scrollIntoView 把整个播放页顶下去、遮住视频。
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < container.scrollTop) {
      container.scrollTop = Math.max(0, top - 4);
    } else if (bottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = bottom - container.clientHeight + 4;
    }
  };

  useEffect(() => {
    revealCurrent();
  }, [activeIndex, descending]);

  const activeSubTitle = activeEpisode ? stripEpisodePrefix(activeEpisode.title) : "";
  const activeIsPureNumber = activeEpisode ? isPureEpisodeTitle(activeEpisode.title) : false;

  return (
    <section class="episode-panel" aria-label="选集剧场">
      <div class="episode-panel-head">
        <div class="episode-panel-title">
          <span class="episode-panel-icon" aria-hidden="true">
            <ListVideo size={17} strokeWidth={1.5} />
          </span>
          <div>
            <strong>{episodePanelTitle.value}</strong>
            <span>{episodeCountText.value || `共 ${list.length} 集`}</span>
          </div>
        </div>
        <div class="episode-panel-tools">
          <button
            type="button"
            class="episode-tool-btn"
            onClick={() => setDescending((current) => !current)}
          >
            {descending ? (
              <ArrowDownWideNarrow size={16} strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <ArrowUpNarrowWide size={16} strokeWidth={1.5} aria-hidden="true" />
            )}
            {descending ? "倒序" : "正序"}
          </button>
          <button
            type="button"
            class="episode-tool-btn"
            onClick={revealCurrent}
            aria-label="定位当前集"
          >
            <LocateFixed size={16} strokeWidth={1.5} aria-hidden="true" />
            当前
          </button>
        </div>
      </div>

      {activeEpisode ? (
        <p class="episode-now-line" role="status">
          {titledLayout || activeEpisode.number > 9999 ? (
            <>
              正在播放 ·
              <span>{activeEpisode.title || `第 ${activeEpisode.index + 1} 集`}</span>
            </>
          ) : (
            <>
              正在播放 · 第 {displayEpisodeIndex(activeEpisode)} 集
              {!activeIsPureNumber && activeSubTitle ? <span>{activeSubTitle}</span> : null}
            </>
          )}
        </p>
      ) : null}

      {list.length === 0 ? (
        <p class="episode-empty">选集还在校准星轨，请稍候。</p>
      ) : (
        <div
          ref={listRef}
          class={`episode-grid${titledLayout ? " is-titled" : ""}`}
          role="group"
          aria-label="剧集列表"
        >
          {ordered.map((episode) => {
            const active = episode.index === activeIndex;
            const displayNumber = displayEpisodeIndex(episode);
            const cleanedTitle = stripEpisodePrefix(episode.title);
            const showSubTitle = !isPureEpisodeTitle(episode.title) && Boolean(cleanedTitle);
            return (
              <button
                key={episode.index}
                type="button"
                class={`episode-chip${titledLayout ? " is-titled" : ""}${active ? " is-current" : ""}`}
                data-episode-index={episode.index}
                aria-current={active ? "true" : undefined}
                aria-label={titledLayout ? episode.title : `第 ${displayNumber} 集 ${episode.title}`}
                title={episode.title}
                disabled={busy || active}
                onClick={() => playEpisodeByIndex(episode.index)}
              >
                {titledLayout ? (
                  <>
                    <span class="episode-chip-index numeric">#{episode.index + 1}</span>
                    <span class="episode-chip-label">{episode.title || `第 ${episode.index + 1} 集`}</span>
                  </>
                ) : (
                  <>
                    <span class="episode-chip-number numeric">{displayNumber}</span>
                    {showSubTitle ? <span class="episode-chip-title">{cleanedTitle}</span> : null}
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
