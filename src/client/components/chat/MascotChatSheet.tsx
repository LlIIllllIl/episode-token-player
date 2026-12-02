import { safeActionUrl } from "@legacy/features/context-menu.js";
import { renderMarkdownInto } from "@legacy/features/mascot-markdown.js";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MASCOT_QUICK_PROMPTS } from "../../features/companion";
import {
  DUAL_SPEAKER_NAMES,
  parseDualSegments,
  stripDualPrefixes,
  type DualSegment,
} from "../../features/dualChat";
import {
  activeChatMode,
  activePersona,
  addPendingImageFiles,
  chatBusy,
  chatHistories,
  chatOpen,
  chatPageBusy,
  chatStatus,
  chatWatchContext,
  clearChatConversation,
  closeChat,
  dismissChatWatchContext,
  DUAL_PERSONA,
  loadChatSearchPage,
  MAX_USER_IMAGES,
  pendingImages,
  PERSONAS,
  removePendingImage,
  sendChatMessage,
  speakingMessageId,
  speechSupported,
  stopChatGeneration,
  switchChatMode,
  switchChatPersona,
  toggleSpeakMessage,
  toggleSpeakSegment,
  type ChatMode,
  type ChatWatchContext,
} from "../../stores/chat";
import { selectSearchResult } from "../../stores/player";
import type { ChatMessage } from "../../types";

function MarkdownBubble({ content }: { content: string }) {
  const bubbleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (bubbleRef.current) {
      renderMarkdownInto(bubbleRef.current, content);
    }
  }, [content]);

  return <div ref={bubbleRef} class="mascot-chat-message-bubble" />;
}

function watchContextLabel(context: ChatWatchContext): string {
  const drama = context.dramaName ? `《${context.dramaName}》` : "";
  const episode = context.episodeTitle || context.progressText || "";
  return `${drama}${episode}` || "当前在看";
}

export function MascotChatSheet() {
  const open = chatOpen.value;
  const persona = activePersona.value;
  const mode = activeChatMode.value;
  const dualMode = mode === "dual_theater";
  const config = dualMode ? DUAL_PERSONA : PERSONAS[persona];
  const historyKey = dualMode ? "dual" : persona;
  const messages = chatHistories.value[historyKey] || [];
  const watchContext = chatWatchContext.value;
  const busy = chatBusy.value;
  const pageBusy = chatPageBusy.value;
  const status = chatStatus.value;
  const images = pendingImages.value;
  const speakingId = speakingMessageId.value;
  const canSpeak = speechSupported.value;

  const modeOptions: Array<{ key: string; label: string; mode: ChatMode; persona: "sulong" | "pangbao" }> = [
    { key: "sulong", label: "素龙", mode: "single", persona: "sulong" },
    { key: "pangbao", label: "胖宝", mode: "single", persona: "pangbao" },
    { key: "dual", label: "双宝同屏", mode: "dual_theater", persona: "sulong" },
  ];

  const selectMode = (option: typeof modeOptions[number]) => {
    if (busy) {
      return;
    }
    if (option.mode === "dual_theater") {
      if (typeof switchChatMode === "function") {
        switchChatMode("dual_theater");
      }
    } else if (typeof switchChatPersona === "function") {
      switchChatPersona(option.persona);
    }
  };

  const [draft, setDraft] = useState("");
  const headingId = useId();
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    previousFocusRef.current =
      typeof document !== "undefined" && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeChat();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus?.({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open || !messagesRef.current) {
      return;
    }
    messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
  }, [open, messages.length, messages[messages.length - 1]?.content]);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!open || !textarea) return;
    textarea.style.height = "auto";
    const borderHeight = textarea.offsetHeight - textarea.clientHeight;
    textarea.style.height = `${Math.min(120, textarea.scrollHeight + borderHeight)}px`;
    textarea.style.overflowY = textarea.scrollHeight + borderHeight > 120 ? "auto" : "hidden";
  }, [open, draft]);

  if (!open) {
    return null;
  }

  const handleAttachFiles = async (files: FileList | File[] | null | undefined) => {
    if (!files || files.length === 0) {
      return;
    }
    await addPendingImageFiles(Array.from(files));
  };

  const handleSubmit = (event?: Event) => {
    event?.preventDefault();
    if (busy) {
      return;
    }
    const text = draft;
    if (!text.trim() && images.length === 0) {
      return;
    }
    setDraft("");
    void sendChatMessage(text);
  };

  const renderSpeakerButton = (
    segmentId: string,
    speechText: string,
    label: string,
  ) => {
    const segmentSpeaking = speakingId === segmentId;
    return (
      <button
        type="button"
        class={`mascot-chat-speak${segmentSpeaking ? " is-speaking" : ""}`}
        aria-label={segmentSpeaking ? `停止朗读${label}` : `朗读${label}`}
        title={segmentSpeaking ? "停止朗读" : "朗读"}
        onClick={() => {
          if (typeof toggleSpeakSegment === "function") {
            toggleSpeakSegment(segmentId, speechText);
          }
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
      </button>
    );
  };

  const renderDualBubbles = (message: ChatMessage) => {
    const segments: DualSegment[] = parseDualSegments(
      message.content || (message.streaming ? "…" : ""),
    );
    return (
      <div class="mascot-chat-dual-stream">
        {segments.map((segment) => {
          const speakerName = DUAL_SPEAKER_NAMES[segment.speaker];
          const speechText = segment.speaker === "combined"
            ? stripDualPrefixes(segment.text)
            : segment.text;
          const segmentId = `${message.id}-${segment.id}`;
          return (
            <div key={segmentId} class={`mascot-chat-dual-bubble is-${segment.speaker}`}>
              <span class="mascot-chat-dual-speaker">{speakerName}</span>
              <MarkdownBubble content={segment.text || (message.streaming ? "…" : "")} />
              {canSpeak && !message.streaming && speechText.trim()
                ? renderSpeakerButton(segmentId, speechText, speakerName)
                : null}
            </div>
          );
        })}
      </div>
    );
  };

  const renderMessageItem = (message: ChatMessage) => {
    const isUser = message.role === "user";
    const isSpeaking = speakingId === message.id;

    return (
      <article
        key={message.id}
        class={`mascot-chat-message ${isUser ? "is-user" : "is-assistant"}${message.error ? " is-error" : ""}${dualMode && !isUser ? " is-dual" : ""}`}
      >
        <span class="mascot-chat-message-label">{isUser ? "我" : config.name}</span>

        {message.images && message.images.length > 0 ? (
          <div class="mascot-chat-image">
            {message.images.map((src, idx) => (
              <img key={idx} src={src} alt={`附件图片 ${idx + 1}`} />
            ))}
          </div>
        ) : null}

        {isUser ? (
          message.content ? <div class="mascot-chat-message-bubble">{message.content}</div> : null
        ) : dualMode ? (
          renderDualBubbles(message)
        ) : (
          <>
            {(message.content || message.streaming) ? (
              <MarkdownBubble content={message.content || "…"} />
            ) : null}
            {canSpeak && !message.streaming && message.content.trim() ? (
              <button
                type="button"
                class={`mascot-chat-speak${isSpeaking ? " is-speaking" : ""}`}
                aria-label={isSpeaking ? "停止朗读" : "朗读这条回复"}
                title={isSpeaking ? "停止朗读" : "朗读"}
                onClick={() => toggleSpeakMessage(message)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </svg>
              </button>
            ) : null}
          </>
        )}

        {message.noteText ? (
          <span class={message.noteClass || "mascot-chat-status"}>{message.noteText}</span>
        ) : null}

        {message.searches && message.searches.length > 0 ? (
          <div class="mascot-chat-results">
            {message.searches.map((group, groupIndex) => {
              const pagination = group.pagination;
              const isGroupBusy = Boolean(group.paging || pageBusy);
              return (
                <div key={`${group.keyword}-${groupIndex}`} class="mascot-chat-results">
                  <div class="mascot-chat-result-list">
                    {group.results.map((item) => {
                      const cover = safeActionUrl(item.cover || "");
                      return (
                        <button
                          key={item.detailUrl}
                          type="button"
                          class="mascot-chat-result-card"
                          onClick={() => {
                            closeChat();
                            void selectSearchResult(item);
                          }}
                        >
                          {cover ? (
                            <img
                              class="mascot-chat-result-cover"
                              src={cover}
                              alt={item.title}
                              loading="lazy"
                              decoding="async"
                            />
                          ) : null}
                          <div class="mascot-chat-result-info">
                            <span class="mascot-chat-result-title">{item.title}</span>
                            {item.remark || item.meta ? (
                              <span class="mascot-chat-result-meta">
                                {[item.remark, item.meta].filter(Boolean).join(" · ")}
                              </span>
                            ) : null}
                            {item.actors ? (
                              <span class="mascot-chat-result-actors">{item.actors}</span>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {pagination && (pagination.previous || pagination.next) ? (
                    <div class="mascot-chat-pagination">
                      <span>
                        {`「${group.keyword}」第 ${pagination.currentPage || 1} / ${pagination.totalPages || 1} 页`}
                      </span>
                      <div class="collection-actions">
                        <button
                          type="button"
                          class="btn btn-ghost btn-compact"
                          disabled={!pagination.previous || isGroupBusy}
                          onClick={() => {
                            if (pagination.previous) {
                              void loadChatSearchPage(message.id, groupIndex, pagination.previous);
                            }
                          }}
                        >
                          上一页
                        </button>
                        <button
                          type="button"
                          class="btn btn-ghost btn-compact"
                          disabled={!pagination.next || isGroupBusy}
                          onClick={() => {
                            if (pagination.next) {
                              void loadChatSearchPage(message.id, groupIndex, pagination.next);
                            }
                          }}
                        >
                          下一页
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </article>
    );
  };

  return (
    <div
      class="mascot-chat"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          closeChat();
        }
      }}
    >
      <section
        class="mascot-chat-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        data-persona={dualMode ? "dual" : persona}
      >
        <header class="mascot-chat-header">
          <div class={`mascot-chat-portrait${speakingId ? " is-speaking" : ""}${dualMode ? " is-dual" : ""}`}>
            <img src={config.avatar} alt={config.name} />
            {dualMode ? (
              <img class="mascot-chat-portrait-second" src={PERSONAS.pangbao.avatar} alt="胖宝" />
            ) : null}
            <span class="mascot-chat-soundwave" aria-hidden="true"><i /><i /><i /><i /></span>
          </div>
          <div class="mascot-chat-heading">
            <h2 id={headingId}>{config.title}</h2>
          </div>
          <button
            type="button"
            class="btn sheet-close"
            style={{ color: "var(--ink-strong)", borderColor: "var(--border-subtle)" }}
            aria-label="关闭对话"
            title="关闭对话"
            onClick={closeChat}
          >
            ×
          </button>
        </header>

        <div class="mascot-chat-modebar" role="tablist" aria-label="聊天模式">
          {modeOptions.map((option) => {
            const active = option.mode === "single"
              ? !dualMode && persona === option.persona
              : dualMode;
            return (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={active}
                class={`mascot-chat-mode${active ? " is-active" : ""}`}
                disabled={busy}
                onClick={() => selectMode(option)}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <div class="mascot-chat-toolbar">
          <span class="mascot-chat-status" data-type={status.tone || undefined} role="status">
            {status.text}
          </span>
          <div class="mascot-chat-toolbar-actions">
            {!dualMode ? (
              <button
                type="button"
                class="btn btn-ghost btn-compact mascot-chat-persona-switch"
                disabled={busy}
                onClick={() => {
                  if (typeof switchChatPersona === "function") {
                    switchChatPersona(persona === "sulong" ? "pangbao" : "sulong");
                  }
                }}
              >
                {persona === "sulong" ? "换胖宝" : "换素龙"}
              </button>
            ) : null}
            <button
              type="button"
              class="btn btn-ghost btn-compact"
              disabled={messages.length === 0 || busy}
              onClick={() => void clearChatConversation()}
            >
              新对话
            </button>
          </div>
        </div>

        <div ref={messagesRef} class="mascot-chat-messages">
          {messages.length === 0 ? (
            <>
              <div class="mascot-chat-welcome">
                <span class="mascot-chat-welcome-mark" aria-hidden="true">
                  {config.name.slice(0, 1)}
                </span>
                <div>
                  <strong>{config.name}</strong>
                  <p>{config.greeting}</p>
                </div>
              </div>
              {(() => {
                const quickPrompts = (typeof MASCOT_QUICK_PROMPTS !== "undefined" ? MASCOT_QUICK_PROMPTS[persona] : undefined) || [];
                return quickPrompts.length > 0 ? (
                  <div class="mascot-chat-prompts" role="group" aria-label="快捷开场提问">
                    {quickPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        class="mascot-chat-prompt-chip"
                        disabled={busy}
                        onClick={() => {
                          if (!busy && typeof sendChatMessage === "function") {
                            void sendChatMessage(prompt);
                          }
                        }}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                ) : null;
              })()}
            </>
          ) : (
            messages.map(renderMessageItem)
          )}
        </div>

        <form
          class="mascot-chat-composer"
          onSubmit={handleSubmit}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            void handleAttachFiles(event.dataTransfer?.files);
          }}
        >
          {watchContext ? (
            <div class="mascot-chat-watch-context">
              <span>{`🎬 结合当前：${watchContextLabel(watchContext)}`}</span>
              <button
                type="button"
                class="mascot-chat-watch-context-close"
                aria-label="取消结合当前剧集"
                onClick={() => {
                  if (typeof dismissChatWatchContext === "function") {
                    dismissChatWatchContext();
                  }
                }}
              >
                ×
              </button>
            </div>
          ) : null}

          {images.length > 0 ? (
            <div class="mascot-chat-image-previews">
              {images.map((image) => (
                <div key={image.id} class="mascot-chat-image-preview">
                  <img src={image.dataUrl} alt="待发送图片" />
                  <button
                    type="button"
                    class="mascot-chat-image-remove"
                    aria-label="移除图片"
                    onClick={() => removePendingImage(image.id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          <div class="mascot-chat-input-wrap">
            <span class="mascot-chat-input-label">发消息</span>
            <textarea
              ref={textareaRef}
              rows={1}
              placeholder={config.placeholder}
              value={draft}
              onInput={(event) => setDraft(event.currentTarget.value)}
              onPaste={(event) => {
                const files = event.clipboardData?.files;
                if (files && files.length > 0) {
                  event.preventDefault();
                  void handleAttachFiles(files);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                  event.preventDefault();
                  handleSubmit();
                }
              }}
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            class="hidden"
            onChange={(event) => {
              void handleAttachFiles(event.currentTarget.files);
              event.currentTarget.value = "";
            }}
          />

          <button
            type="button"
            class="btn btn-ghost btn-icon mascot-chat-icon-button"
            aria-label="添加图片"
            title="添加图片"
            disabled={busy || images.length >= MAX_USER_IMAGES}
            onClick={() => fileInputRef.current?.click()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
          </button>

          {busy ? (
            <button
              type="button"
              class="mascot-chat-stop"
              aria-label="停止生成"
              onClick={stopChatGeneration}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
              <span>停止</span>
            </button>
          ) : (
            <button
              type="submit"
              class="mascot-chat-send"
              aria-label="发送消息"
              disabled={!draft.trim() && images.length === 0}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <line x1="22" y1="2" x2="11" y2="13" />
                <polygon points="22 2 15 22 11 13 2 9 22 2" />
              </svg>
              <span>发送</span>
            </button>
          )}
        </form>
      </section>
    </div>
  );
}
