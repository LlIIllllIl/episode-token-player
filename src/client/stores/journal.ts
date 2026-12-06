import { computed, signal } from "@preact/signals";
import { BADGE_DEFINITIONS, FAN_MOOD_META } from "../config/fanContent";
import { isEraId } from "../config/eras";
import { readJson, STORAGE_KEYS, writeJson } from "../services/storage";
import { localDateKey } from "../utils/time";
import { era } from "./era";
import { confirmAction, showToast } from "./ui";
import type {
  BadgeId,
  CustomMilestone,
  DanmakuItem,
  FanMood,
  FanTicket,
  FeedMedia,
  FeedPlatform,
  HighEnergyBookmark,
  IdolFeedPost,
  JournalState,
  SavedFeedPost,
  SocialPlatform,
  TicketStyle,
} from "../types";

export const MAX_TICKETS = 200;
export const MAX_BOOKMARKS = 300;
export const MAX_SAVED_FEED_POSTS = 200;
export const TICKET_NOTE_MAX = 24;
const MAX_IMPORT_CHARS = 2_000_000;

const MOOD_IDS: readonly FanMood[] = ["volt", "coffee", "leaf", "tissue"];
const BADGE_IDS = new Set<string>(BADGE_DEFINITIONS.map((badge) => badge.id));
const PLATFORMS: readonly FeedPlatform[] = ["instagram", "x", "weibo", "youtube", "bilibili"];
const DANMAKU_COLORS = new Set(["pink", "purple", "gold"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, maxLength)
    : "";
}

function finiteNumber(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function integerInRange(value: unknown, minimum: number, maximum: number, fallback = 0): number {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= minimum && number <= maximum
    ? number
    : fallback;
}

function timestamp(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function normalizeMood(value: unknown): FanMood | null {
  return MOOD_IDS.includes(value as FanMood) ? (value as FanMood) : null;
}

function normalizeStyle(value: unknown, fallback: TicketStyle): TicketStyle {
  return isEraId(value) ? value : fallback;
}

function makeSerial(seed: string): string {
  let hash = 7;
  for (const char of seed) {
    hash = (hash * 31 + char.charCodeAt(0)) % 1000003;
  }
  return `NO.0917-0327-${String(hash % 1000).padStart(3, "0")}`;
}

function safeUrl(value: unknown, { relative = true } = {}): string {
  const text = cleanText(value, 2048);
  if (!text || /[\u0000-\u001f\u007f]/.test(text)) {
    return "";
  }
  if (relative && text.startsWith("/") && !text.startsWith("//")) {
    return text;
  }
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function nullableCount(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function safeColor(value: unknown): string {
  const text = String(value || "");
  return /^#[0-9a-f]{3,8}$/i.test(text) ? text : "#f05a97";
}

function normalizeTickets(raw: unknown, now = Date.now()): FanTicket[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const tickets: FanTicket[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    const detailUrl = cleanText(entry.detailUrl, 1000);
    const dramaName = cleanText(entry.dramaName, 80);
    if (!detailUrl || !dramaName) {
      continue;
    }
    const issuedAt = timestamp(entry.issuedAt, now);
    const episodeNumber = integerInRange(entry.episodeNumber, 0, 100000, 0);
    const id = cleanText(entry.id, 100) || `ticket-${issuedAt}-${tickets.length}`;
    const mood = normalizeMood(entry.mood) || "volt";
    const serial = /^NO\.0917-0327-\d{3}$/.test(String(entry.serial || ""))
      ? String(entry.serial)
      : makeSerial(`${id}:${detailUrl}:${episodeNumber}`);
    tickets.push({
      id,
      detailUrl,
      dramaName,
      episodeNumber,
      episodeTitle: cleanText(entry.episodeTitle, 120) || `第 ${episodeNumber} 集`,
      progressSeconds: finiteNumber(entry.progressSeconds),
      durationSeconds: finiteNumber(entry.durationSeconds),
      mood,
      moodCount: integerInRange(entry.moodCount, 1, 9999, 1),
      note: cleanText(entry.note, TICKET_NOTE_MAX),
      issuedAt,
      style: normalizeStyle(entry.style, "starlight"),
      serial,
    });
    if (tickets.length >= MAX_TICKETS) {
      break;
    }
  }
  return tickets.sort((left, right) => right.issuedAt - left.issuedAt);
}

function normalizeBookmarks(raw: unknown, now = Date.now()): HighEnergyBookmark[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const bookmarks: HighEnergyBookmark[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    const mood = normalizeMood(entry.mood);
    const detailUrl = cleanText(entry.detailUrl, 1000);
    const episodeNumber = integerInRange(entry.episodeNumber, 0, 100000, 0);
    const seconds = finiteNumber(entry.seconds, -1);
    if (!mood || !detailUrl || seconds < 0) {
      continue;
    }
    const createdAt = timestamp(entry.createdAt, now);
    bookmarks.push({
      id: cleanText(entry.id, 100) || `bookmark-${createdAt}-${bookmarks.length}`,
      detailUrl,
      episodeNumber,
      episodeTitle: cleanText(entry.episodeTitle, 120) || `第 ${episodeNumber} 集`,
      seconds,
      mood,
      createdAt,
    });
    if (bookmarks.length >= MAX_BOOKMARKS) {
      break;
    }
  }
  return bookmarks.sort((left, right) => right.createdAt - left.createdAt);
}

function normalizeBadges(raw: unknown): Record<string, number> {
  const badges: Record<string, number> = {};
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry === "string" && BADGE_IDS.has(entry)) {
        badges[entry] = 1;
      }
    }
    return badges;
  }
  if (!isRecord(raw)) {
    return badges;
  }
  for (const [id, value] of Object.entries(raw)) {
    if (!BADGE_IDS.has(id)) {
      continue;
    }
    const count = integerInRange(value, 1, 999999, 0);
    if (count > 0) {
      badges[id] = count;
    }
  }
  return badges;
}

function normalizeTreatCounts(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) {
    return {};
  }
  const counts: Record<string, number> = {};
  let seen = 0;
  for (const [key, value] of Object.entries(raw)) {
    const cleanKey = String(key).toLowerCase();
    if (!/^(?:wrong:)?[a-z][a-z0-9_-]{0,39}$/.test(cleanKey)) {
      continue;
    }
    const count = integerInRange(value, 0, 999999, 0);
    if (count > 0) {
      counts[cleanKey] = count;
      seen += 1;
    }
    if (seen >= 100) {
      break;
    }
  }
  return counts;
}

function normalizeStringList(raw: unknown, pattern: RegExp, max: number): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const list: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      continue;
    }
    const value = entry.trim();
    if (!value || seen.has(value) || !pattern.test(value)) {
      continue;
    }
    seen.add(value);
    list.push(value);
    if (list.length >= max) {
      break;
    }
  }
  return list;
}

function normalizeSavedFeedPosts(raw: unknown, now = Date.now()): SavedFeedPost[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const posts: SavedFeedPost[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    const id = cleanText(entry.id, 120);
    const idolId = cleanText(entry.idolId, 80);
    const platform = PLATFORMS.includes(entry.platform as FeedPlatform)
      ? (entry.platform as FeedPlatform)
      : null;
    if (!id || !idolId || !platform) {
      continue;
    }
    const media: FeedMedia[] = Array.isArray(entry.media)
      ? entry.media
        .filter(isRecord)
        .map((item) => {
          const type = item.type === "video"
            ? "video" as const
            : item.type === "video_cover"
              ? "video_cover" as const
              : "image" as const;
          const provider = item.provider === "youtube" || item.provider === "bilibili" || item.provider === "direct"
            ? item.provider
            : undefined;
          const normalized: FeedMedia = {
            type,
            url: safeUrl(item.url),
            thumbUrl: safeUrl(item.thumbUrl) || undefined,
            width: integerInRange(item.width, 0, 20000, 0) || undefined,
            height: integerInRange(item.height, 0, 20000, 0) || undefined,
            alt: cleanText(item.alt, 160) || undefined,
          };
          if (provider) {
            normalized.provider = provider;
          }
          const videoId = cleanText(item.videoId, 64);
          if (videoId) {
            normalized.videoId = videoId;
          }
          const embedUrl = safeUrl(item.embedUrl);
          if (embedUrl) {
            normalized.embedUrl = embedUrl;
          }
          return normalized;
        })
        .filter((item) => Boolean(item.url))
        .slice(0, 4)
      : [];
    const hashtags = Array.isArray(entry.hashtags)
      ? entry.hashtags
        .map((tag) => cleanText(tag, 40))
        .filter(Boolean)
        .slice(0, 12)
      : [];
    const publishedAt = timestamp(entry.publishedAt, now);
    const fetchedAt = timestamp(entry.fetchedAt, publishedAt);
    const sourceId = cleanText(entry.sourceId, 64);
    const sourceName = cleanText(entry.sourceName, 120);
    const post: SavedFeedPost = {
      id,
      idolId,
      platform,
      sourceId: sourceId || null,
      sourceName: sourceName || undefined,
      externalPostId: cleanText(entry.externalPostId, 160) || id,
      authorHandle: cleanText(entry.authorHandle, 80),
      authorName: cleanText(entry.authorName, 80),
      authorAvatarUrl: safeUrl(entry.authorAvatarUrl),
      textContent: cleanText(entry.textContent, 4000),
      media,
      hashtags,
      originalUrl: safeUrl(entry.originalUrl, { relative: false }),
      locationLabel: cleanText(entry.locationLabel, 80),
      likeCount: nullableCount(entry.likeCount),
      commentCount: nullableCount(entry.commentCount),
      repostCount: nullableCount(entry.repostCount),
      isPinned: Boolean(entry.isPinned),
      sourceKind: entry.sourceKind === "webhook" || entry.sourceKind === "rss"
        ? entry.sourceKind
        : "manual",
      publishedAt,
      fetchedAt,
      savedAt: timestamp(entry.savedAt, now),
    };
    const createdAt = Number(entry.createdAt);
    if (Number.isFinite(createdAt) && createdAt > 0) {
      post.createdAt = createdAt;
    }
    const updatedAt = Number(entry.updatedAt);
    if (Number.isFinite(updatedAt) && updatedAt > 0) {
      post.updatedAt = updatedAt;
    }
    posts.push(post);
    if (posts.length >= MAX_SAVED_FEED_POSTS) {
      break;
    }
  }
  return posts.sort((left, right) => right.savedAt - left.savedAt);
}

function formatCustomMilestoneDate(targetAt: number): string {
  const date = new Date(targetAt);
  const pad = (value: number) => String(value).padStart(2, "0");
  const base = `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
  const hours = date.getHours();
  const minutes = date.getMinutes();
  return hours !== 0 || minutes !== 0 ? `${base} ${pad(hours)}:${pad(minutes)}` : base;
}

function normalizeCustomMilestones(raw: unknown): CustomMilestone[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const milestones: CustomMilestone[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    const title = cleanText(entry.title, 60);
    const targetAt = timestamp(entry.targetAt, 0);
    if (!title || !targetAt) {
      continue;
    }
    const dateText = cleanText(entry.dateText, 40) || formatCustomMilestoneDate(targetAt);
    milestones.push({
      id: cleanText(entry.id, 100) || `milestone-${targetAt}-${milestones.length}`,
      title,
      dateText,
      targetAt,
      color: safeColor(entry.color),
    });
    if (milestones.length >= 50) {
      break;
    }
  }
  return milestones;
}

function normalizeDanmaku(raw: unknown): DanmakuItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const items: DanmakuItem[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    const text = cleanText(entry.text, 80);
    const color = String(entry.color || "pink");
    if (!text || !DANMAKU_COLORS.has(color)) {
      continue;
    }
    const createdAt = timestamp(entry.createdAt, Date.now());
    items.push({
      id: cleanText(entry.id, 100) || `danmaku-${createdAt}-${items.length}`,
      text,
      color: color as DanmakuItem["color"],
      createdAt,
      mine: Boolean(entry.mine),
    });
    if (items.length >= 500) {
      break;
    }
  }
  return items.sort((left, right) => right.createdAt - left.createdAt);
}

function normalizeGachaCardCounts(
  rawCounts: unknown,
  legacyCards: string[],
): { cards: string[]; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  const cards: string[] = [];
  const seen = new Set<string>();

  const register = (id: string, count: number) => {
    if (!seen.has(id)) {
      if (cards.length >= 128) {
        return;
      }
      seen.add(id);
      cards.push(id);
    }
    counts[id] = Math.max(counts[id] || 0, count);
  };

  for (const id of legacyCards) {
    register(id, 1);
  }

  if (isRecord(rawCounts)) {
    for (const [rawId, rawCount] of Object.entries(rawCounts)) {
      const id = cleanText(rawId, 40);
      if (!/^[a-z0-9_-]{1,40}$/i.test(id)) {
        continue;
      }
      const count = integerInRange(rawCount, 1, 9999, 0);
      if (count > 0) {
        register(id, count);
      }
    }
  }

  return { cards, counts };
}

export function normalizeJournalState(raw: unknown): JournalState {
  const source = isRecord(raw) && isRecord(raw.state) ? raw.state : isRecord(raw) ? raw : {};
  const legacyGachaCards = normalizeStringList(source.gachaCards, /^[a-z0-9_-]{1,40}$/i, 128);
  const gacha = normalizeGachaCardCounts(source.gachaCardCounts, legacyGachaCards);
  return {
    version: 1,
    tickets: normalizeTickets(source.tickets),
    bookmarks: normalizeBookmarks(source.bookmarks),
    badges: normalizeBadges(source.badges),
    treatCounts: normalizeTreatCounts(source.treatCounts),
    theaterLines: integerInRange(source.theaterLines, 0, 999999, 0),
    heat: integerInRange(source.heat, 0, 999999, 0),
    lyricBestStreak: integerInRange(source.lyricBestStreak, 0, 999999, 0),
    gachaCards: gacha.cards,
    gachaCardCounts: gacha.counts,
    savedFeedPosts: normalizeSavedFeedPosts(source.savedFeedPosts),
    customMilestones: normalizeCustomMilestones(source.customMilestones),
    hiddenMilestoneIds: normalizeStringList(
      source.hiddenMilestoneIds,
      /^(?:birthday|event)-[a-z0-9_-]{1,64}$/i,
      64,
    ),
    danmaku: normalizeDanmaku(source.danmaku),
  };
}

const EMPTY_JOURNAL: JournalState = normalizeJournalState({});

export const journalState = signal<JournalState>(
  normalizeJournalState(readJson<unknown>(STORAGE_KEYS.journal, null)),
);
export const tickets = computed(() => journalState.value.tickets);
export const bookmarks = computed(() => journalState.value.bookmarks);
export const savedFeedPosts = computed(() => journalState.value.savedFeedPosts);
export const unlockedBadgeIds = computed<BadgeId[]>(() => (
  BADGE_DEFINITIONS
    .filter((badge) => (journalState.value.badges[badge.id] || 0) > 0)
    .map((badge) => badge.id)
));
export const unlockedBadgeCount = computed(() => unlockedBadgeIds.value.length);
export const ticketCount = computed(() => journalState.value.tickets.length);
export const bookmarkCount = computed(() => journalState.value.bookmarks.length);
export const savedFeedCount = computed(() => journalState.value.savedFeedPosts.length);
export const customMilestones = computed(() => journalState.value.customMilestones);
export const gachaCardIds = computed(() => journalState.value.gachaCards);
export const gachaCardCounts = computed(() => journalState.value.gachaCardCounts);
export const gachaOwnedTotal = computed(() => (
  Object.values(journalState.value.gachaCardCounts).reduce((sum, count) => sum + count, 0)
));
export const fanStats = computed(() => {
  const counts = journalState.value.treatCounts;
  return {
    feedSulong: counts.sulong || 0,
    feedPangbao: counts.pangbao || 0,
    wrongFeedSulong: counts["wrong:sulong"] || 0,
    wrongFeedPangbao: counts["wrong:pangbao"] || 0,
  };
});

export interface TicketPreviewState {
  dataUrl: string;
  fileName: string;
}

export const ticketPreview = signal<TicketPreviewState | null>(null);

function persistJournal(state: JournalState): void {
  journalState.value = state;
  writeJson(STORAGE_KEYS.journal, state);
}

function grantBadges(ids: BadgeId[], silent = false): BadgeId[] {
  const current = journalState.value;
  const fresh = [...new Set(ids)].filter((id) => (
    BADGE_IDS.has(id) && (current.badges[id] || 0) === 0
  ));
  if (fresh.length === 0) {
    return [];
  }
  const badges = { ...current.badges };
  for (const id of fresh) {
    badges[id] = 1;
  }
  persistJournal({ ...current, badges });
  if (!silent) {
    const names = fresh
      .map((id) => BADGE_DEFINITIONS.find((badge) => badge.id === id)?.name || "")
      .filter(Boolean);
    if (names.length > 0) {
      showToast(`解锁「${names[0]}」星章${names.length > 1 ? ` 等 ${names.length} 枚` : ""}`, "ok", {
        durationMs: 3000,
      });
    }
  }
  return fresh;
}

export function unlockBadge(id: BadgeId, { silent = false } = {}): boolean {
  return grantBadges([id], silent).length > 0;
}

function collectEarnedBadges(state: JournalState, now: Date): BadgeId[] {
  const ids: BadgeId[] = [];
  if (state.tickets.length >= 1) {
    ids.push("sanctuary-first");
  }

  const episodesByDate = new Map<string, Set<string>>();
  for (const ticket of state.tickets) {
    const date = new Date(ticket.issuedAt);
    const key = localDateKey(date);
    const set = episodesByDate.get(key) || new Set<string>();
    set.add(`${ticket.detailUrl}::${ticket.episodeNumber}`);
    episodesByDate.set(key, set);
    const hour = date.getHours();
    if (hour >= 0 && hour < 4) {
      ids.push("dawn-watch");
    }
  }
  if ([...episodesByDate.values()].some((set) => set.size >= 3)) {
    ids.push("volt-triple");
  }

  if (state.theaterLines >= 10) {
    ids.push("theater-expert");
  }
  if (state.tickets.length >= 5) {
    ids.push("ticket-crafter");
  }
  if (state.bookmarks.length >= 3) {
    ids.push("high-energy-note");
  }
  if (state.heat >= 30) {
    ids.push("lightstick-wave");
  }
  if (state.lyricBestStreak >= 5) {
    ids.push("lyric-master");
  }
  if (state.savedFeedPosts.length >= 3) {
    ids.push("feed-collector");
  }
  if (now && (now.getMonth() === 8 && now.getDate() === 17 || now.getMonth() === 2 && now.getDate() === 27)
    && state.tickets.length > 0) {
    ids.push("star-code");
  }
  return ids;
}

export function checkJournalBadges({ silent = false } = {}): BadgeId[] {
  return grantBadges(collectEarnedBadges(journalState.value, new Date()), silent);
}

export interface IssueTicketInput {
  detailUrl: string;
  dramaName: string;
  episodeNumber: number;
  episodeTitle: string;
  progressSeconds?: number;
  durationSeconds?: number;
  mood?: FanMood;
  moodCount?: number;
  bumpMood?: boolean;
  note?: string;
  style?: TicketStyle;
  issuedAt?: number;
  silent?: boolean;
}

function sanitizePositive(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

export function issueTicket(input: IssueTicketInput): FanTicket | null {
  const detailUrl = cleanText(input.detailUrl, 1000);
  const dramaName = cleanText(input.dramaName, 80);
  const episodeNumber = integerInRange(input.episodeNumber, 0, 100000, 0);
  const episodeTitle = cleanText(input.episodeTitle, 120) || `第 ${episodeNumber} 集`;
  if (!detailUrl || !dramaName) {
    return null;
  }
  const now = timestamp(input.issuedAt, Date.now());
  const dayKey = localDateKey(now);
  const current = journalState.value;
  const existingIndex = current.tickets.findIndex((ticket) => (
    ticket.detailUrl === detailUrl
    && ticket.episodeNumber === episodeNumber
    && localDateKey(ticket.issuedAt) === dayKey
  ));
  const requestedMood = normalizeMood(input.mood);
  const requestedCount = input.moodCount !== undefined
    ? integerInRange(input.moodCount, 1, 9999, 1)
    : null;
  let ticket: FanTicket;

  if (existingIndex >= 0) {
    const existing = current.tickets[existingIndex];
    let mood = existing.mood;
    let moodCount = existing.moodCount;
    if (requestedMood) {
      if (requestedCount !== null) {
        mood = requestedMood;
        moodCount = Math.max(1, requestedCount);
      } else if (input.bumpMood) {
        moodCount = existing.mood === requestedMood ? existing.moodCount + 1 : 1;
        mood = requestedMood;
      } else if (existing.mood !== requestedMood) {
        mood = requestedMood;
        moodCount = 1;
      }
    }
    ticket = {
      ...existing,
      episodeTitle,
      progressSeconds: sanitizePositive(input.progressSeconds, existing.progressSeconds),
      durationSeconds: sanitizePositive(input.durationSeconds, existing.durationSeconds),
      mood,
      moodCount,
      note: input.note !== undefined ? cleanText(input.note, TICKET_NOTE_MAX) : existing.note,
      style: input.style && isEraId(input.style) ? input.style : existing.style,
    };
    const next = [...current.tickets];
    next.splice(existingIndex, 1);
    next.unshift(ticket);
    persistJournal({ ...current, tickets: next });
  } else {
    const id = `ticket-${now}-${current.tickets.length + 1}`;
    ticket = {
      id,
      detailUrl,
      dramaName,
      episodeNumber,
      episodeTitle,
      progressSeconds: sanitizePositive(input.progressSeconds, 0),
      durationSeconds: sanitizePositive(input.durationSeconds, 0),
      mood: requestedMood || "volt",
      moodCount: requestedCount !== null ? requestedCount : 1,
      note: cleanText(input.note, TICKET_NOTE_MAX),
      issuedAt: now,
      style: input.style && isEraId(input.style) ? input.style : era.value,
      serial: makeSerial(id),
    };
    persistJournal({
      ...current,
      tickets: [ticket, ...current.tickets].slice(0, MAX_TICKETS),
    });
  }

  checkJournalBadges({ silent: Boolean(input.silent) });
  if (!input.silent) {
    const message = requestedMood && input.bumpMood && existingIndex >= 0
      ? "心情已贴进本集票根"
      : existingIndex >= 0
        ? "本集票根已更新"
        : "票根已经打孔收好啦";
    showToast(message, "ok", { durationMs: 2200 });
  }
  return ticket;
}

export function addTicketMood(
  input: Omit<IssueTicketInput, "mood" | "bumpMood" | "silent"> & { mood: FanMood },
): FanTicket | null {
  return issueTicket({ ...input, bumpMood: true, silent: false });
}

export interface EpisodeBookmarkInput {
  detailUrl: string;
  episodeNumber: number;
  episodeTitle: string;
  seconds: number;
  mood: FanMood;
}

/** 打 Call 记录高能时间点；同集同心情 2 秒内重复点击合并为一个书签。 */
export function addEpisodeBookmark(input: EpisodeBookmarkInput): HighEnergyBookmark | null {
  const detailUrl = cleanText(input.detailUrl, 1000);
  const episodeNumber = integerInRange(input.episodeNumber, 0, 100000, 0);
  const seconds = Math.max(0, finiteNumber(input.seconds, 0));
  const mood = normalizeMood(input.mood);
  if (!detailUrl || !mood) {
    return null;
  }
  const current = journalState.value;
  const existing = current.bookmarks.find((bookmark) => (
    bookmark.detailUrl === detailUrl
    && bookmark.episodeNumber === episodeNumber
    && bookmark.mood === mood
    && Math.abs(bookmark.seconds - seconds) <= 2
  ));
  if (existing) {
    return existing;
  }
  const now = Date.now();
  const bookmark: HighEnergyBookmark = {
    id: `bookmark-${now}-${current.bookmarks.length + 1}`,
    detailUrl,
    episodeNumber,
    episodeTitle: cleanText(input.episodeTitle, 120) || `第 ${episodeNumber} 集`,
    seconds,
    mood,
    createdAt: now,
  };
  persistJournal({
    ...current,
    bookmarks: [bookmark, ...current.bookmarks].slice(0, MAX_BOOKMARKS),
  });
  checkJournalBadges();
  return bookmark;
}

export function removeEpisodeBookmark(id: string): boolean {
  const current = journalState.value;
  const next = current.bookmarks.filter((bookmark) => bookmark.id !== id);
  if (next.length === current.bookmarks.length) {
    return false;
  }
  persistJournal({ ...current, bookmarks: next });
  return true;
}

export function episodeBookmarks(detailUrl: string, episodeNumber: number): HighEnergyBookmark[] {
  return journalState.value.bookmarks
    .filter((bookmark) => (
      bookmark.detailUrl === detailUrl && bookmark.episodeNumber === episodeNumber
    ))
    .slice()
    .sort((left, right) => left.seconds - right.seconds || left.createdAt - right.createdAt);
}

export function episodeMoodCounts(
  detailUrl: string,
  episodeNumber: number,
): Record<FanMood, number> {
  const counts: Record<FanMood, number> = { volt: 0, coffee: 0, leaf: 0, tissue: 0 };
  for (const bookmark of journalState.value.bookmarks) {
    if (bookmark.detailUrl === detailUrl && bookmark.episodeNumber === episodeNumber) {
      counts[bookmark.mood] += 1;
    }
  }
  return counts;
}

export function updateTicketNote(id: string, note: unknown): void {
  const value = cleanText(note, TICKET_NOTE_MAX);
  const current = journalState.value;
  let changed = false;
  const next = current.tickets.map((ticket) => {
    if (ticket.id !== id || ticket.note === value) {
      return ticket;
    }
    changed = true;
    return { ...ticket, note: value };
  });
  if (changed) {
    persistJournal({ ...current, tickets: next });
  }
}

const SEARCH_EGG_CODES = [
  "0917",
  "0327",
  "09170327",
  "汪苏泷",
  "林俊杰",
  "十万伏特",
  "圣所",
  "罗曼城",
  "jj20",
  "miracle",
  "双担",
];

export function noteSearchEasterEgg(keyword: string): boolean {
  const normalized = String(keyword || "").toLowerCase().replace(/\s+/g, "");
  const matched = SEARCH_EGG_CODES.some((code) => normalized.includes(code));
  if (matched) {
    unlockBadge("star-code");
  }
  return matched;
}

export function isFeedPostSaved(id: string): boolean {
  return journalState.value.savedFeedPosts.some((post) => post.id === id);
}

export function toggleSavedFeedPost(post: IdolFeedPost): boolean {
  const current = journalState.value;
  const existing = current.savedFeedPosts.some((item) => item.id === post.id);
  if (existing) {
    persistJournal({
      ...current,
      savedFeedPosts: current.savedFeedPosts.filter((item) => item.id !== post.id),
    });
    showToast("已取消收藏这条动态", "ok", { durationMs: 1800 });
    return false;
  }
  const normalized = normalizeSavedFeedPosts([{ ...post, savedAt: Date.now() }])[0];
  if (!normalized) {
    showToast("这条动态暂时无法收藏", "warn");
    return false;
  }
  persistJournal({
    ...current,
    savedFeedPosts: [normalized, ...current.savedFeedPosts].slice(0, MAX_SAVED_FEED_POSTS),
  });
  checkJournalBadges();
  showToast("已收藏进追星手账", "ok", { durationMs: 1800 });
  return true;
}

export function removeSavedFeedPost(id: string): void {
  const current = journalState.value;
  const next = current.savedFeedPosts.filter((post) => post.id !== id);
  if (next.length === current.savedFeedPosts.length) {
    return;
  }
  persistJournal({ ...current, savedFeedPosts: next });
  showToast("已从手账移出这条动态", "ok", { durationMs: 1800 });
}

export function recordTreat(idolId: string, wrong = false): void {
  const key = cleanText(idolId, 40).toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (!key) {
    return;
  }
  const current = journalState.value;
  const counts = { ...current.treatCounts };
  const countKey = wrong ? `wrong:${key}` : key;
  counts[countKey] = Math.min(999999, (counts[countKey] || 0) + 1);
  persistJournal({ ...current, treatCounts: counts });
  checkJournalBadges();
}

export function recordTheaterLine(count = 1): void {
  const current = journalState.value;
  const addition = Math.max(1, Math.floor(Number(count) || 1));
  persistJournal({ ...current, theaterLines: current.theaterLines + addition });
  checkJournalBadges();
}

export function recordHeat(count = 1): void {
  const current = journalState.value;
  const addition = Math.max(1, Math.floor(Number(count) || 1));
  persistJournal({ ...current, heat: current.heat + addition });
  checkJournalBadges();
}

export function recordLyricBestStreak(streak: number): void {
  const current = journalState.value;
  const best = Math.max(current.lyricBestStreak, Math.floor(Number(streak) || 0));
  if (best === current.lyricBestStreak) {
    return;
  }
  persistJournal({ ...current, lyricBestStreak: best });
  checkJournalBadges();
}

export function appendDanmaku(item: DanmakuItem): void {
  const normalized = normalizeDanmaku([item])[0];
  if (!normalized) {
    return;
  }
  const current = journalState.value;
  persistJournal({
    ...current,
    danmaku: [normalized, ...current.danmaku].slice(0, 500),
  });
  checkJournalBadges();
}

export function clearMyDanmaku(): number {
  const current = journalState.value;
  const next = current.danmaku.filter((item) => !item.mine);
  const removed = current.danmaku.length - next.length;
  if (removed > 0) {
    persistJournal({ ...current, danmaku: next });
  }
  return removed;
}

export function addCustomMilestone(input: {
  title: string;
  targetAt: number;
  dateText?: string;
  color?: string;
}): CustomMilestone | null {
  const current = journalState.value;
  if (current.customMilestones.length >= 6) {
    showToast("最多同时保存 6 个自定义站次", "warn");
    return null;
  }
  const title = cleanText(input.title, 40);
  const targetAt = timestamp(input.targetAt, 0);
  if (!title || !targetAt) {
    showToast("请填写站次名称和时间", "warn");
    return null;
  }
  const milestone: CustomMilestone = {
    id: `milestone-${Date.now()}-${current.customMilestones.length}`,
    title,
    dateText: cleanText(input.dateText, 40) || formatCustomMilestoneDate(targetAt),
    targetAt,
    color: safeColor(input.color),
  };
  persistJournal({
    ...current,
    customMilestones: [...current.customMilestones, milestone].slice(0, 6),
  });
  showToast("已加入本机星光倒计时", "ok", { durationMs: 1800 });
  return milestone;
}

export function removeCustomMilestone(id: string): void {
  const current = journalState.value;
  const next = current.customMilestones.filter((item) => item.id !== id);
  if (next.length === current.customMilestones.length) {
    return;
  }
  persistJournal({ ...current, customMilestones: next });
}

export function gachaCardCount(cardId: string): number {
  const id = cleanText(cardId, 40);
  if (!id) {
    return 0;
  }
  return journalState.value.gachaCardCounts[id] || 0;
}

export function recordGachaCard(cardId: string): boolean {
  const id = cleanText(cardId, 40);
  if (!/^[a-z0-9_-]{1,40}$/i.test(id)) {
    return false;
  }
  const current = journalState.value;
  const isNew = !current.gachaCards.includes(id);
  const nextCards = isNew
    ? [...current.gachaCards, id].slice(0, 128)
    : current.gachaCards;
  const nextCounts = {
    ...current.gachaCardCounts,
    [id]: Math.min(9999, (current.gachaCardCounts[id] || 0) + 1),
  };
  persistJournal({
    ...current,
    gachaCards: nextCards,
    gachaCardCounts: nextCounts,
  });
  return isNew;
}

export function buildJournalExport(now = new Date()): string {
  return JSON.stringify({
    ...journalState.value,
    version: 1,
    exportedAt: now.toISOString(),
  }, null, 2);
}

export interface ImportJournalResult {
  ok: boolean;
  message: string;
  tickets: number;
  bookmarks: number;
}

export function importJournalJson(raw: string): ImportJournalResult {
  const text = String(raw || "");
  if (!text) {
    return { ok: false, message: "没有读到文件内容", tickets: 0, bookmarks: 0 };
  }
  if (text.length > MAX_IMPORT_CHARS) {
    return { ok: false, message: "手账备份超过 2MB，无法导入", tickets: 0, bookmarks: 0 };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, message: "这个文件读不出来，换一份手账备份试试", tickets: 0, bookmarks: 0 };
  }
  if (!isRecord(parsed)) {
    return { ok: false, message: "手账备份格式不对", tickets: 0, bookmarks: 0 };
  }
  const source = isRecord(parsed.state) ? parsed.state : parsed;
  const knownKeys = [
    "tickets", "bookmarks", "badges", "treatCounts", "theaterLines", "heat",
    "lyricBestStreak", "gachaCards", "gachaCardCounts", "savedFeedPosts", "customMilestones",
    "hiddenMilestoneIds", "danmaku",
  ];
  if (!knownKeys.some((key) => key in source)) {
    return { ok: false, message: "手账备份里没有可恢复的内容", tickets: 0, bookmarks: 0 };
  }
  const next = normalizeJournalState(source);
  persistJournal(next);
  checkJournalBadges({ silent: true });
  return {
    ok: true,
    message: `手账恢复好了：${next.tickets.length} 张票根、${next.bookmarks.length} 条高能书签、${next.savedFeedPosts.length} 条收藏动态`,
    tickets: next.tickets.length,
    bookmarks: next.bookmarks.length,
  };
}

export async function clearJournal(): Promise<boolean> {
  const confirmed = await confirmAction({
    title: "清空本机手账",
    message: "会清空这台设备上的票根、高能书签、收藏动态与星章记录。退出登录不会清空，请确认已导出备份。",
    confirmLabel: "确定清空",
    danger: true,
  });
  if (!confirmed) {
    return false;
  }
  persistJournal({ ...EMPTY_JOURNAL });
  showToast("本机手账已清空", "ok");
  return true;
}

export function openTicketPreview(dataUrl: string, fileName: string): void {
  ticketPreview.value = { dataUrl, fileName };
}

export function closeTicketPreview(): void {
  ticketPreview.value = null;
}

export function moodMeta(mood: FanMood) {
  return FAN_MOOD_META[mood];
}

export function isSavedFeedPlatform(value: string): value is SocialPlatform {
  return PLATFORMS.includes(value as FeedPlatform);
}
