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

        <section id="recentSection" class="recent-section hidden" aria-labelledby="recentTitle">
          <div class="recent-head">
            <div>
              <h4 id="recentTitle">最近播放</h4>
              <p id="recentMessage" class="recent-message" aria-live="polite"></p>
            </div>
            <div class="recent-actions">
              <button id="retryRecentButton" class="ghost-button compact hidden" type="button">重试</button>
              <button id="clearRecentButton" class="ghost-button compact hidden" type="button">清空</button>
            </div>
          </div>
          <div id="recentList" class="recent-list"></div>
        </section>

        <div id="searchResults" class="search-results hidden"></div>
      </section>
    </section>
  `;
}
