import { X } from "lucide-preact";
import { chatFeedContext, dismissChatFeedContext } from "../../stores/chat";
import { PlatformMark, platformLabel } from "../primitives/PlatformMark";

export function ChatFeedContextPill() {
  const context = chatFeedContext.value;
  if (!context) {
    return null;
  }
  return (
    <div class="chat-context-pill is-feed" role="status">
      <span class="chat-context-icon" aria-hidden="true">
        <PlatformMark platform={context.platform} size={15} />
      </span>
      <span class="chat-context-copy">
        <small>
          正在浏览 · {context.idolName} · {platformLabel(context.platform)}
          {context.publishedAtText ? ` · ${context.publishedAtText}` : ""}
        </small>
        <strong>{context.excerpt}</strong>
      </span>
      <button
        type="button"
        class="chat-context-dismiss"
        aria-label="移除当前动态上下文"
        onClick={dismissChatFeedContext}
      >
        <X size={14} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );
}
