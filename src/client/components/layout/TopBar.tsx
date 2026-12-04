import { ChevronDown, MessageCircleHeart, SlidersHorizontal } from "lucide-preact";
import { aiChatEnabled, authStatus } from "../../stores/auth";
import { eraDefinition } from "../../stores/era";
import { primaryIdol } from "../../stores/idols";
import { route } from "../../stores/router";
import { isSheetOpen, openSheet } from "../../stores/sheets";
import { StarlightMark } from "../icons";
import { NAV_TABS, navigateToTab } from "./navTabs";

export function TopBar() {
  const currentEra = eraDefinition.value;
  const consoleOpen = isSheetOpen("era-console");
  const currentRoute = route.value;
  const idol = primaryIdol.value;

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

        <nav class="topbar-nav" aria-label="主导航">
          {NAV_TABS.map(({ route: target, label, Icon }) => {
            const active = currentRoute === target;
            return (
              <button
                key={target}
                type="button"
                class={`topbar-nav-item${active ? " is-active" : ""}`}
                aria-current={active ? "page" : undefined}
                onClick={() => navigateToTab(target)}
              >
                <Icon size={17} strokeWidth={1.6} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div class="topbar-actions">
          {aiChatEnabled.value ? (
            <button
              type="button"
              class="icon-btn topbar-action-btn is-chat"
              aria-label="打开 AI 应援搭子"
              title={`呼叫 AI 应援搭子 · ${idol.mascotName}`}
              onClick={() => openSheet("chat")}
            >
              <MessageCircleHeart size={20} strokeWidth={1.5} class="topbar-chat-icon" aria-hidden="true" />
              {idol.mascotAvatarUrl ? (
                <span class="topbar-mascot-badge" aria-hidden="true">
                  <img
                    src={idol.mascotAvatarUrl}
                    alt=""
                    width={22}
                    height={22}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                  />
                  <span class="topbar-mascot-online" />
                </span>
              ) : null}
              <span class="topbar-action-label">AI 搭子</span>
            </button>
          ) : null}
          <button
            type="button"
            class={`icon-btn topbar-action-btn is-era${consoleOpen ? " is-active" : ""}`}
            aria-label={`打开星光时代控台，当前主题：${currentEra.name}`}
            title="时代与灯光控台"
            onClick={() => openSheet("era-console")}
          >
            <span
              class="topbar-era-dot"
              style={{ background: currentEra.swatch }}
              aria-hidden="true"
            />
            <SlidersHorizontal size={19} strokeWidth={1.5} class="topbar-era-icon" aria-hidden="true" />
            <span class="topbar-action-label">{currentEra.name}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
