import { useEffect, useState } from "preact/hooks";
import { RefreshCw, Search, Sparkles, X } from "lucide-preact";
import {
  feedKeywordQuery,
  feedLoading,
  feedPlatform,
  feedTotalStored,
  refreshFeed,
  setFeedPlatformFilter,
  setFeedQuery,
} from "../../stores/feed";
import { PlatformMark } from "../primitives/PlatformMark";
import type { FeedPlatform } from "../../types";

const PLATFORM_OPTIONS: Array<{ id: FeedPlatform | "all"; label: string; ariaLabel?: string }> = [
  { id: "all", label: "全部", ariaLabel: "全部平台" },
  { id: "instagram", label: "IG", ariaLabel: "Instagram" },
  { id: "x", label: "X" },
  { id: "weibo", label: "微博" },
  { id: "youtube", label: "YouTube" },
  { id: "bilibili", label: "B站" },
];

export function PlatformFilterBar() {
  const platform = feedPlatform.value;
  const [draft, setDraft] = useState(feedKeywordQuery.value);
  const busy = feedLoading.value;
  const stored = feedTotalStored.value;

  useEffect(() => {
    setDraft(feedKeywordQuery.value);
  }, [feedKeywordQuery.value]);

  const submit = (event: Event) => {
    event.preventDefault();
    setFeedQuery(draft);
  };

  const clearSearch = () => {
    setDraft("");
    setFeedQuery("");
  };

  return (
    <div class="feed-filter-bar">
      <div class="feed-platform-rail" role="group" aria-label="按平台筛选动态">
        {PLATFORM_OPTIONS.map((option) => {
          const active = platform === option.id;
          return (
            <button
              key={option.id}
              type="button"
              class={`feed-platform-chip is-${option.id}${active ? " is-active" : ""}`}
              aria-label={option.ariaLabel || option.label}
              title={option.ariaLabel || option.label}
              aria-pressed={active ? "true" : "false"}
              onClick={() => setFeedPlatformFilter(option.id)}
            >
              <span class="feed-platform-mark" aria-hidden="true">
                {option.id === "all"
                  ? <Sparkles size={14} strokeWidth={1.5} />
                  : <PlatformMark platform={option.id} size={14} />}
              </span>
              <span class="feed-platform-label">{option.label}</span>
            </button>
          );
        })}
      </div>

      <div class="feed-filter-tools">
        <form class="feed-search" role="search" onSubmit={submit}>
          <span class="feed-search-icon" aria-hidden="true">
            <Search size={16} strokeWidth={1.5} />
          </span>
          <input
            type="search"
            class="feed-search-input"
            value={draft}
            maxLength={80}
            placeholder="搜索动态或 #话题"
            aria-label="搜索动态关键词"
            onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                clearSearch();
              }
            }}
          />
          {draft ? (
            <button type="button" class="feed-search-clear" aria-label="清空搜索词" onClick={clearSearch}>
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          ) : null}
        </form>
        <button
          type="button"
          class="feed-refresh-btn"
          aria-label="刷新动态流"
          title="刷新动态流"
          disabled={busy}
          onClick={refreshFeed}
        >
          <RefreshCw size={17} strokeWidth={1.5} class={busy ? "is-spinning" : ""} aria-hidden="true" />
        </button>
      </div>

      <span class="visually-hidden" role="status" aria-live="polite">
        {busy
          ? "正在加载动态"
          : stored > 0
            ? `共 ${stored} 条动态`
            : "暂无动态"}
      </span>
    </div>
  );
}
