import { signal } from "@preact/signals";
import { registerSessionReset } from "./session";

export type SheetId =
  | "era-console"
  | "chat"
  | "vod-sources"
  | "feed-manage"
  | "feed-lightbox"
  | "ticket-preview"
  | "vault"
  | "player-episodes"
  | "companion";

export const activeSheet = signal<SheetId | null>(null);

export function openSheet(id: SheetId): void {
  activeSheet.value = id;
}

export function closeSheet(id?: SheetId): void {
  if (!id || activeSheet.value === id) {
    activeSheet.value = null;
  }
}

export function isSheetOpen(id: SheetId): boolean {
  return activeSheet.value === id;
}

registerSessionReset(() => {
  activeSheet.value = null;
});
