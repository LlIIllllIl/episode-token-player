import { useEffect, useRef, useState } from "preact/hooks";
import { Maximize, Minimize, Pause, PictureInPicture2, Play, Volume2, VolumeX } from "lucide-preact";
import {
  adjustPlayerVolume,
  canSeekPlayback,
  currentTime,
  duration,
  exitPlayerFullscreen,
  isBuffering,
  isFullscreen,
  isMuted,
  isPlaying,
  isPseudoFullscreen,
  playbackRate,
  requestPlayerFullscreen,
  restorePlaybackRate,
  seekBySeconds,
  seekToSeconds,
  setPlayerVolume,
  setTemporaryPlaybackRate,
  toggleMute,
  togglePictureInPicture,
  togglePlayback,
  volume,
} from "../../stores/player";
import { activeSheet } from "../../stores/sheets";
import { hasOpenSheet } from "../primitives/BottomSheet";
import { formatMediaTime } from "../../utils/time";

type TapFeedback =
  | { kind: "back" | "forward" | "boost" }
  | { kind: "info"; label: string };

export interface TheaterControlsOverlayProps {
  getSurfaceElement?: () => HTMLElement | null;
}

const SYSTEM_EDGE_PX = 24;
const LONG_PRESS_MS = 400;
const DOUBLE_TAP_MS = 300;
const SINGLE_TAP_DELAY_MS = 260;
const AUTO_HIDE_MS = 3_500;
const TOUCH_MOUSE_GUARD_MS = 800;

export function TheaterControlsOverlay({ getSurfaceElement }: TheaterControlsOverlayProps = {}) {
  const [visible, setVisible] = useState(true);
  const [activityTick, setActivityTick] = useState(0);
  const [feedback, setFeedback] = useState<TapFeedback | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);
  const visibleRef = useRef(true);
  const singleTapTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const longPressTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const lastTapAt = useRef(0);
  const lastTouchAt = useRef(0);
  const lastMouseMoveAt = useRef(0);
  const pointerStart = useRef<{ x: number; y: number; at: number } | null>(null);
  const longPressTriggered = useRef(false);
  const boosting = useRef(false);

  visibleRef.current = visible;

  const playing = isPlaying.value;
  const muted = isMuted.value;
  const fullscreen = isFullscreen.value;
  const currentVolume = muted ? 0 : volume.value;
  const seekable = canSeekPlayback();
  const total = duration.value;
  const position = scrubbing ? scrubValue : currentTime.value;
  const progressPercent = total > 0 ? Math.max(0, Math.min(100, (position / total) * 100)) : 0;
  const rate = playbackRate.value;
  const buffering = isBuffering.value;

  const clearSingleTap = () => {
    if (singleTapTimer.current !== null) {
      globalThis.clearTimeout(singleTapTimer.current);
      singleTapTimer.current = null;
    }
  };
  const clearLongPress = () => {
    if (longPressTimer.current !== null) {
      globalThis.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  const showFeedback = (next: TapFeedback) => {
    if (feedbackTimer.current !== null) {
      globalThis.clearTimeout(feedbackTimer.current);
    }
    setFeedback(next);
    feedbackTimer.current = globalThis.setTimeout(() => {
      feedbackTimer.current = null;
      setFeedback(null);
    }, 760);
  };
  const endBoost = () => {
    if (!boosting.current) {
      return;
    }
    boosting.current = false;
    restorePlaybackRate();
    setFeedback(null);
  };
  const interact = () => {
    clearSingleTap();
    visibleRef.current = true;
    setVisible(true);
    setActivityTick((value) => value + 1);
  };

  const triggerFullscreen = () => {
    interact();
    requestPlayerFullscreen(getSurfaceElement?.() ?? null);
  };

  const prevFullscreenRef = useRef(fullscreen);
  useEffect(() => {
    if (prevFullscreenRef.current !== fullscreen) {
      prevFullscreenRef.current = fullscreen;
      interact();
    }
  }, [fullscreen]);

  useEffect(() => {
    if (!visible || !playing || scrubbing) {
      return undefined;
    }
    const timer = globalThis.setTimeout(() => {
      visibleRef.current = false;
      setVisible(false);
    }, AUTO_HIDE_MS);
    return () => globalThis.clearTimeout(timer);
  }, [visible, playing, scrubbing, activityTick]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isPseudoFullscreen.value) {
        event.preventDefault();
        exitPlayerFullscreen();
        interact();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (activeSheet.value !== null || hasOpenSheet.value) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target
        && (
          target.tagName === "INPUT"
          || target.tagName === "TEXTAREA"
          || target.tagName === "SELECT"
          || target.isContentEditable
          || (target.tagName === "BUTTON" && event.key === " ")
        )
      ) {
        return;
      }
      if (event.key === " " || event.key === "k" || event.key === "K") {
        event.preventDefault();
        interact();
        togglePlayback();
      } else if (event.key === "ArrowLeft") {
        if (!canSeekPlayback()) {
          return;
        }
        event.preventDefault();
        interact();
        if (seekBySeconds(-10)) {
          showFeedback({ kind: "back" });
        }
      } else if (event.key === "ArrowRight") {
        if (!canSeekPlayback()) {
          return;
        }
        event.preventDefault();
        interact();
        if (seekBySeconds(10)) {
          showFeedback({ kind: "forward" });
        }
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        interact();
        const next = adjustPlayerVolume(0.1);
        showFeedback({ kind: "info", label: `音量 ${Math.round(next * 100)}%` });
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        interact();
        const next = adjustPlayerVolume(-0.1);
        showFeedback({ kind: "info", label: next === 0 ? "已静音" : `音量 ${Math.round(next * 100)}%` });
      } else if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        interact();
        const nowMuted = toggleMute();
        showFeedback({ kind: "info", label: nowMuted ? "已静音" : `音量 ${Math.round(volume.value * 100)}%` });
      } else if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        triggerFullscreen();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => () => {
    clearSingleTap();
    clearLongPress();
    if (feedbackTimer.current !== null) {
      globalThis.clearTimeout(feedbackTimer.current);
    }
    endBoost();
  }, []);

  // 仅响应真实鼠标移动，彻底隔离移动端触摸派发的兼容 mousemove/mouseleave，
  // 避免「点击呼出控制栏后 260ms 又被单击定时取反隐藏」的闪退问题。
  const handleControlsPointerMove = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") {
      return;
    }
    const now = Date.now();
    if (now - lastTouchAt.current < TOUCH_MOUSE_GUARD_MS) {
      return;
    }
    if (now - lastMouseMoveAt.current < 180) {
      return;
    }
    lastMouseMoveAt.current = now;
    interact();
  };

  const handleControlsPointerLeave = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") {
      return;
    }
    if (Date.now() - lastTouchAt.current < TOUCH_MOUSE_GUARD_MS) {
      return;
    }
    if (playing && !scrubbing) {
      visibleRef.current = false;
      setVisible(false);
    }
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") {
      lastTouchAt.current = Date.now();
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    const rect = event.currentTarget instanceof HTMLElement
      ? event.currentTarget.getBoundingClientRect()
      : null;
    // 左右各留 24px 给 iOS/Android 系统返回手势，绝不拦截边缘。
    if (
      event.pointerType !== "mouse"
      && rect
      && (event.clientX - rect.left < SYSTEM_EDGE_PX || rect.right - event.clientX < SYSTEM_EDGE_PX)
    ) {
      pointerStart.current = null;
      return;
    }
    pointerStart.current = { x: event.clientX, y: event.clientY, at: Date.now() };
    longPressTriggered.current = false;
    clearLongPress();
    if (event.pointerType !== "mouse" && playing && seekable) {
      longPressTimer.current = globalThis.setTimeout(() => {
        longPressTimer.current = null;
        longPressTriggered.current = true;
        boosting.current = true;
        setTemporaryPlaybackRate(2);
        showFeedback({ kind: "boost" });
      }, LONG_PRESS_MS);
    }
  };

  const handlePointerMove = (event: PointerEvent) => {
    const start = pointerStart.current;
    if (!start || boosting.current) {
      return;
    }
    if (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) {
      clearLongPress();
    }
  };

  const handlePointerUp = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") {
      lastTouchAt.current = Date.now();
    }
    const start = pointerStart.current;
    pointerStart.current = null;
    clearLongPress();
    if (boosting.current) {
      endBoost();
      return;
    }
    if (!start) {
      return;
    }
    if (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    const now = Date.now();
    if (event.pointerType === "mouse") {
      if (now - lastTapAt.current <= DOUBLE_TAP_MS) {
        clearSingleTap();
        lastTapAt.current = 0;
        triggerFullscreen();
        return;
      }
      lastTapAt.current = now;
      clearSingleTap();
      singleTapTimer.current = globalThis.setTimeout(() => {
        singleTapTimer.current = null;
        interact();
        togglePlayback();
      }, 210);
      return;
    }
    if (now - lastTapAt.current <= DOUBLE_TAP_MS) {
      clearSingleTap();
      lastTapAt.current = 0;
      if (!seekable) {
        return;
      }
      const rect = event.currentTarget instanceof HTMLElement
        ? event.currentTarget.getBoundingClientRect()
        : null;
      const leftSide = rect ? event.clientX < rect.left + rect.width / 2 : true;
      if (seekBySeconds(leftSide ? -10 : 10)) {
        showFeedback({ kind: leftSide ? "back" : "forward" });
      }
      return;
    }
    // 触摸单击：在按下瞬间锁定目标显隐态，避免延迟期间被其他事件二次翻转。
    const targetVisible = !visibleRef.current;
    lastTapAt.current = now;
    clearSingleTap();
    singleTapTimer.current = globalThis.setTimeout(() => {
      singleTapTimer.current = null;
      if (targetVisible) {
        interact();
      } else {
        visibleRef.current = false;
        setVisible(false);
      }
    }, SINGLE_TAP_DELAY_MS);
  };

  const handlePointerCancel = () => {
    pointerStart.current = null;
    clearLongPress();
    endBoost();
  };

  const guardControlPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") {
      lastTouchAt.current = Date.now();
    }
    event.stopPropagation();
    interact();
  };

  return (
    <div
      class="theater-controls"
      onPointerMove={handleControlsPointerMove}
      onPointerLeave={handleControlsPointerLeave}
    >
      <div
        class="theater-hit-area"
        aria-hidden="true"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      />

      {feedback ? (
        <div class={`theater-tap-feedback is-${feedback.kind}`} role="status" aria-live="polite">
          {feedback.kind === "info"
            ? feedback.label
            : feedback.kind === "boost"
              ? "2.0× 倍速"
              : feedback.kind === "back"
                ? "« 10 秒"
                : "10 秒 »"}
        </div>
      ) : null}

      <div class={`theater-ui${visible ? " is-visible" : ""}`} aria-hidden={visible ? undefined : "true"}>
        {!buffering ? (
          <button
            type="button"
            class="theater-play-center"
            aria-label={playing ? "暂停" : "播放"}
            onPointerDown={guardControlPointerDown}
            onClick={(event) => {
              event.stopPropagation();
              interact();
              togglePlayback();
            }}
          >
            {playing ? (
              <Pause size={26} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
            ) : (
              <Play size={26} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
            )}
          </button>
        ) : null}

        <div class="theater-ui-bottom" onPointerDown={guardControlPointerDown}>
          <div class="theater-progress-row">
            <span class="theater-time numeric">{formatMediaTime(position)}</span>
            <label class="theater-scrubber">
              <span class="visually-hidden">播放进度</span>
              <input
                type="range"
                min={0}
                max={Math.max(0, total)}
                step={0.1}
                value={Math.min(Math.max(0, position), Math.max(0, total))}
                disabled={!seekable || total <= 0}
                style={{ "--theater-progress": `${progressPercent}%` } as Record<string, string>}
                onPointerDown={(event) => {
                  guardControlPointerDown(event);
                  setScrubbing(true);
                  setScrubValue(Number((event.currentTarget as HTMLInputElement).value));
                }}
                onInput={(event) => {
                  const next = Number((event.currentTarget as HTMLInputElement).value);
                  setScrubbing(true);
                  setScrubValue(next);
                }}
                onChange={(event) => {
                  if (!scrubbing) {
                    seekToSeconds(Number((event.currentTarget as HTMLInputElement).value));
                  }
                }}
                onPointerUp={(event) => {
                  event.stopPropagation();
                  const next = Number((event.currentTarget as HTMLInputElement).value);
                  setScrubValue(next);
                  setScrubbing(false);
                  interact();
                  seekToSeconds(next);
                }}
                onKeyUp={(event) => {
                  if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
                    seekToSeconds(Number((event.currentTarget as HTMLInputElement).value));
                  }
                }}
              />
            </label>
            <span class="theater-time numeric">{formatMediaTime(total)}</span>
          </div>

          <div class="theater-control-row">
            <div class="theater-control-left">
              <span class="theater-rate-label">{rate}×</span>
              <div class="theater-volume">
                <button
                  type="button"
                  class="theater-icon-btn theater-volume-btn"
                  aria-label={muted ? "取消静音" : "静音"}
                  title={muted ? "取消静音 (M)" : "静音 (M)"}
                  onPointerDown={guardControlPointerDown}
                  onClick={(event) => {
                    event.stopPropagation();
                    interact();
                    toggleMute();
                  }}
                >
                  {muted || currentVolume === 0 ? (
                    <VolumeX size={18} strokeWidth={1.6} aria-hidden="true" />
                  ) : (
                    <Volume2 size={18} strokeWidth={1.6} aria-hidden="true" />
                  )}
                </button>
                <label class="theater-volume-slider">
                  <span class="visually-hidden">音量</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={currentVolume}
                    style={{ "--theater-volume": `${Math.round(currentVolume * 100)}%` } as Record<string, string>}
                    onPointerDown={guardControlPointerDown}
                    onInput={(event) => {
                      interact();
                      setPlayerVolume(Number((event.currentTarget as HTMLInputElement).value));
                    }}
                  />
                </label>
              </div>
            </div>
            <div class="theater-control-actions">
              <button
                type="button"
                class="theater-icon-btn"
                aria-label="画中画"
                title="画中画"
                onPointerDown={guardControlPointerDown}
                onClick={(event) => {
                  event.stopPropagation();
                  interact();
                  togglePictureInPicture();
                }}
              >
                <PictureInPicture2 size={19} strokeWidth={1.5} aria-hidden="true" />
              </button>
              <button
                type="button"
                class="theater-icon-btn"
                aria-label={fullscreen ? "退出全屏" : "全屏播放"}
                title={fullscreen ? "退出全屏 (F)" : "全屏播放 (F)"}
                aria-pressed={fullscreen ? "true" : "false"}
                onPointerDown={guardControlPointerDown}
                onClick={(event) => {
                  event.stopPropagation();
                  triggerFullscreen();
                }}
              >
                {fullscreen ? (
                  <Minimize size={19} strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Maximize size={19} strokeWidth={1.5} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
