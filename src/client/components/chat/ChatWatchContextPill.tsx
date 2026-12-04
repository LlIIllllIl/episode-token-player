import { Clapperboard, X } from "lucide-preact";
import { chatWatchContext, dismissChatWatchContext } from "../../stores/chat";

export function ChatWatchContextPill() {
  const context = chatWatchContext.value;
  if (!context) {
    return null;
  }
  const detail = [context.episodeTitle, context.progressText].filter(Boolean).join(" · ");

  return (
    <div class="chat-context-pill is-watch" role="status" aria-label="当前观看上下文">
      <span class="chat-context-icon" aria-hidden="true">
        <Clapperboard size={15} strokeWidth={1.5} />
      </span>
      <span class="chat-context-copy">
        <strong>{context.dramaName || "沉浸剧场"}</strong>
        {detail ? <small>{detail}</small> : null}
      </span>
      <button
        type="button"
        class="chat-context-dismiss"
        aria-label="移除当前剧集上下文"
        onClick={dismissChatWatchContext}
      >
        <X size={14} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );
}
