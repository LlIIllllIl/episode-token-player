import type { MediaPlayerElement } from "../types";

export interface UnifiedPlayerModule {
  setUnifiedMediaSource: (
    player: MediaPlayerElement | null,
    url: string,
    options?: {
      autoplay?: boolean;
      startTime?: number;
      onReady?: () => void;
      onError?: (error: Error & { code?: string }) => void;
    },
  ) => void;
  clearUnifiedMediaSource: (player: MediaPlayerElement | null) => void;
  destroyUnifiedMediaPlayer: (player: MediaPlayerElement | null) => void;
}

let modulePromise: Promise<UnifiedPlayerModule> | null = null;
let loadedModule: UnifiedPlayerModule | null = null;
let intentSerial = 0;

export function loadUnifiedMediaPlayer(): Promise<UnifiedPlayerModule> {
  if (!modulePromise) {
    modulePromise = Promise.all([
      import("@legacy/services/unified-media-player.js"),
      import("@legacy-css/vendor/vidstack-1.15.6/default/theme.css"),
      import("@legacy-css/vendor/vidstack-1.15.6/default/layouts/video.css"),
      import("./player-overrides.css"),
    ])
      .then(([playerModule]) => {
        loadedModule = playerModule as UnifiedPlayerModule;
        return loadedModule;
      })
      .catch((error) => {
        modulePromise = null;
        throw error;
      });
  }

  return modulePromise;
}

export function preloadUnifiedMediaPlayer(): void {
  void loadUnifiedMediaPlayer().catch(() => {});
}

export function isUnifiedMediaPlayerLoaded(): boolean {
  return Boolean(loadedModule);
}

export function beginPlaybackIntent(): number {
  intentSerial += 1;
  return intentSerial;
}

export function isCurrentPlaybackIntent(serial: number): boolean {
  return serial === intentSerial;
}

export function clearUnifiedMediaSource(player: MediaPlayerElement | null): void {
  intentSerial += 1;
  loadedModule?.clearUnifiedMediaSource(player);
}
