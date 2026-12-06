import { computed, signal } from "@preact/signals";
import {
  CONCERT_TICKET_ZONES,
  GACHA_CARDS,
  LYRIC_QUESTIONS,
  ORACLES,
} from "../config/fanContent";
import { vibrate } from "../services/haptics";
import { sound } from "../services/soundEngine";
import { readJson, readRaw, STORAGE_KEYS, writeJson, writeRaw } from "../services/storage";
import { era } from "./era";
import { enabledIdols, findIdol, primaryIdol } from "./idols";
import {
  addCustomMilestone,
  customMilestones,
  gachaCardCount,
  gachaCardIds,
  gachaOwnedTotal,
  issueTicket,
  journalState,
  recordGachaCard,
  recordHeat,
  recordLyricBestStreak,
  removeCustomMilestone,
  unlockBadge,
} from "./journal";
import { loadWatchlist, watchlist } from "./library";
import { setRoute } from "./router";
import { searchDrama, searchKeyword } from "./search";
import { closeSheet, openSheet } from "./sheets";
import { dispatchBurst, showToast } from "./ui";
import type {
  EraId,
  FanMood,
  FanTicket,
  GachaCardDefinition,
  IdolProfile,
  LightstickMode,
  LyricQuestion,
  MilestoneItem,
  OracleDefinition,
} from "../types";

export type ConcertTab = "live" | "gacha" | "arcade";
export type LedColor = "pink" | "purple" | "gold" | "gradient";
export type LedSpeed = "slow" | "normal" | "fast" | "still";
export type LyricFilter = "mixed" | "sulong" | "pangbao";

export interface LedSloganOption {
  text: string;
  idolId: string;
  accentColor: string;
}

export const concertTab = signal<ConcertTab>("live");
export const milestoneNow = signal<number>(Date.now());
export const lightstickMode = signal<LightstickMode>("volt");
export const lightstickPulse = signal(0);
export const ledOpen = signal(false);
export const ledText = signal("");
export const ledColor = signal<LedColor>("gradient");
export const ledSpeed = signal<LedSpeed>("normal");
export const ledRotated = signal(false);
export const lyricFilter = signal<LyricFilter>("mixed");

export const gachaDrawing = signal(false);
export const lastDrawnCard = signal<GachaCardDefinition | null>(null);
export const lastDrawWasNew = signal(false);
export const lastDrawCount = signal(0);
export const inspectedCard = signal<GachaCardDefinition | null>(null);
export const gachaTotalCount = GACHA_CARDS.length;
export const gachaCollectedCount = computed(() => gachaCardIds.value.length);
export const gachaTotalOwnedCount = computed(() => gachaOwnedTotal.value);

export function isGachaCardOwned(cardId: string): boolean {
  return gachaCardIds.value.includes(cardId);
}

export function getGachaCardCount(cardId: string): number {
  return gachaCardCount(cardId);
}

function pickWeightedGachaCard(): GachaCardDefinition {
  const roll = Math.random();
  const desiredRarity: GachaCardDefinition["rarity"] = roll < 0.1
    ? "hidden"
    : roll < 0.35
      ? "foil"
      : "regular";
  const bucket = GACHA_CARDS.filter((card) => card.rarity === desiredRarity);
  const pool = bucket.length > 0 ? bucket : GACHA_CARDS;
  return pool[Math.floor(Math.random() * pool.length)] || GACHA_CARDS[0];
}

export interface BlindBoxDrawResult {
  card: GachaCardDefinition;
  isNew: boolean;
  count: number;
}

export function drawBlindBox(): BlindBoxDrawResult {
  const card = pickWeightedGachaCard();
  const isNew = recordGachaCard(card.id);
  const count = gachaCardCount(card.id);
  lastDrawnCard.value = card;
  lastDrawWasNew.value = isNew;
  lastDrawCount.value = count;

  if (card.rarity === "hidden") {
    dispatchBurst("confetti");
    sound.ticket();
    vibrate("heartbeat");
  } else if (card.rarity === "foil") {
    dispatchBurst("sparkle");
    sound.chime();
    vibrate("success");
  } else {
    dispatchBurst("sparkle");
    sound.pop();
    vibrate("tap");
  }

  return { card, isNew, count };
}

export function openInspectCard(card: GachaCardDefinition): void {
  inspectedCard.value = card;
}

export function closeInspectCard(): void {
  inspectedCard.value = null;
}

const VAULT_CODES: Record<string, string> = {
  "09170327": "0917 × 0327 的双宝密信已经展开：罗曼城与圣所的灯，今晚只为你亮。",
  ROMANOVA: "罗曼城 VIP 密信：十万伏特满格，粉色灯海为你保留到安可。",
  SANCTUARY: "圣所后台密信：Miracle 咖啡已续杯，JJ20 的星海永远有你的位置。",
};

export function setConcertTab(tab: ConcertTab): void {
  if (tab === "arcade" || tab === "gacha" || tab === "live") {
    concertTab.value = tab;
    return;
  }
  concertTab.value = "live";
}

export function tickMilestones(now = Date.now()): void {
  milestoneNow.value = now;
}

export function parseMonthDay(monthDay: string): { month: number; day: number } | null {
  // 兼容管理抽屉常见的 YYYY-MM-DD 与既有种子数据的 MM-DD 两种格式。
  const match = String(monthDay || "").match(/^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})$/);
  if (!match) {
    return null;
  }
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? { month, day } : null;
}

const CELEBRATION_WINDOW_MS = 24 * 60 * 60 * 1000;

function formatMilestoneDateTime(date: Date, includeTime: boolean): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const datePart = `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
  if (!includeTime) {
    return datePart;
  }
  return `${datePart} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function buildMilestones(): MilestoneItem[] {
  return customMilestones.value
    .map((milestone): MilestoneItem => ({
      id: `custom-${milestone.id}`,
      idolId: "custom",
      title: milestone.title,
      subtitle: "本机自定义站次",
      dateText: milestone.dateText,
      targetAt: milestone.targetAt,
      isBirthday: false,
      isCustom: true,
      accentColor: milestone.color,
    }))
    .sort((left, right) => left.targetAt - right.targetAt);
}

export const milestones = computed<MilestoneItem[]>(() => buildMilestones());

export function isMilestoneCelebration(milestone: MilestoneItem, now = milestoneNow.value): boolean {
  const elapsed = now - milestone.targetAt;
  return elapsed >= 0 && elapsed < CELEBRATION_WINDOW_MS;
}

export function milestoneCountdown(targetAt: number, now = milestoneNow.value): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const remaining = Math.max(0, targetAt - now);
  const totalSeconds = Math.floor(remaining / 1000);
  return {
    days: Math.floor(totalSeconds / 86400),
    hours: Math.floor((totalSeconds % 86400) / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
  };
}

export function addMilestoneFromDate(title: string, dateText: string): boolean {
  const match = String(dateText || "")
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) {
    showToast("请选择站次时间", "warn");
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hasTime = match[4] !== undefined && match[5] !== undefined;
  const hour = hasTime ? Number(match[4]) : 0;
  const minute = hasTime ? Number(match[5]) : 0;
  if (
    month < 1 || month > 12
    || day < 1 || day > 31
    || hour < 0 || hour > 23
    || minute < 0 || minute > 59
  ) {
    showToast("请选择有效的站次时间", "warn");
    return false;
  }
  const target = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    target.getFullYear() !== year
    || target.getMonth() !== month - 1
    || target.getDate() !== day
  ) {
    showToast("请选择有效的站次时间", "warn");
    return false;
  }
  return Boolean(addCustomMilestone({
    title,
    targetAt: target.getTime(),
    dateText: formatMilestoneDateTime(target, hasTime),
    color: primaryIdol.value.theme.accentColor,
  }));
}

export function removeMilestone(id: string): void {
  if (id.startsWith("custom-")) {
    removeCustomMilestone(id.slice("custom-".length));
  }
}

export function celebrateMilestone(milestone: MilestoneItem): boolean {
  if (!isMilestoneCelebration(milestone)) {
    return false;
  }
  unlockBadge("star-code");
  dispatchBurst("confetti");
  sound.ticket();
  vibrate("success");
  return true;
}

export function setLightstickMode(mode: LightstickMode): void {
  lightstickMode.value = mode;
  sound.pop();
}

export function tapLightstick(): void {
  lightstickPulse.value += 1;
  recordHeat(1);
  vibrate("tap");
  sound.sparkle();
}

export function ledBannerSlogansForIdols(
  list: IdolProfile[] = enabledIdols.value,
  maxCount = 8,
): LedSloganOption[] {
  const items: LedSloganOption[] = [];
  const seen = new Set<string>();
  const buckets = list.map((idol) => ({
    idolId: idol.id,
    accentColor: idol.theme.accentColor,
    slogans: idol.supportSlogans.map((entry) => entry.trim()).filter(Boolean),
  }));
  const maxRounds = buckets.reduce((max, bucket) => Math.max(max, bucket.slogans.length), 0);
  for (let round = 0; round < maxRounds && items.length < maxCount; round += 1) {
    for (const bucket of buckets) {
      if (items.length >= maxCount) {
        break;
      }
      const text = bucket.slogans[round];
      if (!text || seen.has(text)) {
        continue;
      }
      seen.add(text);
      items.push({ text, idolId: bucket.idolId, accentColor: bucket.accentColor });
    }
  }
  return items;
}

export function defaultLedSloganForMode(
  mode: LightstickMode,
  list: IdolProfile[] = enabledIdols.value,
): string {
  const fallback = list[0]?.supportSlogans[0] || primaryIdol.value.supportSlogans[0] || "星光不负赶路人";
  if (mode === "sanctuary") {
    const sanctuaryIdol = list.find((idol) => idol.id === "pangbao" || idol.theme.eraId === "sanctuary");
    return sanctuaryIdol?.supportSlogans[0] || "林俊杰 JJ20 圣所";
  }
  if (mode === "volt") {
    const voltIdol = list.find((idol) => idol.id === "sulong" || idol.theme.eraId === "romanova");
    return voltIdol?.supportSlogans[0] || fallback;
  }
  if (mode === "duo") {
    for (const idol of list) {
      const joint = idol.supportSlogans.find((slogan) => /双担|×/.test(slogan));
      if (joint) {
        return joint;
      }
    }
    return "0917 × 0327 双担永恒";
  }
  return fallback;
}

export function openLedBanner(text?: string): void {
  const fallback = defaultLedSloganForMode(lightstickMode.value);
  ledText.value = String(text || ledText.value || fallback).slice(0, 24);
  ledRotated.value = false;
  ledOpen.value = true;
  unlockBadge("led-banner");
  sound.chime();
}

export function closeLedBanner(): void {
  ledOpen.value = false;
}

export function setLedRotation(next: boolean): void {
  ledRotated.value = Boolean(next);
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (const char of String(value)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function localDateKey(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

interface OracleState {
  date: string;
  oracleId: string;
}

function readOracleState(): OracleState | null {
  const raw = readJson<unknown>(STORAGE_KEYS.oracle, null);
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const source = raw as Record<string, unknown>;
  const date = String(source.date || "");
  const oracleId = String(source.oracleId || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && ORACLES.some((oracle) => oracle.id === oracleId)
    ? { date, oracleId }
    : null;
}

export const oracleState = signal<OracleState | null>(readOracleState());
export const oracleFlipped = signal(false);

export const oracleOfToday = computed<OracleDefinition>(() => (
  ORACLES[hashString(localDateKey()) % ORACLES.length]
));

export const isOracleDrawn = computed(() => oracleState.value?.date === localDateKey());

export const currentOracle = computed<OracleDefinition>(() => {
  const state = oracleState.value;
  if (state?.date === localDateKey()) {
    return ORACLES.find((oracle) => oracle.id === state.oracleId) || oracleOfToday.value;
  }
  return oracleOfToday.value;
});

export function drawOracle(): OracleDefinition {
  const oracle = oracleOfToday.value;
  if (!isOracleDrawn.value) {
    oracleState.value = { date: localDateKey(), oracleId: oracle.id };
    writeJson(STORAGE_KEYS.oracle, oracleState.value);
    dispatchBurst("sparkle");
    sound.chime();
    vibrate("success");
  }
  oracleFlipped.value = true;
  unlockBadge("daily-oracle");
  return oracle;
}

export function ensureWatchlistLoaded(): void {
  void loadWatchlist({ loading: watchlist.value.length === 0 });
}

export function searchFromConcert(keyword: string): void {
  const value = String(keyword || "").replace(/\s+/g, " ").trim().slice(0, 100);
  if (!value) {
    showToast("签文暂时没有指向片名", "warn");
    return;
  }
  searchKeyword.value = value;
  setRoute("stage");
  void searchDrama({ keyword: value });
}

function shuffle<T>(input: T[]): T[] {
  const list = [...input];
  for (let index = list.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [list[index], list[swap]] = [list[swap], list[index]];
  }
  return list;
}

function shuffleQuestionOptions(question: LyricQuestion): LyricQuestion {
  const correctOption = question.options[question.answerIndex];
  const options = shuffle([...question.options]) as [string, string, string, string];
  return { ...question, options, answerIndex: options.indexOf(correctOption) as 0 | 1 | 2 | 3 };
}

function lyricPoolFor(filter: LyricFilter): LyricQuestion[] {
  const filtered = filter === "sulong"
    ? LYRIC_QUESTIONS.filter((question) => question.artist === "sulong")
    : filter === "pangbao"
      ? LYRIC_QUESTIONS.filter((question) => question.artist === "pangbao")
      : [...LYRIC_QUESTIONS];
  // 每轮重新打乱选项，避免正确答案总落在 A 位。
  return filtered.map(shuffleQuestionOptions);
}

export const lyricPool = signal<LyricQuestion[]>(shuffle(lyricPoolFor("mixed")));
export const lyricIndex = signal(0);
export const lyricStreak = signal(0);
export const lyricFeedback = signal<{ selected: number; correct: boolean } | null>(null);
export const lyricBestStreak = computed(() => journalState.value.lyricBestStreak);
export const currentLyricQuestion = computed<LyricQuestion | null>(() => {
  const pool = lyricPool.value;
  if (pool.length === 0) {
    return null;
  }
  return pool[lyricIndex.value % pool.length] || null;
});

export function setLyricFilter(filter: LyricFilter): void {
  if (lyricFilter.value === filter) {
    return;
  }
  lyricFilter.value = filter;
  lyricPool.value = shuffle(lyricPoolFor(filter));
  lyricIndex.value = 0;
  lyricStreak.value = 0;
  lyricFeedback.value = null;
}

export function answerLyric(selected: number): boolean {
  const question = currentLyricQuestion.value;
  if (!question || lyricFeedback.value) {
    return false;
  }
  const correct = selected === question.answerIndex;
  lyricFeedback.value = { selected, correct };
  if (correct) {
    const next = lyricStreak.value + 1;
    lyricStreak.value = next;
    recordLyricBestStreak(next);
    sound.sparkle();
    vibrate("success");
  } else {
    lyricStreak.value = 0;
    sound.error();
    vibrate("warn");
  }
  return correct;
}

export function advanceLyric(): void {
  if (!lyricFeedback.value) {
    return;
  }
  lyricFeedback.value = null;
  const nextIndex = lyricIndex.value + 1;
  if (nextIndex >= lyricPool.value.length) {
    lyricPool.value = shuffle(lyricPoolFor(lyricFilter.value));
    lyricIndex.value = 0;
    return;
  }
  lyricIndex.value = nextIndex;
}

export const forgeStyle = signal<EraId>(primaryIdol.value.theme.eraId || era.value);
export const forgeIdolIds = signal<string[]>(enabledIdols.value.slice(0, 2).map((idol) => idol.id));
export const forgeSeat = signal<string>(CONCERT_TICKET_ZONES[0]);
export const forgeTagline = signal<string>("");
export const forgeNickname = signal<string>("");
export const forgeKeep = signal<boolean>(true);
export const forgeGenerating = signal<boolean>(false);
export const forgeSerial = signal<string>(
  `GALA-0917-0327-${String(Math.floor(100 + Math.random() * 900))}`,
);

export function setForgeStyle(next: EraId): void {
  forgeStyle.value = next;
}

export function toggleForgeIdol(id: string): void {
  const current = forgeIdolIds.value;
  if (current.includes(id)) {
    if (current.length <= 1) {
      showToast("至少保留一位偶像", "warn");
      return;
    }
    forgeIdolIds.value = current.filter((item) => item !== id);
    return;
  }
  forgeIdolIds.value = [...current, id].slice(-2);
}

export function setForgeSeat(seat: string): void {
  forgeSeat.value = String(seat || "").slice(0, 40);
}

export function setForgeTagline(text: string): void {
  forgeTagline.value = String(text || "").replace(/\s+/g, " ").trim().slice(0, 24);
}

export function setForgeNickname(text: string): void {
  forgeNickname.value = String(text || "").replace(/\s+/g, " ").trim().slice(0, 16);
}

export function defaultForgeTaglineForIdols(selectedIdols: IdolProfile[]): string {
  const list = selectedIdols.length > 0 ? selectedIdols : [primaryIdol.value];
  if (list.length === 1) {
    const single = list[0];
    return single.theme.eraName || single.nextEventLabel || `${single.name} · 星光盛典`;
  }
  const hasRomanova = list.some((idol) => idol.id === "sulong" || idol.theme.eraId === "romanova");
  const hasSanctuary = list.some((idol) => idol.id === "pangbao" || idol.theme.eraId === "sanctuary");
  if (hasRomanova && hasSanctuary) {
    return "罗曼城 × 圣所 · 星光盛典";
  }
  const labels = list
    .map((idol) => idol.theme.eraName || idol.name)
    .filter(Boolean);
  return labels.join(" × ").slice(0, 24) || `${primaryIdol.value.theme.eraName} · 星光盛典`;
}

export function buildForgeTicket(): FanTicket {
  const selected = forgeIdolIds.value
    .map((id) => findIdol(id))
    .filter((idol): idol is IdolProfile => Boolean(idol));
  const idols = selected.length > 0 ? selected : [primaryIdol.value];
  const names = idols.map((idol) => idol.name).join(" × ");
  const title = forgeTagline.value || defaultForgeTaglineForIdols(idols);
  const holder = forgeNickname.value || "發發";
  const mood: FanMood = idols.length === 1 && idols[0].id === "pangbao" ? "coffee" : "volt";
  return {
    id: `concert-${forgeSerial.value}`,
    detailUrl: `concert://gala/${forgeSerial.value}`,
    dramaName: `STARLIGHT CONCERT · ${names}`.slice(0, 80),
    episodeNumber: 0,
    episodeTitle: title,
    progressSeconds: 0,
    durationSeconds: 0,
    mood,
    moodCount: 1,
    note: holder.slice(0, 24),
    issuedAt: Date.now(),
    style: forgeStyle.value,
    serial: forgeSerial.value,
  };
}

export async function generateConcertPoster(): Promise<"preview" | "download" | "failed"> {
  if (forgeGenerating.value) {
    return "failed";
  }
  forgeGenerating.value = true;
  try {
    const ticket = buildForgeTicket();
    // ticketPoster 必须保持懒加载拆包：只有用户点击导出时才拉取 Canvas 绘制模块。
    const poster = await import("../services/ticketPoster");
    const result = await poster.generateTicketPoster(ticket, { style: ticket.style });
    const outcome = await poster.saveTicketPoster(result);
    if (forgeKeep.value) {
      issueTicket({
        detailUrl: ticket.detailUrl,
        dramaName: ticket.dramaName,
        episodeNumber: 0,
        episodeTitle: ticket.episodeTitle,
        mood: ticket.mood,
        note: `${forgeSeat.value}`.slice(0, 24),
        style: ticket.style,
        silent: true,
      });
    }
    unlockBadge("ticket-crafter");
    if (outcome === "failed") {
      showToast("电子票生成好了，但当前浏览器没有完成保存", "warn");
    } else {
      showToast(outcome === "preview" ? "高清电子票已生成，长按可存相册" : "高清电子票已下载", "ok");
    }
    return outcome;
  } catch (error) {
    showToast(error instanceof Error ? error.message : "电子票生成失败", "warn");
    return "failed";
  } finally {
    forgeGenerating.value = false;
  }
}

export const vaultSecretCode = signal<string>(readRaw(STORAGE_KEYS.vaultSecret) || "");

export function openVault(): void {
  openSheet("vault");
}

export function closeVault(): void {
  closeSheet("vault");
}

export function submitVaultSecret(raw: string): { ok: boolean; message: string } {
  const code = String(raw || "").replace(/\s+/g, "").toUpperCase();
  const message = VAULT_CODES[code];
  if (!message) {
    return { ok: false, message: "暗号没有对上，再想想双宝的星章数字？" };
  }
  vaultSecretCode.value = code;
  writeRaw(STORAGE_KEYS.vaultSecret, code);
  unlockBadge("star-code");
  dispatchBurst("confetti");
  sound.ticket();
  vibrate("success");
  return { ok: true, message };
}

export function clearTransientConcertState(): void {
  ledOpen.value = false;
  ledRotated.value = false;
  lyricFeedback.value = null;
  forgeGenerating.value = false;
  gachaDrawing.value = false;
  inspectedCard.value = null;
}
