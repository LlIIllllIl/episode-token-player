import { useEffect, useRef } from "preact/hooks";
import type { ComponentType } from "preact";
import { Bookmark, Clock3, NotebookPen, Star } from "lucide-preact";
import "../../styles/library.css";
import {
  activeLibraryTab,
  loadRecentPlays,
  loadWatchlist,
  setActiveLibraryTab,
  type LibraryTab,
} from "../../stores/library";
import { savedFeedCount, ticketCount } from "../../stores/journal";
import { recentPlays, watchlist } from "../../stores/library";
import { RecentPlaysTab } from "./RecentPlaysTab";
import { SavedFeedTab } from "./SavedFeedTab";
import { WatchlistTab } from "./WatchlistTab";
import { JournalTicketsTab } from "./JournalTicketsTab";

interface TabDefinition {
  id: LibraryTab;
  label: string;
  Icon: ComponentType<{ size?: number; strokeWidth?: number }>;
}

const TABS: TabDefinition[] = [
  { id: "recent", label: "继续观看", Icon: Clock3 },
  { id: "watchlist", label: "待看", Icon: Bookmark },
  { id: "saved-feed", label: "收藏", Icon: Star },
  { id: "journal", label: "手账", Icon: NotebookPen },
];

function countFor(id: LibraryTab): number {
  if (id === "recent") {
    return recentPlays.value.length;
  }
  if (id === "watchlist") {
    return watchlist.value.length;
  }
  if (id === "saved-feed") {
    return savedFeedCount.value;
  }
  return ticketCount.value;
}

export function LibraryView() {
  const tab = activeLibraryTab.value;
  const tablistRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void loadRecentPlays();
    void loadWatchlist();
  }, []);

  const handleTablistKeyDown = (event: KeyboardEvent) => {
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
    const nextTab = nextButton.dataset.tab as LibraryTab | undefined;
    if (nextTab) {
      setActiveLibraryTab(nextTab);
      nextButton.focus();
    }
  };

  return (
    <div class="view-container library-view">
      <header class="library-head">
        <p class="eyebrow">MY PRIVATE LIBRARY · 0917 × 0327</p>
        <div class="library-title-row">
          <h1 class="type-title-lg">我的片单册</h1>
          <span class="badge">本机手账</span>
        </div>
        <p class="library-sub">续播、待看、收藏动态与烫金票根，都收在这一册里。</p>
      </header>

      <div
        ref={tablistRef}
        class="library-tabs"
        role="tablist"
        aria-label="片单分类"
        onKeyDown={handleTablistKeyDown}
      >
        {TABS.map((definition) => {
          const active = tab === definition.id;
          const count = countFor(definition.id);
          const Icon = definition.Icon;
          return (
            <button
              key={definition.id}
              type="button"
              role="tab"
              id={`library-tab-${definition.id}`}
              data-tab={definition.id}
              aria-selected={active ? "true" : "false"}
              aria-controls={`library-panel-${definition.id}`}
              tabIndex={active ? 0 : -1}
              class={`library-tab${active ? " is-active" : ""}`}
              onClick={() => setActiveLibraryTab(definition.id)}
            >
              <span class="library-tab-icon" aria-hidden="true">
                <Icon size={18} strokeWidth={1.5} />
              </span>
              <span>{definition.label}</span>
              {count > 0 ? <span class="library-tab-count">{count}</span> : null}
            </button>
          );
        })}
      </div>

      <section
        id={`library-panel-${tab}`}
        class="library-panel"
        role="tabpanel"
        aria-labelledby={`library-tab-${tab}`}
      >
        {tab === "recent" ? <RecentPlaysTab /> : null}
        {tab === "watchlist" ? <WatchlistTab /> : null}
        {tab === "saved-feed" ? <SavedFeedTab /> : null}
        {tab === "journal" ? <JournalTicketsTab /> : null}
      </section>
    </div>
  );
}
