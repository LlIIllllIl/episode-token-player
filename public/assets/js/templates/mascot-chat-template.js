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
            <img id="mascotChatAvatar" src="/assets/img/decor/sulong-mascot-v3-sm.webp" width="74" height="74" decoding="async" alt="" />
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
          <div id="mascotChatImagePreviews" class="mascot-chat-image-previews" hidden></div>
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
          <input
            id="mascotChatImageInput"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            hidden
            aria-label="选择图片"
          />
          <button
            id="mascotChatImageButton"
            class="mascot-chat-icon-button"
            type="button"
            aria-label="添加图片"
            title="添加图片"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6zm3-1a1 1 0 0 0-1 1v8.586l2.293-2.293a1 1 0 0 1 1.414 0L11 14.586l4.293-4.293a1 1 0 0 1 1.414 0L19 12.586V6a1 1 0 0 0-1-1H6zm12 12a1 1 0 0 0 1-1v-.586l-3.293-3.293-4.293 4.293a1 1 0 0 1-1.414 0L8 13.414 5 16.414V18a1 1 0 0 0 1 1h12zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"/></svg>
          </button>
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
