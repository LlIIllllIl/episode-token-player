import { useEffect, useRef } from "preact/hooks";
import { attachVideoElement, detachVideoElement, iframeSrc, isBuffering, mediaEpoch, playerError, playerReady, surfaceMode } from "../../stores/player";
import { AutoplayCountdown } from "./AutoplayCountdown";
import { ResumePrompt } from "./ResumePrompt";
import { TheaterControlsOverlay } from "./TheaterControlsOverlay";

export function TheaterVideoSurface() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mode = surfaceMode.value;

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

  return (
    <div class={`theater-surface${mode === "iframe" ? " is-iframe" : ""}`} data-mode={mode}>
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

      {mode === "video" && !playerError.value ? <TheaterControlsOverlay /> : null}

      {mode === "video" && !playerReady.value && !playerError.value ? (
        <div class="theater-loading-mark" aria-hidden="true">
          <span class="theater-loading-star" />
          <span class="theater-loading-star is-alt" />
        </div>
      ) : null}

      {showSpinner ? (
        <div class="theater-buffering" role="status" aria-live="polite">
          <span class="spinner" aria-hidden="true" />
          <span>星幕加载中…</span>
        </div>
      ) : null}

      {mode === "iframe" ? (
        <span class="theater-iframe-badge">网页播放源</span>
      ) : null}

      <ResumePrompt />
      <AutoplayCountdown />
    </div>
  );
}
