import { createAuthTemplate } from "./auth-template.js?v=auth-message-fix-20260705";
import { createHeroTemplate } from "./hero-template.js?v=chat-result-scroll-20260816";
import { createMascotChatTemplate } from "./mascot-chat-template.js?v=chat-result-scroll-20260816";
import { createPlayerTemplate } from "./player-template.js?v=watchlist-20260823";
import {
  createLibraryDrawerTemplate,
  createSearchTemplate,
  createVodSourceDrawerTemplate,
} from "./search-template.js?v=vod-source-manager-20260828";
import { createUpdateAnnouncementTemplate } from "./update-announcement-template.js?v=announcement-db-20260805";

export function renderAppShell(root = document.querySelector("#app")) {
  if (!root) {
    throw new Error("缺少 #app 挂载节点");
  }

  root.innerHTML = `
    <main class="shell">
      <canvas id="ambientCanvas" class="ambient-canvas" aria-hidden="true"></canvas>
      <div class="scene-rails" aria-hidden="true">
        <span class="scene-rail scene-rail-pink"></span>
        <span class="scene-rail scene-rail-purple"></span>
      </div>
      <div class="ambient-doodles" aria-hidden="true">
        <span class="ambient-star ambient-star-one">✦</span>
        <span class="ambient-star ambient-star-two">✧</span>
        <span class="ambient-heart">♥</span>
        <span class="ambient-squiggle"></span>
      </div>
      <div class="global-actions">
        <button id="backSearchButton" class="ghost-button compact toolbar-button hidden" type="button">码头</button>
        <span class="toolbar-brand" aria-hidden="true">SANCTUARY</span>
        <button id="logoutButton" class="ghost-button compact toolbar-button hidden" type="button">跑路</button>
      </div>
      ${createHeroTemplate()}
      ${createAuthTemplate()}
      ${createSearchTemplate()}
      ${createPlayerTemplate()}
    </main>
    ${createLibraryDrawerTemplate()}
    ${createVodSourceDrawerTemplate()}
    ${createUpdateAnnouncementTemplate()}
    ${createMascotChatTemplate()}
  `;
}
