import { episodes } from "../../stores/player";
import {
  clearEpisodeFilter,
  episodeFilter,
  episodeSortOrder,
  setEpisodeFilter,
  toggleEpisodeSort,
} from "../../stores/episodeSelection";

export interface EpisodeControlsProps {
  className?: string;
  onLocateCurrent?: () => void;
}

export function EpisodeControls({ className = "", onLocateCurrent }: EpisodeControlsProps) {
  const episodeCount = episodes.value.length;
  const sortOrder = episodeSortOrder.value;
  const filter = episodeFilter.value;
  const nextSortOrder = sortOrder === "asc" ? "倒序" : "正序";
  const controlsClass = ["episode-controls", className].filter(Boolean).join(" ");

  return (
    <div class={controlsClass} role="group" aria-label="选集排序与筛选">
      <button
        type="button"
        class="btn btn-tool btn-compact episode-sort-toggle"
        aria-pressed={sortOrder === "desc"}
        aria-label={`当前${sortOrder === "asc" ? "正序" : "倒序"}，点击切换为${nextSortOrder}`}
        title={`切换为${nextSortOrder}`}
        disabled={episodeCount < 2}
        onClick={toggleEpisodeSort}
      >
        {sortOrder === "asc" ? "正序" : "倒序"}
      </button>

      {episodeCount > 12 ? (
        <div class="episode-filter-group">
          <label class="episode-filter-control">
            <span class="sr-only episode-filter-label">筛选选集</span>
            <input
              type="search"
              class="field-input episode-filter-input"
              placeholder="搜集号/标题"
              value={filter}
              enterKeyHint="search"
              onInput={(event) => setEpisodeFilter(event.currentTarget.value)}
            />
            <button
              type="button"
              class="episode-filter-clear"
              aria-label="清除选集筛选"
              disabled={!filter}
              onClick={clearEpisodeFilter}
            >
              ×
            </button>
          </label>
          {onLocateCurrent ? (
            <button
              type="button"
              class="btn btn-tool btn-compact episode-locate-current"
              aria-label="定位当前正在播放的集数"
              onClick={onLocateCurrent}
            >
              定位当前
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
