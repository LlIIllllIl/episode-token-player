import { useEffect, useRef, useState } from "preact/hooks";
import { Maximize, Pause, PictureInPicture2, Play } from "lucide-preact";
import {
  canSeekPlayback,
  currentTime,
  duration,
  isBuffering,
  isPlaying,
  playbackRate,
  requestPlayerFullscreen,
  restorePlaybackRate,
  seekBySeconds,
  seekToSeconds,
  setTemporaryPlaybackRate,
  togglePictureInPicture,
  togglePlayback,
} from "../../stores/player";
import { formatMediaTime } from "../../utils/time";

type TapFeedback =
  | { kind: "back" | "forward" }
  | { kind: "boost" };

const SYSTEM_EDGE_PX = 24;
const LONG_PRESS_MS = 400;
const DOUBLE_TAP_MS = 300;
const SINGLE_TAP_DELAY_MS = 260;
const AUTO_HIDE_MS = 3_500;

export function TheaterControlsOverlay() {
  const [visible, setVisible] = useState(true);
  const [feedback, setFeedback] = useState<TapFeedback | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);
  const singleTapTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const longPressTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const lastTapAt = useRef(0);
  const pointerStart = useRef<{ x: number; y: number; at: number } | null>(null);
  const longPressTriggered = useRef(false);
  const boosting = useRef(false);

  const playing = isPlaying.value;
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
    setVisible(true);
  };

  useEffect(() => {
    if (!visible || !playing) {
      return undefined;
    }
    const timer = globalThis.setTimeout(() => setVisible(false), AUTO_HIDE_MS);
    return () => globalThis.clearTimeout(timer);
  }, [visible, playing]);

  useEffect(() => () => {
    clearSingleTap();
    clearLongPress();
    if (feedbackTimer.current !== null) {
      globalThis.clearTimeout(feedbackTimer.current);
    }
    endBoost();
  }, []);

  const handlePointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    const rect = event.currentTarget instanceof HTMLElement
      ? event.currentTarget.getBoundingClientRect()
      : null;
    // 左右各留 24px 给 iOS/Android 系统返回手势，绝不拦截边缘。
    if (rect && (event.clientX - rect.left < SYSTEM_EDGE_PX || rect.right - event.clientX < SYSTEM_EDGE_PX)) {
      pointerStart.current = null;
      return;
    }
    pointerStart.current = { x: event.clientX, y: event.clientY, at: Date.now() };
    longPressTriggered.current = false;
    clearLongPress();
    if (playing && seekable) {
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
    lastTapAt.current = now;
    clearSingleTap();
    singleTapTimer.current = globalThis.setTimeout(() => {
      singleTapTimer.current = null;
      setVisible((current) => !current);
    }, SINGLE_TAP_DELAY_MS);
  };

  const handlePointerCancel = () => {
    pointerStart.current = null;
    clearLongPress();
    endBoost();
  };

  return (
    <div class="theater-controls">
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
          {feedback.kind === "boost" ? "2.0× 倍速播放中" : feedback.kind === "back" ? "« 10 秒" : "10 秒 »"}
        </div>
      ) : null}

      <div class={`theater-ui${visible ? " is-visible" : ""}`} aria-hidden={visible ? undefined : "true"}>
        <div class="theater-ui-top">
          <span class="theater-mode-chip">{seekable ? "剧场直连" : "星幕"}</span>
        </div>

        {!buffering ? (
          <button
            type="button"
            class="theater-play-center"
            aria-label={playing ? "暂停" : "播放"}
            onClick={() => {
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

        <div class="theater-ui-bottom">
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
                  event.stopPropagation();
                  interact();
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
            <span class="theater-rate-label">{rate}×</span>
            <div class="theater-control-actions">
              <button
                type="button"
                class="theater-icon-btn"
                aria-label="画中画"
                onClick={() => {
                  interact();
                  togglePictureInPicture();
                }}
              >
                <PictureInPicture2 size={19} strokeWidth={1.5} aria-hidden="true" />
              </button>
              <button
                type="button"
                class="theater-icon-btn"
                aria-label="全屏播放"
                onClick={() => {
                  interact();
                  requestPlayerFullscreen();
                }}
              >
                <Maximize size={19} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
