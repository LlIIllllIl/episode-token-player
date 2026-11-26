export function createPlayerTemplate() {
  return `
    <section id="playerPanel" class="player-grid hidden" aria-labelledby="playerDramaTitle">
      <header class="player-heading">
        <button class="player-heading-mascot mascot-trigger is-sulong" type="button" data-mascot="sulong" aria-label="打开素龙 AI 对话">
          <img
            src="/assets/img/decor/sulong-mascot-v3-sm.webp"
            srcset="/assets/img/decor/sulong-mascot-v3-sm.webp 240w, /assets/img/decor/sulong-mascot-v3.webp 468w"
            sizes="84px"
            width="240"
            height="240"
            loading="lazy"
            decoding="async"
            alt=""
          />
          <span class="mascot-speech" aria-live="polite"></span>
          <span class="mascot-burst" aria-hidden="true"><i></i><i></i><i></i></span>
        </button>
        <div class="player-heading-copy">
          <span class="player-kicker">NOW SHOWING</span>
          <h1 id="playerDramaTitle" class="player-drama-title">SANCTUARY</h1>
          <button id="watchlistButton" class="watchlist-toggle player-watchlist-toggle" type="button" aria-pressed="false">
            <span class="watchlist-icon" aria-hidden="true">☆</span><span class="watchlist-label">加入待看</span>
          </button>
        </div>
        <button class="player-heading-mascot mascot-trigger is-pangbao" type="button" data-mascot="pangbao" aria-label="打开胖宝 AI 对话">
          <img
            src="/assets/img/decor/pangbao-mascot-v4-sm.webp"
            srcset="/assets/img/decor/pangbao-mascot-v4-sm.webp 240w, /assets/img/decor/pangbao-mascot-v4.webp 468w"
            sizes="84px"
            width="240"
            height="240"
            loading="lazy"
            decoding="async"
            alt=""
          />
          <span class="mascot-speech" aria-live="polite"></span>
          <span class="mascot-burst" aria-hidden="true"><i></i><i></i><i></i></span>
        </button>
      </header>

      <article class="card player-card" aria-labelledby="nowTitle">
        <span class="player-tape" aria-hidden="true"></span>
        <div class="video-frame">
          <media-player
            id="player"
            class="vidstack-player"
            title="视频播放器"
            aria-label="视频播放器"
            preload="metadata"
            load="eager"
            playsinline
          >
            <media-provider></media-provider>
            <media-video-layout></media-video-layout>
          </media-player>
          <iframe
            id="webPlayer"
            class="web-player hidden"
            title="网页播放器"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowfullscreen
            referrerpolicy="no-referrer"
          ></iframe>
        </div>
        <div class="now-row">
          <div>
            <p class="muted">正在播放 · 胖宝陪看中</p>
            <h2 id="nowTitle">未选择</h2>
            <p id="playerStatus" class="player-status" role="status" aria-live="polite" aria-atomic="true">等待播放</p>
            <div id="playbackRecoveryActions" class="playback-recovery-actions hidden">
              <button id="retryPlaybackButton" type="button">重试本集</button>
              <button id="switchPlaybackSourceButton" type="button">切换播放源</button>
            </div>
          </div>
        </div>
      </article>

      <aside class="card playlist-card">
        <div class="source-header">
          <span id="playerSourceStatus" class="source-status muted hidden"></span>
          <div id="playerSourceList" class="player-source-list" role="tablist" aria-label="播放源" tabindex="0"></div>
        </div>
        <div class="episode-body">
          <div class="episode-head">
            <h3 id="episodeCount" class="muted">0 集</h3>
            <span class="episode-nav-hint" aria-hidden="true">集数目录</span>
          </div>
          <div id="episodeList" class="episode-list" role="listbox" aria-label="选集"></div>
        </div>
      </aside>
    </section>
  `;
}
