import { announcement } from "../stores/auth";
import { chatOpen } from "../stores/chat";
import { librarySheetOpen } from "../stores/library";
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

const INPUT_TARGETS = 'input, textarea, select, button, a[href], [contenteditable], [role="tablist"], [role="button"], [role="slider"], [role="menu"]';

export function mountPlayerKeyboardShortcuts(): () => void {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (route.value !== "play" || event.defaultPrevented || event.isComposing
      || event.ctrlKey || event.metaKey || event.altKey
      || chatOpen.value || librarySheetOpen.value || vodSheetOpen.value
      || episodeSheetOpen.value || resumePrompt.value || confirmState.value || announcement.value) return;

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
