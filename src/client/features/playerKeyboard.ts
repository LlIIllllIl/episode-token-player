import { announcement } from "../stores/auth";
import { chatOpen } from "../stores/chat";
import { companionSheetOpen, triggerCompanionCall } from "../stores/companion";
import { fanPanelOpen, fanPrefs, quietMode, setFanTheme, type FanTheme } from "../stores/fan";
import { ticketPreview } from "../stores/fanJournal";
import { librarySheetOpen } from "../stores/library";
import { hasOpenSheet } from "../components/primitives/BottomSheet";
import {
  episodeSheetOpen,
  playNextEpisode,
  playPreviousEpisode,
  registeredMediaPlayer,
  resumePrompt,
  seekBySeconds,
  surfaceMode,
} from "../stores/player";
import { route } from "../stores/router";
import { confirmState } from "../stores/toast";
import { vodSheetOpen } from "../stores/vodSources";

const INPUT_TARGETS = 'input, textarea, select, button, a[href], [contenteditable], [role="tablist"], [role="tab"], [role="switch"], [role="button"], [role="slider"], [role="menu"]';

export function hasAnyOverlayOpen(): boolean {
  return Boolean(
    chatOpen.value
    || librarySheetOpen.value
    || vodSheetOpen.value
    || episodeSheetOpen.value
    || resumePrompt.value
    || confirmState.value
    || announcement.value
    || fanPanelOpen.value
    || hasOpenSheet.value
    || companionSheetOpen.value
    || ticketPreview.value,
  );
}

let themeBeforeMidnight: FanTheme = "dual";

function toggleMidnightTheme(): void {
  if (fanPrefs.value.theme === "midnight") {
    setFanTheme(themeBeforeMidnight);
    return;
  }
  themeBeforeMidnight = fanPrefs.value.theme;
  setFanTheme("midnight");
}

export function mountPlayerKeyboardShortcuts(): () => void {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (route.value !== "play" || event.defaultPrevented || event.isComposing
      || event.ctrlKey || event.metaKey || event.altKey
      || hasAnyOverlayOpen()) return;

    // composedPath 同时覆盖播放器自定义元素及其内部输入控件。
    const targets = [event.target, ...(event.composedPath?.() || [])];
    if (targets.some((target) => target instanceof Element && target.closest(INPUT_TARGETS))) return;

    const key = event.key.toLowerCase();
    if (event.repeat && key !== "arrowleft" && key !== "arrowright") return;
    if (event.shiftKey && (key === "n" || key === "p")) {
      event.preventDefault();
      if (key === "n") playNextEpisode();
      else playPreviousEpisode();
      return;
    }
    if (event.shiftKey || surfaceMode.value !== "video") return;

    if (key === "c") {
      if (quietMode.value) return;
      event.preventDefault();
      triggerCompanionCall("volt", { source: "keyboard" });
      return;
    }
    if (key === "l") {
      event.preventDefault();
      toggleMidnightTheme();
      return;
    }

    const player = registeredMediaPlayer.value;
    if (!player || ![" ", "space", "k", "arrowleft", "arrowright", "m", "f"].includes(key)) return;
    event.preventDefault();
    try {
      switch (key) {
        case " ":
        case "space":
        case "k":
          if (player.paused) void player.play()?.catch(() => {});
          else player.pause();
          break;
        case "arrowleft": seekBySeconds(-10); break;
        case "arrowright": seekBySeconds(10); break;
        case "m": player.muted = !player.muted; break;
        case "f":
          if (player.fullscreen || document.fullscreenElement) {
            const result = player.exitFullscreen ? player.exitFullscreen() : document.exitFullscreen?.();
            void result?.catch(() => {});
          } else {
            const result = player.enterFullscreen ? player.enterFullscreen() : player.requestFullscreen?.();
            void result?.catch(() => {});
          }
          break;
      }
    } catch { /* 媒体就绪前或浏览器拒绝全屏时静默降级。 */ }
  };
  window.addEventListener("keydown", handleKeyDown);
  return () => window.removeEventListener("keydown", handleKeyDown);
}
