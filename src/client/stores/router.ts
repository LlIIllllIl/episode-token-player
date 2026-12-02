import { signal } from "@preact/signals";
import type { AppRoute } from "../types";

export const TAB_ROUTES: AppRoute[] = ["stage", "feed", "concert", "library"];

const VALID_ROUTES = new Set<AppRoute>(["stage", "feed", "concert", "library", "play"]);
const scrollMemory = new Map<AppRoute, number>();

export function resolveRouteHash(hash: string): AppRoute {
  const raw = String(hash || "").replace(/^#\/?/, "").toLowerCase();
  // 兼容旧版 #/search，正式路由统一到 #/stage。
  if (raw === "search" || raw === "") {
    return "stage";
  }
  return VALID_ROUTES.has(raw as AppRoute) ? (raw as AppRoute) : "stage";
}

export const route = signal<AppRoute>(resolveRouteHash(
  typeof window !== "undefined" ? window.location.hash : "",
));

function writeHash(next: AppRoute, replace = false): void {
  if (typeof window === "undefined") {
    return;
  }
  const desired = `#/${next}`;
  if (window.location.hash === desired) {
    return;
  }
  const url = `${window.location.pathname}${window.location.search}${desired}`;
  if (replace) {
    window.history.replaceState(null, "", url);
  } else {
    window.location.hash = desired;
  }
}

export function saveScrollPosition(target: AppRoute = route.value): void {
  if (typeof window !== "undefined") {
    scrollMemory.set(target, window.scrollY);
  }
}

export function restoreScrollPosition(target: AppRoute = route.value): void {
  if (typeof window === "undefined") {
    return;
  }
  const saved = scrollMemory.get(target) || 0;
  requestAnimationFrame(() => {
    window.scrollTo({ top: saved, behavior: "auto" });
  });
}

export function setRoute(next: AppRoute, { updateHash = true, replace = false } = {}): void {
  if (next === route.value) {
    if (updateHash) {
      writeHash(next, replace);
    }
    return;
  }
  saveScrollPosition();
  route.value = next;
  if (updateHash) {
    writeHash(next, replace);
  }
  restoreScrollPosition(next);
}

export function syncRouteFromHash(): void {
  if (typeof window === "undefined") {
    return;
  }
  const resolved = resolveRouteHash(window.location.hash);
  if (window.location.hash === "#/search") {
    writeHash(resolved, true);
  }
  if (resolved !== route.value) {
    saveScrollPosition();
    route.value = resolved;
    restoreScrollPosition(resolved);
  }
}

export function isPlayRoute(): boolean {
  return route.value === "play";
}
