import type { HTMLAttributes } from "preact";
import type { MediaPlayerElement } from "./index";

interface MediaPlayerAttributes extends HTMLAttributes<MediaPlayerElement> {
  preload?: string;
  load?: string;
  playsinline?: boolean;
}

declare module "preact" {
  namespace JSX {
    interface IntrinsicElements {
      "media-player": MediaPlayerAttributes;
      "media-provider": HTMLAttributes<HTMLElement>;
      "media-video-layout": HTMLAttributes<HTMLElement>;
    }
  }
}

declare module "preact/jsx-runtime" {
  namespace JSX {
    interface IntrinsicElements {
      "media-player": MediaPlayerAttributes;
      "media-provider": HTMLAttributes<HTMLElement>;
      "media-video-layout": HTMLAttributes<HTMLElement>;
    }
  }
}
