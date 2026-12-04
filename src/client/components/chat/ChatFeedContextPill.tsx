import { X } from "lucide-preact";
import { chatFeedContext, dismissChatFeedContext } from "../../stores/chat";
import { PlatformMark, platformLabel } from "../primitives/PlatformMark";
import type { FeedPlatform } from "../../types";

function hasPlatformInName(name: string, platform: FeedPlatform): boolean {
  const normalized = name.toLowerCase();
  const label = platformLabel(platform).toLowerCase();
  if (label.length > 1) {
    return normalized.includes(label);
  }
  return /(?:^|[\s·•\-/|])x(?:$|[\s·•\-/|])/i.test(normalized);
}

export function ChatFeedContextPill() {
  const context = chatFeedContext.value;
  if (!context) {
    return null;
  }
  const metaParts = [
    context.idolName,
    hasPlatformInName(context.idolName, context.platform) ? "" : platformLabel(context.platform),
    context.publishedAtText || "",
  ].filter(Boolean);

  return (
    <div class="chat-context-pill is-feed" role="status" aria-label="当前动态上下文">
      <span class="chat-context-icon" aria-hidden="true">
        <PlatformMark platform={context.platform} size={15} />
      </span>
      <span class="chat-context-copy">
        <small>{metaParts.join(" · ")}</small>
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
