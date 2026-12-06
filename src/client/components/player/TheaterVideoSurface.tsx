import { useEffect, useRef } from "preact/hooks";
import {
  attachVideoElement,
  detachVideoElement,
  iframeSrc,
  isBuffering,
  isFullscreen,
  isPseudoFullscreen,
  mediaEpoch,
  playerError,
  playerReady,
  surfaceMode,
} from "../../stores/player";
import { AutoplayCountdown } from "./AutoplayCountdown";
import { TheaterControlsOverlay } from "./TheaterControlsOverlay";

export function TheaterVideoSurface() {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mode = surfaceMode.value;
  const fullscreen = isFullscreen.value;
  const pseudoFullscreen = isPseudoFullscreen.value;

  useEffect(() => {
    if (mode !== "video") {
      detachVideoElement();
      return undefined;
    }
    const video = videoRef.current;
    if (!video) {
      return undefined;
    }
    attachVideoElement(video);
    return () => detachVideoElement(video);
  }, [mode, mediaEpoch.value]);

  const showSpinner = isBuffering.value && !playerError.value;
  const surfaceClass = [
    "theater-surface",
    mode === "iframe" ? "is-iframe" : "",
    fullscreen ? "is-fullscreen" : "",
    pseudoFullscreen ? "is-pseudo-fullscreen" : "",
  ].filter(Boolean).join(" ");

  return (
    <div ref={surfaceRef} class={surfaceClass} data-mode={mode}>
      {mode === "video" ? (
        <video
          key={mediaEpoch.value}
          ref={videoRef}
          class="theater-video"
          playsInline
          preload="metadata"
          aria-label="剧场视频"
        />
      ) : (
        <iframe
          class="theater-iframe"
          src={iframeSrc.value}
          title="网页播放源"
          sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          referrerPolicy="no-referrer"
        />
      )}

      {mode === "video" && !playerError.value ? (
        <TheaterControlsOverlay getSurfaceElement={() => surfaceRef.current} />
      ) : null}

      {mode === "video" && !playerReady.value && !playerError.value ? (
        <div class="theater-loading-mark" aria-hidden="true">
          <span class="theater-loading-star" />
          <span class="theater-loading-star is-alt" />
        </div>
      ) : null}

      {showSpinner ? (
        <div class="theater-buffering" role="status" aria-live="polite">
          <span class="spinner" aria-hidden="true" />
          <span>加载中…</span>
        </div>
      ) : null}

      <AutoplayCountdown />
    </div>
  );
}
