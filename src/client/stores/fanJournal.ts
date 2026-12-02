import { computed, signal } from "@preact/signals";
import type { MascotId } from "../types";
import { fanStats, localDateKey } from "./fan";
import { confirmAction, showToast } from "./toast";

export type FanMood = "volt" | "coffee" | "leaf" | "tissue";
export type FanCompanion = MascotId | "dual";
export type FanMoodCounts = Partial<Record<FanMood, number>>;

export interface FanMoodMeta {
  id: FanMood;
  emoji: string;
  label: string;
  shortLabel: string;
  bookmarkLabel: string;
  callLine: string;
  color: string;
  palette: readonly string[];
  sound: "cheer_pop" | "coffee_clink" | "leaf_crunch" | "stamp_thud";
}

export const FAN_MOOD_ORDER: readonly FanMood[] = Object.freeze([
  "volt",
  "coffee",
  "leaf",
  "tissue",
]);

export const FAN_MOOD_META: Record<FanMood, FanMoodMeta> = Object.freeze({
  volt: {
    id: "volt",
    emoji: "⚡",
    label: "十万伏特",
    shortLabel: "高能",
    bookmarkLabel: "十万伏特名场面",
    callLine: "十万伏特充满，这段高能我陪你一起喊",
    color: "#ff4f9a",
    palette: ["#ff4f9a", "#ffd166", "#ff9ec7"],
    sound: "cheer_pop",
  },
  coffee: {
    id: "coffee",
    emoji: "☕",
    label: "续杯咖啡",
    shortLabel: "发糖",
    bookmarkLabel: "续杯发糖名场面",
    callLine: "续杯成功，甜的部分慢慢看",
    color: "#9567c7",
    palette: ["#9567c7", "#c4a7ff", "#ffd166"],
    sound: "coffee_clink",
  },
  leaf: {
    id: "leaf",
    emoji: "🍃",
    label: "喂片叶子",
    shortLabel: "爆笑",
    bookmarkLabel: "爆笑下饭名场面",
    callLine: "叶子咔嚓一声，笑点接住啦",
    color: "#49a86b",
    palette: ["#49a86b", "#52b788", "#ffd166"],
    sound: "leaf_crunch",
  },
  tissue: {
    id: "tissue",
    emoji: "🌙",
    label: "递纸巾",
    shortLabel: "泪目",
    bookmarkLabel: "刀子泪目名场面",
    callLine: "纸巾递上，想哭就哭一会儿",
    color: "#7c5bd6",
    palette: ["#7c5bd6", "#b794f4", "#ffd166"],
    sound: "stamp_thud",
  },
});

export interface FanTicket {
  id: string;
  serialNo: string;
  dramaName: string;
  episodeTitle: string;
  watchedAt: number;
  slotLabel: string;
  companion: FanCompanion;
  moods: FanMoodCounts;
  note: string;
}

export interface FanBookmark {
  id: string;
  detailUrl: string;
  dramaName: string;
  episodeIndex: number;
  timeSeconds: number;
  mood: FanMood;
  label: string;
  createdAt: number;
}

export const TICKETS_KEY = "etp:fan-tickets:v1";
export const BOOKMARKS_KEY = "etp:fan-bookmarks:v1";
export const BADGES_KEY = "etp:fan-badges:v1";
export const MAX_TICKETS = 200;
export const MAX_BOOKMARKS = 300;
export const TICKET_NOTE_MAX = 24;

const COMPANIONS = new Set<FanCompanion>(["sulong", "pangbao", "dual"]);
const MOOD_IDS = new Set<string>(FAN_MOOD_ORDER);

function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readJson(key: string): unknown {
  try {
    const raw = safeStorage()?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function persist(key: string, value: unknown): void {
  try {
    safeStorage()?.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式或配额受限时保持内存态，刷新后自然回到默认值。
  }
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, maxLength) : "";
}

function asTimestamp(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function asIndex(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : -1;
}

function normalizeMoods(raw: unknown): FanMoodCounts {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const source = raw as Record<string, unknown>;
  const moods: FanMoodCounts = {};
  for (const mood of FAN_MOOD_ORDER) {
    const count = source[mood];
    if (typeof count === "number" && Number.isSafeInteger(count) && count > 0) {
      moods[mood] = Math.min(9999, count);
    }
  }
  return moods;
}

function normalizeCompanion(raw: unknown): FanCompanion {
  return typeof raw === "string" && COMPANIONS.has(raw as FanCompanion)
    ? (raw as FanCompanion)
    : "dual";
}

function normalizeMood(raw: unknown): FanMood | null {
  return typeof raw === "string" && MOOD_IDS.has(raw) ? (raw as FanMood) : null;
}

function normalizeSerial(raw: unknown, seed: string): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  return /^NO\.0917-0327-\d{3}$/.test(value) ? value : makeSerial(seed);
}

function normalizeTickets(raw: unknown): FanTicket[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const tickets: FanTicket[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const source = entry as Record<string, unknown>;
    const dramaName = cleanText(source.dramaName, 60);
    const episodeTitle = cleanText(source.episodeTitle, 60);
    if (!dramaName || !episodeTitle) {
      continue;
    }
    const watchedAt = asTimestamp(source.watchedAt, Date.now());
    const id = cleanText(source.id, 80) || `ticket-${watchedAt}-${tickets.length}`;
    tickets.push({
      id,
      serialNo: normalizeSerial(source.serialNo, id),
      dramaName,
      episodeTitle,
      watchedAt,
      slotLabel: cleanText(source.slotLabel, 20) || slotLabelFor(watchedAt),
      companion: normalizeCompanion(source.companion),
      moods: normalizeMoods(source.moods),
      note: cleanText(source.note, TICKET_NOTE_MAX),
    });
    if (tickets.length >= MAX_TICKETS) {
      break;
    }
  }
  return tickets;
}

function normalizeBookmarks(raw: unknown): FanBookmark[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const bookmarks: FanBookmark[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const source = entry as Record<string, unknown>;
    const mood = normalizeMood(source.mood);
    const episodeIndex = asIndex(source.episodeIndex);
    const timeSeconds = source.timeSeconds;
    if (!mood || episodeIndex < 0 || typeof timeSeconds !== "number" || !Number.isFinite(timeSeconds) || timeSeconds < 0) {
      continue;
    }
    const createdAt = asTimestamp(source.createdAt, Date.now());
    bookmarks.push({
      id: cleanText(source.id, 80) || `bookmark-${createdAt}-${bookmarks.length}`,
      detailUrl: cleanText(source.detailUrl, 500),
      dramaName: cleanText(source.dramaName, 60),
      episodeIndex,
      timeSeconds: Math.max(0, timeSeconds),
      mood,
      label: cleanText(source.label, 40) || FAN_MOOD_META[mood].bookmarkLabel,
      createdAt,
    });
    if (bookmarks.length >= MAX_BOOKMARKS) {
      break;
    }
  }
  return bookmarks;
}

function normalizeBadgeIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const list: string[] = [];
  for (const entry of raw) {
    if (typeof entry === "string" && entry && !seen.has(entry)) {
      seen.add(entry);
      list.push(entry);
    }
  }
  return list;
}

function makeSerial(seed: string): string {
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 31 + char.charCodeAt(0)) % 1000003;
  }
  return `NO.0917-0327-${String(hash % 1000).padStart(3, "0")}`;
}

export function slotLabelFor(timestamp: number): string {
  const date = new Date(timestamp);
  const hour = date.getHours();
  const pad = (value: number) => String(value).padStart(2, "0");
  const clock = `${pad(hour)}:${pad(date.getMinutes())}`;
  if (hour >= 21 || hour < 5) {
    return `深夜档 ${clock}`;
  }
  if (hour >= 17) {
    return `晚间档 ${clock}`;
  }
  if (hour >= 12) {
    return `午后档 ${clock}`;
  }
  return `上午档 ${clock}`;
}

let ticketSeq = 0;
let bookmarkSeq = 0;

export const fanTickets = signal<FanTicket[]>(normalizeTickets(readJson(TICKETS_KEY)));
export const fanBookmarks = signal<FanBookmark[]>(normalizeBookmarks(readJson(BOOKMARKS_KEY)));
export const fanBadgesSeen = signal<string[]>(normalizeBadgeIds(readJson(BADGES_KEY)));
export const ticketPreview = signal<{ dataUrl: string; fileName: string } | null>(null);

export const fanTicketCount = computed<number>(() => fanTickets.value.length);
export const fanBookmarkCount = computed<number>(() => fanBookmarks.value.length);

export function bookmarksForEpisode(detailUrl: string, episodeIndex: number): FanBookmark[] {
  const key = String(detailUrl || "");
  return fanBookmarks.value
    .filter((item) => item.detailUrl === key && item.episodeIndex === episodeIndex)
    .sort((left, right) => left.timeSeconds - right.timeSeconds);
}

export interface IssueTicketInput {
  dramaName: string;
  episodeTitle: string;
  watchedAt?: number;
  companion?: FanCompanion;
  mood?: FanMood;
  moodCounts?: FanMoodCounts;
  silent?: boolean;
}

export function issueTicket(input: IssueTicketInput): FanTicket | null {
  const dramaName = cleanText(input.dramaName, 60);
  const episodeTitle = cleanText(input.episodeTitle, 60);
  if (!dramaName || !episodeTitle) {
    return null;
  }
  const watchedAt = asTimestamp(input.watchedAt, Date.now());
  const dateKey = localDateKey(new Date(watchedAt));
  const companion = normalizeCompanion(input.companion);
  // 本集累计心情计数是绝对值；合并时取 max，避免上次打孔或自动签票重复累加。
  const inputCounts = normalizeMoods(input.moodCounts);
  const hasInputCounts = Object.keys(inputCounts).length > 0;
  const existingIndex = fanTickets.value.findIndex((ticket) => (
    ticket.dramaName === dramaName
    && ticket.episodeTitle === episodeTitle
    && localDateKey(new Date(ticket.watchedAt)) === dateKey
  ));

  let ticket: FanTicket;
  if (existingIndex >= 0) {
    const existing = fanTickets.value[existingIndex];
    const moods = { ...existing.moods };
    for (const [mood, count] of Object.entries(inputCounts)) {
      moods[mood as FanMood] = Math.max(moods[mood as FanMood] || 0, count);
    }
    if (input.mood && !hasInputCounts) {
      moods[input.mood] = (moods[input.mood] || 0) + 1;
    }
    ticket = {
      ...existing,
      watchedAt,
      slotLabel: slotLabelFor(watchedAt),
      companion,
      moods,
    };
    const next = [...fanTickets.value];
    next.splice(existingIndex, 1);
    next.unshift(ticket);
    fanTickets.value = next;
  } else {
    const id = `ticket-${watchedAt}-${++ticketSeq}`;
    const moods: FanMoodCounts = { ...inputCounts };
    if (input.mood && !hasInputCounts) {
      moods[input.mood] = 1;
    }
    ticket = {
      id,
      serialNo: makeSerial(id),
      dramaName,
      episodeTitle,
      watchedAt,
      slotLabel: slotLabelFor(watchedAt),
      companion,
      moods,
      note: "",
    };
    fanTickets.value = [ticket, ...fanTickets.value].slice(0, MAX_TICKETS);
  }

  persist(TICKETS_KEY, fanTickets.value);
  checkBadgeUnlocks();
  if (!input.silent) {
    showToast(input.mood ? "心情贴纸已贴进本集票根" : "票根已经打孔收好啦", "ok", { durationMs: 2200 });
  }
  return ticket;
}

export function tagEpisodeMood(input: {
  dramaName: string;
  episodeTitle: string;
  companion?: FanCompanion;
  mood: FanMood;
  moodCounts?: FanMoodCounts;
  watchedAt?: number;
}): FanTicket | null {
  return issueTicket({ ...input, silent: false });
}

export function updateTicketNote(id: string, note: unknown): void {
  const value = cleanText(note, TICKET_NOTE_MAX);
  let changed = false;
  fanTickets.value = fanTickets.value.map((ticket) => {
    if (ticket.id !== id || ticket.note === value) {
      return ticket;
    }
    changed = true;
    return { ...ticket, note: value };
  });
  if (changed) {
    persist(TICKETS_KEY, fanTickets.value);
  }
}

export interface AddBookmarkInput {
  detailUrl?: string;
  dramaName?: string;
  episodeIndex: number;
  timeSeconds: number;
  mood: FanMood;
  label?: string;
  createdAt?: number;
}

export function addBookmark(input: AddBookmarkInput): FanBookmark | null {
  if (!Number.isFinite(input.timeSeconds) || input.timeSeconds < 0) {
    return null;
  }
  if (!Number.isSafeInteger(input.episodeIndex) || input.episodeIndex < 0) {
    return null;
  }
  const mood = normalizeMood(input.mood);
  if (!mood) {
    return null;
  }
  const detailUrl = cleanText(input.detailUrl, 500);
  const dramaName = cleanText(input.dramaName, 60);
  const timeSeconds = Math.floor(input.timeSeconds);
  const createdAt = asTimestamp(input.createdAt, Date.now());
  const existingIndex = fanBookmarks.value.findIndex((item) => (
    item.detailUrl === detailUrl
    && item.episodeIndex === input.episodeIndex
    && Math.floor(item.timeSeconds) === timeSeconds
  ));
  let bookmark: FanBookmark;
  if (existingIndex >= 0) {
    const existing = fanBookmarks.value[existingIndex];
    bookmark = {
      ...existing,
      dramaName: dramaName || existing.dramaName,
      mood,
      label: cleanText(input.label, 40) || FAN_MOOD_META[mood].bookmarkLabel,
      createdAt,
    };
    const next = [...fanBookmarks.value];
    next.splice(existingIndex, 1);
    next.unshift(bookmark);
    fanBookmarks.value = next;
  } else {
    bookmark = {
      id: `bookmark-${createdAt}-${++bookmarkSeq}`,
      detailUrl,
      dramaName,
      episodeIndex: input.episodeIndex,
      timeSeconds,
      mood,
      label: cleanText(input.label, 40) || FAN_MOOD_META[mood].bookmarkLabel,
      createdAt,
    };
    fanBookmarks.value = [bookmark, ...fanBookmarks.value].slice(0, MAX_BOOKMARKS);
  }
  persist(BOOKMARKS_KEY, fanBookmarks.value);
  checkBadgeUnlocks();
  return bookmark;
}

export function removeBookmark(id: string): void {
  const next = fanBookmarks.value.filter((item) => item.id !== id);
  if (next.length === fanBookmarks.value.length) {
    return;
  }
  fanBookmarks.value = next;
  persist(BOOKMARKS_KEY, next);
}

export function formatBookmarkClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function openTicketPreview(dataUrl: string, fileName: string): void {
  ticketPreview.value = { dataUrl, fileName };
}

export function closeTicketPreview(): void {
  ticketPreview.value = null;
}

export interface FanBadge {
  id: string;
  name: string;
  hint: string;
  emoji: string;
  check: (snapshot: FanBadgeSnapshot) => boolean;
}

export interface FanBadgeSnapshot {
  tickets: FanTicket[];
  bookmarks: FanBookmark[];
  feedSulong: number;
  feedPangbao: number;
  wrongFeed: boolean;
  theaterCount: number;
  eggs: readonly string[];
  now: Date;
}

function countEpisodesOnDate(tickets: FanTicket[], dateKey: string): number {
  const keys = new Set<string>();
  for (const ticket of tickets) {
    if (localDateKey(new Date(ticket.watchedAt)) === dateKey) {
      keys.add(`${ticket.dramaName}::${ticket.episodeTitle}`);
    }
  }
  return keys.size;
}

function hasDawnTicket(tickets: FanTicket[]): boolean {
  return tickets.some((ticket) => {
    const hour = new Date(ticket.watchedAt).getHours();
    return hour >= 0 && hour < 4;
  });
}

function isAnniversary(date: Date): boolean {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return (month === 9 && day === 17) || (month === 3 && day === 27);
}

export const FAN_BADGES: readonly FanBadge[] = Object.freeze([
  {
    id: "sanctuary-first",
    name: "圣所初遇",
    hint: "收下第一张放映室票根",
    emoji: "🎟️",
    check: ({ tickets }) => tickets.length >= 1,
  },
  {
    id: "volt-triple",
    name: "十万伏特连击",
    hint: "同一天看完 3 集",
    emoji: "⚡",
    check: ({ tickets, now }) => countEpisodesOnDate(tickets, localDateKey(now)) >= 3,
  },
  {
    id: "dawn-watch",
    name: "黎明守望者",
    hint: "在 00:00–04:00 留下票根",
    emoji: "🌙",
    check: ({ tickets }) => hasDawnTicket(tickets),
  },
  {
    id: "wrong-feed",
    name: "喂反了啦！",
    hint: "把叶子递给胖宝或咖啡递给素龙",
    emoji: "🙃",
    check: ({ wrongFeed }) => wrongFeed,
  },
  {
    id: "balance-master",
    name: "端水大师",
    hint: "双宝投喂持平且各满 5 次",
    emoji: "⚖️",
    check: ({ feedSulong, feedPangbao }) => (
      feedSulong >= 5 && feedPangbao >= 5 && feedSulong === feedPangbao
    ),
  },
  {
    id: "theater-expert",
    name: "听相声专家",
    hint: "听过 10 段双宝舞台相声",
    emoji: "🎙️",
    check: ({ theaterCount }) => theaterCount >= 10,
  },
  {
    id: "feed-regular",
    name: "寻叶 / 咖啡常客",
    hint: "给同一位搭子投喂满 10 次",
    emoji: "🍃",
    check: ({ feedSulong, feedPangbao }) => feedSulong >= 10 || feedPangbao >= 10,
  },
  {
    id: "star-code",
    name: "0917 / 0327 星章",
    hint: "搜到暗号或在纪念日留下票根",
    emoji: "🌟",
    check: ({ eggs, now, tickets }) => (
      eggs.includes("search-dual")
      || eggs.includes("search-sulong")
      || eggs.includes("search-pangbao")
      || (isAnniversary(now) && tickets.length > 0)
    ),
  },
]);

export function buildBadgeSnapshot(now = new Date()): FanBadgeSnapshot {
  const stats = fanStats.value;
  return {
    tickets: fanTickets.value,
    bookmarks: fanBookmarks.value,
    feedSulong: stats.feedSulong,
    feedPangbao: stats.feedPangbao,
    wrongFeed: stats.wrongFeedSulong || stats.wrongFeedPangbao,
    theaterCount: stats.theaterSeenIds.length,
    eggs: stats.eggsFound,
    now,
  };
}

export const unlockedBadgeIds = computed<string[]>(() => {
  const snapshot = buildBadgeSnapshot();
  return FAN_BADGES.filter((badge) => badge.check(snapshot)).map((badge) => badge.id);
});

export function checkBadgeUnlocks(): void {
  const unlocked = unlockedBadgeIds.value;
  const seen = fanBadgesSeen.value;
  const fresh = unlocked.filter((id) => !seen.includes(id));
  if (fresh.length === 0) {
    return;
  }
  const nextSeen = [...seen, ...fresh];
  fanBadgesSeen.value = nextSeen;
  persist(BADGES_KEY, nextSeen);
  fresh.slice(0, 2).forEach((id) => {
    const badge = FAN_BADGES.find((entry) => entry.id === id);
    if (badge) {
      showToast(`解锁「${badge.name}」徽章`, "ok", { durationMs: 2600 });
    }
  });
  if (fresh.length > 2) {
    showToast(`还有 ${fresh.length - 2} 枚徽章一起点亮了`, "ok", { durationMs: 2600 });
  }
}

export interface FanJournalExport {
  version: 1;
  exportedAt: string;
  tickets: FanTicket[];
  bookmarks: FanBookmark[];
  badges: string[];
}

export function buildJournalExport(now = new Date()): string {
  const payload: FanJournalExport = {
    version: 1,
    exportedAt: now.toISOString(),
    tickets: fanTickets.value,
    bookmarks: fanBookmarks.value,
    badges: fanBadgesSeen.value,
  };
  return JSON.stringify(payload);
}

export interface ImportJournalResult {
  ok: boolean;
  message: string;
  tickets: number;
  bookmarks: number;
}

export function importJournalJson(raw: string): ImportJournalResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(raw || ""));
  } catch {
    return { ok: false, message: "这个文件读不出来，换一份手账备份试试", tickets: 0, bookmarks: 0 };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, message: "手账备份格式不对", tickets: 0, bookmarks: 0 };
  }
  const source = parsed as Record<string, unknown>;
  if (!Array.isArray(source.tickets) && !Array.isArray(source.bookmarks)) {
    return { ok: false, message: "手账备份里没有票根或书签", tickets: 0, bookmarks: 0 };
  }
  const tickets = normalizeTickets(source.tickets);
  const bookmarks = normalizeBookmarks(source.bookmarks);
  fanTickets.value = tickets;
  fanBookmarks.value = bookmarks;
  const importedBadges = normalizeBadgeIds(source.badges);
  const seen = new Set([...fanBadgesSeen.value, ...importedBadges]);
  fanBadgesSeen.value = [...seen];
  persist(TICKETS_KEY, tickets);
  persist(BOOKMARKS_KEY, bookmarks);
  persist(BADGES_KEY, fanBadgesSeen.value);
  return {
    ok: true,
    message: `手账恢复好了：${tickets.length} 张票根、${bookmarks.length} 条高能书签`,
    tickets: tickets.length,
    bookmarks: bookmarks.length,
  };
}

export async function clearJournal(): Promise<boolean> {
  const confirmed = await confirmAction({
    title: "清空本机手账",
    message: "会清空这台设备上的票根、高能书签和徽章记录，确定吗？",
    confirmLabel: "确定清空",
    danger: true,
  });
  if (!confirmed) {
    return false;
  }
  fanTickets.value = [];
  fanBookmarks.value = [];
  fanBadgesSeen.value = [];
  persist(TICKETS_KEY, []);
  persist(BOOKMARKS_KEY, []);
  persist(BADGES_KEY, []);
  showToast("本机手账已清空", "ok");
  return true;
}
