export function createSearchTemplate() {
  return `
    <section id="searchPage" class="search-page hidden">
      <section class="card search-card">
        <div class="card-sticker card-sticker-purple" aria-hidden="true">TONIGHT</div>
        <div class="search-head">
          <div>
            <h3>今天捞点啥？</h3>
            <p class="search-subtitle">素龙负责找，胖宝陪你看</p>
          </div>
          <div class="page-actions">
            <button
              id="openLibraryButton"
              class="ghost-button compact library-trigger"
              type="button"
              aria-haspopup="dialog"
              aria-controls="libraryDrawer"
              aria-expanded="false"
              aria-label="打开我的片单"
            >
              <span aria-hidden="true">片单</span>
              <span id="libraryTotalCount" class="library-trigger-count" aria-hidden="true" hidden>0</span>
            </button>
            <button id="clearSearchButton" class="ghost-button compact" type="button">放生</button>
          </div>
        </div>

        <div class="search-row">
          <input
            id="searchInput"
            type="search"
            autocomplete="off"
            placeholder="片名、演员都可以哦！"
          />
          <button id="searchButton" type="button">开捞</button>
        </div>

        <p id="searchMessage" class="search-message" aria-live="polite"></p>

        <div id="searchResults" class="search-results hidden"></div>
      </section>
    </section>
  `;
}

export function createLibraryDrawerTemplate() {
  return `
    <div id="libraryDrawer" class="library-drawer" hidden>
      <section
        id="libraryDrawerPanel"
        class="library-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="libraryTitle"
        tabindex="-1"
      >
        <div class="library-drawer-handle" aria-hidden="true"></div>
        <header class="library-drawer-head">
          <h2 id="libraryTitle">我的片单</h2>
          <button
            id="closeLibraryButton"
            class="library-drawer-close"
            type="button"
            aria-label="关闭我的片单"
            title="关闭"
          >×</button>
        </header>

        <section id="librarySection" class="library-section">
          <div class="library-tabs" role="tablist" aria-label="我的片单">
            <button
              id="recentTab"
              class="library-tab is-active"
              type="button"
              role="tab"
              aria-controls="recentSection"
              aria-selected="true"
            >
              <span>继续观看</span>
              <span id="recentCount" class="library-tab-count">0</span>
            </button>
            <button
              id="watchlistTab"
              class="library-tab"
              type="button"
              role="tab"
              aria-controls="watchlistSection"
              aria-selected="false"
              tabindex="-1"
            >
              <span>待看</span>
              <span id="watchlistCount" class="library-tab-count">0</span>
            </button>
          </div>

          <div class="library-drawer-scroll">
            <section id="recentSection" class="collection-panel recent-section" role="tabpanel" aria-labelledby="recentTab">
              <div class="collection-panel-head recent-head">
                <p id="recentMessage" class="collection-message recent-message" aria-live="polite"></p>
                <div class="collection-actions recent-actions">
                  <button id="retryRecentButton" class="ghost-button compact hidden" type="button">重试</button>
                  <button id="clearRecentButton" class="ghost-button compact hidden" type="button">清空</button>
                </div>
              </div>
              <div id="recentList" class="collection-list recent-list" aria-label="继续观看列表"></div>
            </section>

            <section id="watchlistSection" class="collection-panel watchlist-section is-tab-hidden" role="tabpanel" aria-labelledby="watchlistTab" aria-hidden="true">
              <div class="collection-panel-head watchlist-head">
                <p id="watchlistMessage" class="collection-message watchlist-message" aria-live="polite"></p>
                <div class="collection-actions watchlist-actions">
                  <button id="retryWatchlistButton" class="ghost-button compact hidden" type="button">重试</button>
                  <button id="clearWatchlistButton" class="ghost-button compact hidden" type="button">清空</button>
                </div>
              </div>
              <div id="watchlistList" class="collection-list watchlist-list" aria-label="待看列表"></div>
            </section>
          </div>
        </section>
      </section>
    </div>
  `;
}
