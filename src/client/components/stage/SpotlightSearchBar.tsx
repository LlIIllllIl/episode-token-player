import { useEffect, useRef } from "preact/hooks";
import { ArrowRight, Search, SlidersHorizontal, X } from "lucide-preact";
import {
  clearSearchHistory,
  clearSearchResults,
  removeSearchHistory,
  searchDrama,
  searchHistory,
  searchKeyword,
  searchViewActive,
} from "../../stores/search";
import { activeSheet } from "../../stores/sheets";
import { openVodSourceSheet } from "../../stores/vodSources";
import { hasOpenSheet } from "../primitives/BottomSheet";

export function SpotlightSearchBar() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const keyword = searchKeyword.value;
  const history = searchHistory.value;
  const showHistory = !searchViewActive.value && history.length > 0;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (activeSheet.value !== null || hasOpenSheet.value) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const submit = (term: string) => {
    searchKeyword.value = term;
    void searchDrama({ keyword: term });
  };

  const handleSubmit = (event: Event) => {
    event.preventDefault();
    const term = searchKeyword.value.trim();
    if (!term) {
      searchKeyword.value = "";
      inputRef.current?.focus();
      return;
    }
    inputRef.current?.blur();
    submit(term);
  };

  return (
    <div class="stage-search-wrap">
      <form class="stage-search" role="search" onSubmit={handleSubmit} aria-label="搜索影片">
        <Search size={19} strokeWidth={1.5} class="stage-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          class="stage-search-input"
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="none"
          spellcheck={false}
          value={keyword}
          placeholder="搜剧名、演员，或输入 0917 暗号"
          aria-label="搜剧名、演员或暗号"
          onInput={(event) => {
            searchKeyword.value = event.currentTarget.value;
          }}
        />
        {keyword ? (
          <button
            type="button"
            class="icon-btn stage-search-clear"
            aria-label="清空搜索输入"
            onClick={() => {
              searchKeyword.value = "";
              if (searchViewActive.value) {
                clearSearchResults();
              }
              inputRef.current?.focus();
            }}
          >
            <X size={16} strokeWidth={1.6} aria-hidden="true" />
          </button>
        ) : (
          <kbd class="stage-search-kbd" aria-hidden="true">/</kbd>
        )}
        <button
          type="button"
          class="icon-btn stage-search-vod"
          aria-label="打开 VOD 片源管理"
          title="VOD 片源管理"
          onClick={openVodSourceSheet}
        >
          <SlidersHorizontal size={17} strokeWidth={1.6} aria-hidden="true" />
        </button>
        <span class="stage-search-divider" aria-hidden="true" />
        <button type="submit" class="stage-search-submit" aria-label="开始搜索">
          <ArrowRight size={17} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </form>

      {showHistory ? (
        <div class="search-history" aria-label="最近搜索">
          <span class="search-history-label">最近搜索</span>
          <div class="search-history-scroll">
            {history.map((item) => (
              <span key={item} class="search-history-chip">
                <button
                  type="button"
                  class="search-history-term"
                  onClick={() => submit(item)}
                >
                  {item}
                </button>
                <button
                  type="button"
                  class="search-history-remove"
                  aria-label={`删除搜索记录 ${item}`}
                  onClick={() => removeSearchHistory(item)}
                >
                  <X size={12} strokeWidth={1.6} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
          <button
            type="button"
            class="search-history-clear"
            onClick={clearSearchHistory}
          >
            清空
          </button>
        </div>
      ) : (
        <p class="stage-search-hint">
          试试输入 <strong>0917</strong>、<strong>0327</strong> 或双宝的名字，会有星章暗号回应。
        </p>
      )}
    </div>
  );
}
