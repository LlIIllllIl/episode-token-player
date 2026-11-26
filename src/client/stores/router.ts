import { ROUTES } from "@legacy/core/constants.js";
import { signal } from "@preact/signals";
import type { AppRoute } from "../types";

export const route = signal<AppRoute>("search");

export function syncHash(target: AppRoute): void {
  const desired = target === "play" ? ROUTES.play : ROUTES.search;
  if (typeof window !== "undefined" && window.location.hash !== desired) {
    window.location.hash = desired;
  }
}

export function setRoute(target: AppRoute, { updateHash = true } = {}): void {
  route.value = target;
  if (updateHash) {
    syncHash(target);
  }
}

export function isPlayHash(): boolean {
  return typeof window !== "undefined" && window.location.hash === ROUTES.play;
}
