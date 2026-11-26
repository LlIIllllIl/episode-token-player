export function createHeroTemplate() {
  return `
    <section class="hero">
      <div class="hero-stage">
        <div class="stage-light-row" aria-hidden="true">
          <i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>
        </div>
        <figure class="hero-mascot hero-mascot-sulong">
          <button class="mascot-trigger" type="button" data-mascot="sulong" aria-label="打开素龙 AI 对话">
            <img
              src="/assets/img/decor/sulong-mascot-v3-sm.webp"
              srcset="/assets/img/decor/sulong-mascot-v3-sm.webp 240w, /assets/img/decor/sulong-mascot-v3.webp 468w"
              sizes="(max-width: 760px) 78px, 218px"
              width="468"
              height="468"
              decoding="async"
              alt="粉色小恐龙素龙"
            />
            <span class="mascot-speech" aria-live="polite"></span>
            <span class="mascot-burst" aria-hidden="true"><i></i><i></i><i></i></span>
          </button>
        </figure>
        <div class="hero-copy">
          <span class="hero-kicker">發發的放映室</span>
          <h1 id="pageTitle">SANCTUARY</h1>
          <p id="heroHint" class="hint hidden"></p>
        </div>
        <figure class="hero-mascot hero-mascot-pangbao">
          <button class="mascot-trigger" type="button" data-mascot="pangbao" aria-label="打开胖宝 AI 对话">
            <img
              src="/assets/img/decor/pangbao-mascot-v4-sm.webp"
              srcset="/assets/img/decor/pangbao-mascot-v4-sm.webp 240w, /assets/img/decor/pangbao-mascot-v4.webp 468w"
              sizes="(max-width: 760px) 78px, 234px"
              width="468"
              height="468"
              decoding="async"
              alt="坐着的紫色小熊胖宝"
            />
            <span class="mascot-speech" aria-live="polite"></span>
            <span class="mascot-burst" aria-hidden="true"><i></i><i></i><i></i></span>
          </button>
        </figure>
        <div class="stage-light-row stage-light-row-bottom" aria-hidden="true">
          <i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>
        </div>
      </div>
    </section>
  `;
}
