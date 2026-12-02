import { useEffect } from "preact/hooks";
import { aiChatEnabled } from "../../stores/auth";
import { token } from "../../stores/api";
import { openChat } from "../../stores/chat";
import { activeChatCue, clearActiveChatCue, quietMode } from "../../stores/fan";

const MASCOT_NAMES = { sulong: "素龙", pangbao: "胖宝" } as const;

export function ChatCue() {
  const cue = activeChatCue.value;
  const canChat = Boolean(token.value && aiChatEnabled.value);

  useEffect(() => {
    if (!cue) {
      return undefined;
    }
    const timer = window.setTimeout(clearActiveChatCue, 3500);
    return () => window.clearTimeout(timer);
  }, [cue?.at]);

  if (!cue || !canChat || quietMode.value) {
    return null;
  }

  const name = MASCOT_NAMES[cue.mascot];
  return (
    <div class="chat-cue-row">
      <button
        type="button"
        class="chat-cue"
        onClick={() => {
          clearActiveChatCue();
          openChat(cue.mascot, true);
        }}
      >
        💬 找{name}聊两句
      </button>
    </div>
  );
}
