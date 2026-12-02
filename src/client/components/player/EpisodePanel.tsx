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

export function EpisodePanel() {
  const [descending, setDescending] = useState(true);
  const listRef = useRef<HTMLDivElement | null>(null);
  const list = episodes.value;
  const activeIndex = currentIndex.value;
  const activeEpisode = currentEpisode.value;
  const busy = Boolean(switchingSourceId.value);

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
          正在播放 · 第 {activeEpisode.number} 集
          <span>{activeEpisode.title}</span>
        </p>
      ) : null}

      {list.length === 0 ? (
        <p class="episode-empty">选集还在校准星轨，请稍候。</p>
      ) : (
        <div ref={listRef} class="episode-grid" role="group" aria-label="剧集列表">
          {ordered.map((episode) => {
            const active = episode.index === activeIndex;
            return (
              <button
                key={episode.index}
                type="button"
                class={`episode-chip${active ? " is-current" : ""}`}
                data-episode-index={episode.index}
                aria-current={active ? "true" : undefined}
                aria-label={`第 ${episode.number} 集 ${episode.title}`}
                disabled={busy || active}
                onClick={() => playEpisodeByIndex(episode.index)}
              >
                <span class="episode-chip-number numeric">{episode.number}</span>
                <span class="episode-chip-title">{episode.title.replace(/^第\s*\d+\s*集\s*[·:]?\s*/, "") || episode.title}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
