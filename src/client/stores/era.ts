import { computed, signal } from "@preact/signals";
import { ERAS, ERA_ORDER, isEraId } from "../config/eras";
import { readJson, STORAGE_KEYS, writeJson } from "../services/storage";
import { setSoundMuted } from "../services/soundEngine";
import type { EraId } from "../types";

interface EraPrefs {
  era: EraId;
  quietMode: boolean;
  effectsEnabled: boolean;
  soundEnabled: boolean;
  nickname: string;
  paletteVersion: number;
}

// 调色板版本升级：旧偏好（etp-prefs-v3 无 paletteVersion）一次性回到新默认奶油手账。
const PALETTE_VERSION = 2;

const DEFAULT_PREFS: EraPrefs = {
  era: "editorial",
  quietMode: false,
  effectsEnabled: true,
  soundEnabled: false,
  nickname: "發發",
  paletteVersion: PALETTE_VERSION,
};

function sanitizeNickname(value: unknown): string {
  const text = String(value || "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 16);
  return text || DEFAULT_PREFS.nickname;
}

function readPrefs(): { prefs: EraPrefs; migrated: boolean } {
  const raw = readJson<Partial<EraPrefs>>(STORAGE_KEYS.prefs, {});
  const hasPaletteVersion = Number(raw.paletteVersion) >= PALETTE_VERSION;
  return {
    prefs: {
      era: hasPaletteVersion && isEraId(raw.era) ? raw.era : DEFAULT_PREFS.era,
      quietMode: Boolean(raw.quietMode),
      effectsEnabled: raw.effectsEnabled === undefined ? DEFAULT_PREFS.effectsEnabled : Boolean(raw.effectsEnabled),
      soundEnabled: Boolean(raw.soundEnabled),
      nickname: sanitizeNickname(raw.nickname),
      paletteVersion: PALETTE_VERSION,
    },
    migrated: !hasPaletteVersion,
  };
}

const { prefs: initialPrefs, migrated: paletteMigrated } = readPrefs();

export const era = signal<EraId>(initialPrefs.era);
export const quietMode = signal<boolean>(initialPrefs.quietMode);
export const effectsEnabled = signal<boolean>(initialPrefs.effectsEnabled);
export const soundEnabled = signal<boolean>(initialPrefs.soundEnabled);
export const nickname = signal<string>(initialPrefs.nickname);

export const eraDefinition = computed(() => ERAS[era.value]);
export const eraOptions = ERA_ORDER.map((id) => ERAS[id]);

function persistPrefs(): void {
  writeJson(STORAGE_KEYS.prefs, {
    era: era.value,
    quietMode: quietMode.value,
    effectsEnabled: effectsEnabled.value,
    soundEnabled: soundEnabled.value,
    nickname: nickname.value,
    paletteVersion: PALETTE_VERSION,
  });
}

export function applyEraToDocument(): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  root.dataset.era = era.value;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", ERAS[era.value].themeColor);
  }
  document.body.classList.toggle("is-quiet-mode", quietMode.value);
  document.body.classList.toggle("is-effects-muted", !effectsEnabled.value || quietMode.value);
  document.body.classList.toggle("is-era-editorial", era.value === "editorial");
  root.dataset.colorMode = era.value === "editorial" || era.value === "romanova" ? "light" : "dark";
  setSoundMuted(!soundEnabled.value || quietMode.value);
}

export function setEra(next: EraId): void {
  if (!isEraId(next)) {
    return;
  }
  era.value = next;
  persistPrefs();
  applyEraToDocument();
}

export function setQuietMode(next: boolean): void {
  quietMode.value = Boolean(next);
  persistPrefs();
  applyEraToDocument();
}

export function setEffectsEnabled(next: boolean): void {
  effectsEnabled.value = Boolean(next);
  persistPrefs();
  applyEraToDocument();
}

export function setSoundEnabled(next: boolean): void {
  soundEnabled.value = Boolean(next);
  persistPrefs();
  applyEraToDocument();
}

export function setNickname(value: string): void {
  nickname.value = sanitizeNickname(value);
  persistPrefs();
}

export function randomEra(): EraId {
  return ERA_ORDER[Math.floor(Math.random() * ERA_ORDER.length)];
}

if (paletteMigrated) {
  persistPrefs();
}

applyEraToDocument();
