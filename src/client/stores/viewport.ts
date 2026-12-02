import { signal } from "@preact/signals";

function match(query: string): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches);
}

export const isMobile = signal(match("(max-width: 639px)"));
export const isDesktop = signal(match("(min-width: 960px)"));
export const isCoarsePointer = signal(match("(pointer: coarse)"));
export const isEpisodeDrawerViewport = signal(
  match("(max-width: 639px), (max-height: 500px) and (pointer: coarse)"),
);
export const isCompactLandscape = signal(match("(max-height: 500px) and (pointer: coarse)"));

let bound = false;

export function bindViewportListeners(): () => void {
  if (bound || typeof window === "undefined" || !window.matchMedia) {
    return () => {};
  }
  bound = true;

  const watchers: Array<[string, typeof isMobile]> = [
    ["(max-width: 639px)", isMobile],
    ["(min-width: 960px)", isDesktop],
    ["(pointer: coarse)", isCoarsePointer],
    ["(max-width: 639px), (max-height: 500px) and (pointer: coarse)", isEpisodeDrawerViewport],
    ["(max-height: 500px) and (pointer: coarse)", isCompactLandscape],
  ];

  const cleanups = watchers.map(([query, targetSignal]) => {
    const mql = window.matchMedia(query);
    targetSignal.value = mql.matches;
    const onChange = (event: MediaQueryListEvent) => {
      targetSignal.value = event.matches;
    };
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  });

  return () => {
    bound = false;
    cleanups.forEach((fn) => fn());
  };
}
