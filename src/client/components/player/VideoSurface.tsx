import { mountTouchGestures } from "@legacy/features/touch-gestures.js";
import { mountPlayerEpisodeControls } from "@legacy/services/player-episode-controls.js";
import { effect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { clearUnifiedMediaSource } from "../../media/playerLoader";
import {
  currentIndex,
  episodes,
  handleMediaPause,
  handleMediaRateChange,
  handleMediaPlay,
  handleMediaSeekingOrWaiting,
  handleMediaTimeUpdate,
  handlePlaybackEnded,
  iframeSrc,
  playEpisodeByOffset,
  registerMediaPlayer,
  surfaceMode,
} from "../../stores/player";
import type { MediaPlayerElement } from "../../types";
import { AutoplayCountdown } from "./AutoplayCountdown";

export function VideoSurface() {
  const playerRef = useRef<MediaPlayerElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    const playerEl = playerRef.current;
    const iframeEl = iframeRef.current;
    if (!playerEl) {
      return undefined;
    }

    registerMediaPlayer(playerEl);

    const episodeControls = mountPlayerEpisodeControls(playerEl, {
      onPrev: () => playEpisodeByOffset(-1),
      onNext: () => playEpisodeByOffset(1),
    });

    const touchGestures = mountTouchGestures(playerEl, {
      isEnabled: () => episodes.value.length > 0 && surfaceMode.value === "video",
    });

    const onEnded = () => handlePlaybackEnded();
    const onTimeUpdate = () => handleMediaTimeUpdate();
    const onPause = () => handleMediaPause();
    const onSeekingOrWaiting = () => handleMediaSeekingOrWaiting();
    const onPlay = () => handleMediaPlay();

    playerEl.addEventListener("rate-change", handleMediaRateChange);
    playerEl.addEventListener("ratechange", handleMediaRateChange, true);
    playerEl.addEventListener("ended", onEnded);
    playerEl.addEventListener("time-update", onTimeUpdate);
    playerEl.addEventListener("pause", onPause);
    playerEl.addEventListener("seeking", onSeekingOrWaiting);
    playerEl.addEventListener("waiting", onSeekingOrWaiting);
    playerEl.addEventListener("play", onPlay);

    const disposeSurfaceEffect = effect(() => {
      const mode = surfaceMode.value;
      const nextIframeUrl = iframeSrc.value;
      playerEl.classList.toggle("hidden", mode !== "video");
      if (iframeEl) {
        iframeEl.classList.toggle("hidden", mode !== "iframe");
        if (iframeEl.getAttribute("src") !== nextIframeUrl) {
          iframeEl.src = nextIframeUrl;
        }
      }
    });

    const disposeControlsEffect = effect(() => {
      const total = episodes.value.length;
      const idx = currentIndex.value;
      episodeControls.sync({
        hasPrev: total > 0 && idx > 0,
        hasNext: total > 0 && idx < total - 1,
      });
    });

    return () => {
      disposeSurfaceEffect();
      disposeControlsEffect();
      playerEl.removeEventListener("rate-change", handleMediaRateChange);
      playerEl.removeEventListener("ratechange", handleMediaRateChange, true);
      playerEl.removeEventListener("ended", onEnded);
      playerEl.removeEventListener("time-update", onTimeUpdate);
      playerEl.removeEventListener("pause", onPause);
      playerEl.removeEventListener("seeking", onSeekingOrWaiting);
      playerEl.removeEventListener("waiting", onSeekingOrWaiting);
      playerEl.removeEventListener("play", onPlay);
      touchGestures.destroy();
      episodeControls.dispose();
      clearUnifiedMediaSource(playerEl);
      registerMediaPlayer(null);
    };
  }, []);

  return (
    <div class="video-frame">
      <media-player
        ref={playerRef}
        playsinline
        key-disabled
        load="eager"
        preload="metadata"
      >
        <media-provider />
        <media-video-layout />
      </media-player>
      <iframe
        ref={iframeRef}
        class="hidden"
        src="about:blank"
        allowFullScreen
        referrerPolicy="no-referrer"
        title="网页播放器"
      />
      <AutoplayCountdown />
    </div>
  );
}
