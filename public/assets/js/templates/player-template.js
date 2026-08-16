export function createPlayerTemplate() {
  return `
    <section id="playerPanel" class="player-grid hidden">
      <header class="player-heading">
        <button class="player-heading-mascot mascot-trigger is-sulong" type="button" data-mascot="sulong" aria-label="打开素龙 AI 对话">
          <img src="/assets/img/decor/sulong-mascot-v3.webp" alt="" />
          <span class="mascot-speech" aria-live="polite"></span>
          <span class="mascot-burst" aria-hidden="true"><i></i><i></i><i></i></span>
        </button>
        <div>
          <span class="player-kicker">NOW SHOWING</span>
          <h1 id="playerDramaTitle" class="player-drama-title">SANCTUARY</h1>
        </div>
        <button class="player-heading-mascot mascot-trigger is-pangbao" type="button" data-mascot="pangbao" aria-label="打开胖宝 AI 对话">
          <img src="/assets/img/decor/pangbao-mascot-v4.webp" alt="" />
          <span class="mascot-speech" aria-live="polite"></span>
          <span class="mascot-burst" aria-hidden="true"><i></i><i></i><i></i></span>
        </button>
      </header>

      <article class="card player-card">
        <span class="player-tape" aria-hidden="true"></span>
        <div class="video-frame">
          <video id="player" controls preload="metadata" playsinline></video>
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
          </div>
          <div class="quick-controls" aria-label="快捷控制">
            <button id="prevButton" class="ghost-button" type="button">向钱看</button>
            <button id="nextButton" type="button">向厚看</button>
          </div>
        </div>
      </article>

      <aside class="card playlist-card">
        <div class="source-header">
          <span id="playerSourceStatus" class="source-status muted hidden"></span>
          <div id="playerSourceList" class="player-source-list"></div>
        </div>
        <div class="episode-body">
          <div class="episode-head">
            <h3 id="episodeCount" class="muted">0 集</h3>
          </div>
          <div id="episodeList" class="episode-list"></div>
        </div>
      </aside>
    </section>
  `;
}
