import { useEffect, useRef, useState } from "preact/hooks";
import "../../styles/chat.css";
import {
  ImagePlus,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-preact";
import { takePendingCompanionChat } from "../../stores/companion";
import {
  DUAL_PERSONA,
  MAX_USER_IMAGES,
  PERSONAS,
  activeChatMode,
  activePersona,
  addPendingImageFiles,
  chatBusy,
  chatFeedContext,
  chatHistories,
  chatStatus,
  chatWatchContext,
  clearChatConversation,
  closeChatSheet,
  openChatSheet,
  pendingImages,
  removePendingImage,
  sendChatMessage,
  stopChatGeneration,
  switchChatMode,
  switchChatPersona,
} from "../../stores/chat";
import { requestPlayFromSearch } from "../../stores/playRequest";
import { isSheetOpen } from "../../stores/sheets";
import { BottomSheet } from "../primitives/BottomSheet";
import { ImageWithFallback } from "../primitives/ImageWithFallback";
import { ChatFeedContextPill } from "./ChatFeedContextPill";
import { ChatMessageItem } from "./ChatMessageItem";
import { ChatWatchContextPill } from "./ChatWatchContextPill";
import type { SearchResultItem } from "../../types";

function quickPrompts(): string[] {
  if (chatFeedContext.value) {
    return ["解读这条动态的彩蛋", "陪我夸夸这条动态", "写成一句应援口号"];
  }
  if (chatWatchContext.value) {
    return ["这一集有什么彩蛋？", "陪我吐槽这段剧情", "来一句追剧应援"];
  }
  return ["今晚有什么好剧推荐？", "来一句双宝应援口号", "聊聊最近的高能剧情"];
}

export function MascotChatSheet() {
  const open = isSheetOpen("chat");
  const mode = activeChatMode.value;
  const persona = activePersona.value;
  const key = mode === "dual_theater" ? "dual" : persona;
  const messages = chatHistories.value[key] || [];
  const busy = chatBusy.value;
  const status = chatStatus.value;
  const personaInfo = mode === "dual_theater" ? DUAL_PERSONA : PERSONAS[persona];
  const hasContext = Boolean(chatWatchContext.value || chatFeedContext.value);
  const prompts = quickPrompts();
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastContentLength = messages[messages.length - 1]?.content.length || 0;

  useEffect(() => {
    if (!open) {
      return;
    }
    const pending = takePendingCompanionChat();
    if (pending) {
      openChatSheet({
        persona: pending.persona === "pangbao" ? "pangbao" : "sulong",
        mode: pending.mode,
        watchContext: pending.context,
      });
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const list = listRef.current;
    if (!list) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      list.scrollTo({ top: list.scrollHeight, behavior: messages.length > 1 ? "smooth" : "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, messages.length, lastContentLength, busy]);

  const submit = async (text: string) => {
    const value = String(text || "").trim();
    if ((!value && pendingImages.value.length === 0) || busy) {
      return;
    }
    setDraft("");
    await sendChatMessage(value);
  };

  const chooseFile = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files || []);
    input.value = "";
    if (files.length > 0) {
      void addPendingImageFiles(files);
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) {
      return;
    }
    event.preventDefault();
    void submit(draft);
  };

  const pickResult = (item: SearchResultItem) => {
    closeChatSheet();
    requestPlayFromSearch(item);
  };

  const composer = (
    <div class="chat-composer">
      {pendingImages.value.length > 0 ? (
        <div class="chat-pending-images" aria-label="待发送图片">
          {pendingImages.value.map((image) => (
            <span key={image.id} class="chat-pending-image">
              <img src={image.dataUrl} alt="待发送图片预览" decoding="async" />
              <button
                type="button"
                aria-label="移除这张图片"
                onClick={() => removePendingImage(image.id)}
              >
                <X size={12} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </span>
          ))}
          <small class="numeric">{pendingImages.value.length}/{MAX_USER_IMAGES}</small>
        </div>
      ) : null}

      <div class="chat-composer-row">
        <button
          type="button"
          class="chat-attach-btn"
          aria-label="添加图片"
          title="添加图片"
          onClick={chooseFile}
          disabled={busy || pendingImages.value.length >= MAX_USER_IMAGES}
        >
          <ImagePlus size={19} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          multiple
          hidden
          onChange={handleFileChange}
        />
        <textarea
          class="chat-input"
          value={draft}
          rows={1}
          maxLength={3000}
          placeholder={personaInfo.placeholder}
          aria-label="输入聊天内容"
          onInput={(event) => setDraft((event.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={handleKeyDown}
        />
        {busy ? (
          <button
            type="button"
            class="chat-send-btn is-stop"
            aria-label="停止生成"
            onClick={stopChatGeneration}
          >
            <Square size={16} strokeWidth={1.8} fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            class="chat-send-btn"
            aria-label="发送消息"
            disabled={!draft.trim() && pendingImages.value.length === 0}
            onClick={() => void submit(draft)}
          >
            <Send size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        )}
      </div>
      <div class="chat-composer-live" role="status" aria-live="polite">
        {status.text ? (
          <p class={`chat-composer-status${status.tone ? ` is-${status.tone}` : ""}`}>
            {status.text}
          </p>
        ) : null}
      </div>
    </div>
  );

  return (
    <BottomSheet
      open={open}
      title={mode === "dual_theater" ? DUAL_PERSONA.title : PERSONAS[persona].title}
      onClose={closeChatSheet}
      tier="modal"
      tall
      class="mascot-chat-sheet"
      footer={composer}
    >
      <div class="chat-sheet-toolbar">
        <div class="chat-persona-tabs" role="group" aria-label="切换 AI 应援角色">
          <button
            type="button"
            class={`chat-persona-tab${mode === "single" && persona === "sulong" ? " is-active" : ""}`}
            aria-pressed={mode === "single" && persona === "sulong" ? "true" : "false"}
            disabled={busy}
            onClick={() => switchChatPersona("sulong")}
          >
            <span class="chat-persona-avatar" aria-hidden="true">
              <ImageWithFallback src={PERSONAS.sulong.avatar} alt="" fallbackLabel="素龙" width={26} height={26} />
            </span>
            素龙
          </button>
          <button
            type="button"
            class={`chat-persona-tab${mode === "single" && persona === "pangbao" ? " is-active" : ""}`}
            aria-pressed={mode === "single" && persona === "pangbao" ? "true" : "false"}
            disabled={busy}
            onClick={() => switchChatPersona("pangbao")}
          >
            <span class="chat-persona-avatar" aria-hidden="true">
              <ImageWithFallback src={PERSONAS.pangbao.avatar} alt="" fallbackLabel="胖宝" width={26} height={26} />
            </span>
            胖宝
          </button>
          <button
            type="button"
            class={`chat-persona-tab is-dual${mode === "dual_theater" ? " is-active" : ""}`}
            aria-pressed={mode === "dual_theater" ? "true" : "false"}
            disabled={busy}
            onClick={() => switchChatMode("dual_theater")}
          >
            <span class="chat-persona-avatar is-dual" aria-hidden="true">
              <Sparkles size={14} strokeWidth={1.5} />
            </span>
            双宝同屏
          </button>
        </div>
        <button
          type="button"
          class="chat-new-btn"
          aria-label="开启新对话"
          title="开启新对话"
          disabled={busy || messages.length === 0}
          onClick={() => void clearChatConversation()}
        >
          <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      <ChatWatchContextPill />
      <ChatFeedContextPill />

      {messages.length === 0 ? (
        <section class="chat-greeting" aria-label={`${personaInfo.name} 快捷开始`}>
          <span class="chat-greeting-avatar" aria-hidden="true">
            <ImageWithFallback
              src={personaInfo.avatar}
              alt=""
              fallbackLabel={personaInfo.name}
              width={56}
              height={56}
            />
          </span>
          <strong>{personaInfo.name}</strong>
          <div class="chat-greeting-prompts" role="group" aria-label="快捷提问">
            {prompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                class="chat-quick-chip"
                disabled={busy}
                onClick={() => void submit(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        </section>
      ) : hasContext ? (
        <div class="chat-quick-row" role="group" aria-label="快捷提问">
          {prompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              class="chat-quick-chip"
              disabled={busy}
              onClick={() => void submit(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
      ) : null}

      <div
        ref={listRef}
        class="chat-message-list"
        role="log"
        aria-live="polite"
        aria-busy={busy ? "true" : "false"}
      >
        {messages.map((message) => (
          <ChatMessageItem key={message.id} message={message} onPickResult={pickResult} />
        ))}
      </div>

    </BottomSheet>
  );
}
