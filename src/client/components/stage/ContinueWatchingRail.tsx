import { ChevronRight, Play } from "lucide-preact";
import { RailSkeleton } from "../primitives/Skeleton";
import { recentLoading, recentPlays, setActiveLibraryTab, watchlist } from "../../stores/library";
import { requestPlayFromRecent } from "../../stores/playRequest";
import { setRoute } from "../../stores/router";
import { formatMediaTime, formatRelativeTime, progressPercent } from "../../utils/time";
import type { RecentPlayItem } from "../../types";
import { ImageWithFallback } from "../primitives/ImageWithFallback";

function coverForRecent(item: RecentPlayItem): string {
  if (item.cover) {
    return item.cover;
  }
  const matched = watchlist.value.find((entry) => entry.detailUrl === item.detailUrl)
    || watchlist.value.find((entry) => entry.dramaName === item.dramaName);
  return matched?.cover || "";
}

export function ContinueWatchingRail() {
  const items = recentPlays.value;
  if (!recentLoading.value && items.length === 0) {
    return null;
  }

  const openAll = () => {
    setActiveLibraryTab("recent");
    setRoute("library");
  };

  return (
    <section class="stage-section continue-section" aria-labelledby="continue-title">
      <div class="section-head">
        <h2 id="continue-title">继续观看</h2>
        <button type="button" class="section-link" onClick={openAll}>
          全部
          <ChevronRight size={15} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      {recentLoading.value && items.length === 0 ? (
        <RailSkeleton count={2} />
      ) : (
        <div class="scroll-row continue-rail">
          {items.slice(0, 8).map((item) => {
            const percent = progressPercent(item.progressSeconds, item.durationSeconds);
            return (
              <button
                key={item.id}
                type="button"
                class="continue-card"
                style={{ "--rail-progress": `${percent}%` } as Record<string, string>}
                aria-label={`继续观看 ${item.dramaName} ${item.episodeTitle || ""}`}
                onClick={() => requestPlayFromRecent(item)}
              >
                <span class="continue-cover" aria-hidden="true">
                  <ImageWithFallback
                    src={coverForRecent(item)}
                    alt={item.dramaName}
                    fallbackLabel={item.dramaName}
                    loading="lazy"
                  />
                  <span class="continue-play">
                    <Play size={15} strokeWidth={1.7} fill="currentColor" />
                  </span>
                  <span class="continue-progress">
                    <i />
                  </span>
                </span>
                <span class="continue-copy">
                  <strong>{item.dramaName}</strong>
                  <span class="continue-episode">
                    {item.episodeTitle || `第 ${item.episodeNumber || item.episodeIndex + 1} 集`}
                  </span>
                </span>
                <span class="continue-foot">
                  <span class="numeric">
                    {item.progressSeconds > 0 ? formatMediaTime(item.progressSeconds) : "从头播放"}
                  </span>
                  <span>{formatRelativeTime(item.updatedAt)}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
