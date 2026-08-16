export function createMascotChatTemplate() {
  return `
    <div id="mascotChat" class="mascot-chat" hidden>
      <section
        id="mascotChatDialog"
        class="mascot-chat-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mascotChatTitle"
        data-persona="sulong"
      >
        <header class="mascot-chat-header">
          <div class="mascot-chat-portrait" aria-hidden="true">
            <img id="mascotChatAvatar" src="/assets/img/decor/sulong-mascot-v3.webp" alt="" />
            <span class="mascot-chat-soundwave"><i></i><i></i><i></i><i></i></span>
          </div>
          <div class="mascot-chat-heading">
            <h2 id="mascotChatTitle">和素龙聊聊</h2>
          </div>
          <button
            id="mascotChatClose"
            class="mascot-chat-icon-button"
            type="button"
            aria-label="关闭对话"
            title="关闭对话"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>

        <div class="mascot-chat-toolbar">
          <p id="mascotChatStatus" class="mascot-chat-status" aria-live="polite"></p>
          <button id="mascotChatNew" class="mascot-chat-text-button" type="button">
            新对话
          </button>
        </div>

        <div
          id="mascotChatMessages"
          class="mascot-chat-messages"
          role="log"
          aria-live="polite"
          aria-relevant="additions text"
          tabindex="0"
        ></div>

        <form id="mascotChatForm" class="mascot-chat-composer">
          <label class="mascot-chat-input-wrap" for="mascotChatInput">
            <span class="mascot-chat-input-label">传句话</span>
            <textarea
              id="mascotChatInput"
              rows="1"
              maxlength="3000"
              enterkeyhint="send"
              placeholder="想聊点什么？"
            ></textarea>
          </label>
          <button id="mascotChatSend" class="mascot-chat-send" type="submit">
            <span>发送</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h14M13 6l6 6-6 6" /></svg>
          </button>
          <button id="mascotChatStop" class="mascot-chat-stop" type="button" hidden>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1" /></svg>
            <span>停下</span>
          </button>
        </form>
      </section>
    </div>
  `;
}
