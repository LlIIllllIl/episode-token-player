export function createSearchTemplate() {
  return `
    <section id="searchPage" class="search-page hidden">
      <section class="card search-card">
        <div class="card-sticker card-sticker-purple" aria-hidden="true">TONIGHT</div>
        <div class="search-head">
          <div>
            <h3>今天捞点啥？</h3>
          </div>
          <div class="page-actions">
            <button
              id="openVodSourcesButton"
              class="ghost-button compact vod-source-trigger"
              type="button"
              aria-haspopup="dialog"
              aria-controls="vodSourceDrawer"
              aria-expanded="false"
            >
              <span>片源</span>
            </button>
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

export function createVodSourceDrawerTemplate() {
  return `
    <div id="vodSourceDrawer" class="vod-source-drawer" hidden>
      <section
        id="vodSourceDrawerPanel"
        class="vod-source-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vodSourceTitle"
        tabindex="-1"
      >
        <div class="vod-source-drawer-handle" aria-hidden="true"></div>
        <header class="vod-source-drawer-head">
          <h2 id="vodSourceTitle">采集片源</h2>
          <button
            id="closeVodSourceButton"
            class="vod-source-drawer-close"
            type="button"
            aria-label="关闭采集片源"
            title="关闭"
          >×</button>
        </header>

        <div class="vod-source-drawer-scroll">
          <section id="vodSourceListView" class="vod-source-list-view">
            <div class="vod-source-toolbar">
              <p id="vodSourceMessage" class="vod-source-message" aria-live="polite"></p>
              <button id="addVodSourceButton" class="ghost-button compact" type="button">新增</button>
            </div>
            <div id="vodSourceList" class="vod-source-list" aria-label="采集片源列表"></div>
          </section>

          <form id="vodSourceForm" class="vod-source-form" hidden>
            <div class="vod-source-form-head">
              <h3 id="vodSourceFormTitle">新增片源</h3>
              <button id="cancelVodSourceButton" class="ghost-button compact" type="button">返回列表</button>
            </div>

            <div class="vod-source-field-grid">
              <label class="vod-source-field">
                <span>来源名称</span>
                <input id="vodSourceName" name="name" type="text" maxlength="120" autocomplete="off" required />
              </label>
              <label class="vod-source-field">
                <span>来源 ID</span>
                <input id="vodSourceId" name="sourceId" type="text" maxlength="32" pattern="[a-z][a-z0-9_-]{0,31}" autocomplete="off" required />
              </label>
              <label class="vod-source-field vod-source-field-wide">
                <span>采集 API 地址</span>
                <input id="vodSourceApiBaseUrl" name="apiBaseUrl" type="url" inputmode="url" autocomplete="url" required />
              </label>
              <label class="vod-source-field">
                <span>搜索优先级</span>
                <input id="vodSourcePriority" name="priority" type="number" min="0" max="10000" step="1" value="100" required />
              </label>
              <label class="vod-source-check vod-source-enabled">
                <input id="vodSourceEnabled" name="enabled" type="checkbox" checked />
                <span>参与搜索</span>
              </label>
            </div>

            <fieldset class="vod-source-fieldset">
              <legend>请求方式</legend>
              <div class="vod-source-segmented">
                <label>
                  <input name="transportMode" type="radio" value="direct" checked />
                  <span>直连</span>
                </label>
                <label>
                  <input name="transportMode" type="radio" value="proxy" />
                  <span>代理池</span>
                </label>
              </div>
            </fieldset>

            <fieldset id="vodSourceProxyFields" class="vod-source-fieldset" hidden>
              <legend>竞速策略</legend>
              <label class="vod-source-check">
                <input id="vodSourceHedgeEnabled" name="hedgeEnabled" type="checkbox" checked />
                <span>启用出口竞速</span>
              </label>
              <div id="vodSourceHedgeFields" class="vod-source-field-grid vod-source-subfields">
                <label class="vod-source-field">
                  <span>启动间隔（毫秒）</span>
                  <input id="vodSourceHedgeDelayMs" name="hedgeDelayMs" type="number" min="0" max="60000" step="1" value="300" required />
                </label>
                <label class="vod-source-field">
                  <span>最大出口数</span>
                  <input id="vodSourceHedgeMaxProxies" name="hedgeMaxProxies" type="number" min="1" max="10" step="1" value="5" required />
                </label>
              </div>
            </fieldset>

            <fieldset class="vod-source-fieldset">
              <legend>公开站搜索</legend>
              <label class="vod-source-check">
                <input id="vodSourcePublicSearchEnabled" name="publicSearchEnabled" type="checkbox" />
                <span>启用演员搜索补充</span>
              </label>
              <label id="vodSourcePublicSearchField" class="vod-source-field vod-source-public-origin" hidden>
                <span>公开站点</span>
                <input id="vodSourcePublicSearchOrigin" name="publicSearchOrigin" type="url" inputmode="url" autocomplete="url" />
              </label>
            </fieldset>

            <p id="vodSourceFormMessage" class="vod-source-message" aria-live="polite"></p>
            <div class="vod-source-form-actions">
              <button id="saveVodSourceButton" type="submit">保存片源</button>
              <button id="discardVodSourceButton" class="ghost-button" type="button">取消</button>
            </div>
          </form>
        </div>
      </section>
    </div>
  `;
}
