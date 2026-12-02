import { ChevronDown, MessageCircleHeart, SlidersHorizontal } from "lucide-preact";
import { aiChatEnabled, authStatus } from "../../stores/auth";
import { eraDefinition } from "../../stores/era";
import { isSheetOpen, openSheet } from "../../stores/sheets";
import { StarlightMark } from "../icons";

export function TopBar() {
  const currentEra = eraDefinition.value;
  const consoleOpen = isSheetOpen("era-console");

  if (authStatus.value !== "authenticated") {
    return null;
  }

  return (
    <header class="topbar">
      <div class="topbar-inner">
        <button
          type="button"
          class="brand-switch"
          aria-haspopup="dialog"
          aria-expanded={consoleOpen ? "true" : "false"}
          aria-label={`打开星光时代控台，当前主题：${currentEra.name}`}
          onClick={() => openSheet("era-console")}
        >
          <StarlightMark size={20} class="brand-mark" />
          <span class="brand-copy">
            <span class="brand-eyebrow">{currentEra.englishName}</span>
            <span class="brand-name">發發的放映室</span>
          </span>
          <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>

        <div class="topbar-actions">
          {aiChatEnabled.value ? (
            <button
              type="button"
              class="icon-btn"
              aria-label="打开 AI 应援搭子"
              title="AI 应援搭子"
              onClick={() => openSheet("chat")}
            >
              <MessageCircleHeart size={21} strokeWidth={1.5} aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            class="icon-btn"
            aria-label="打开星光时代控台"
            title="时代与灯光控台"
            onClick={() => openSheet("era-console")}
          >
            <SlidersHorizontal size={20} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
