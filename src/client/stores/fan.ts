import { computed, effect, signal } from "@preact/signals";
import type { MascotId } from "../types";
import { showToast } from "./toast";

export type FanTheme = "dual" | "sulong" | "pangbao" | "midnight";
export type FanMoodId = "sweet" | "brain" | "laugh" | "cry" | "night";

export interface FanPrefs {
  theme: FanTheme;
  quietMode: boolean;
  lightStrip: boolean;
  soundEnabled: boolean;
  nickname: string;
}

export interface FanDailyFortuneState {
  date: string;
  id: string;
}

export interface FanStats {
  feedSulong: number;
  feedPangbao: number;
  wrongFeedSulong: boolean;
  wrongFeedPangbao: boolean;
  theaterSeenIds: string[];
  dailyFortune?: FanDailyFortuneState;
  midnightTipDate?: string;
  eggsFound: string[];
}

export interface FanFortune {
  id: string;
  name: string;
  grade: "上上签" | "特调签";
  luckyColor: string;
  luckyColorName: string;
  sulong: string;
  pangbao: string;
  genre: string;
  keyword: string;
}

export interface FanMoodBox {
  id: FanMoodId;
  label: string;
  keywords: readonly string[];
}

export interface FanTicketPunch {
  date: string;
  nickname: string;
  seat: string;
}

export const FAN_PREFS_KEY = "etp:fan-prefs:v1";
export const FAN_STATS_KEY = "etp:fan-stats:v1";
export const FAN_NICKNAME_MAX = 16;

export const FAN_THEME_ORDER: readonly FanTheme[] = Object.freeze([
  "dual",
  "sulong",
  "pangbao",
  "midnight",
]);

export const FAN_THEME_META: Record<
  FanTheme,
  { label: string; hint: string; themeColor: string; accent: string }
> = Object.freeze({
  dual: {
    label: "粉紫双担",
    hint: "暖纸手账 · 0917×0327",
    themeColor: "#fff7f9",
    accent: "粉紫",
  },
  sulong: {
    label: "十万伏特·粉金",
    hint: "粉金应援 · 素龙值班",
    themeColor: "#fff5f9",
    accent: "粉金",
  },
  pangbao: {
    label: "圣所·星海紫",
    hint: "薰衣草紫金 · 胖宝值班",
    themeColor: "#faf6ff",
    accent: "星海紫",
  },
  midnight: {
    label: "深夜放映室",
    hint: "深梅紫护眼夜色",
    themeColor: "#150f1d",
    accent: "深夜紫",
  },
});

export const DEFAULT_FAN_PREFS: FanPrefs = Object.freeze({
  theme: "dual",
  quietMode: false,
  lightStrip: false,
  soundEnabled: false,
  nickname: "",
});

export const DEFAULT_FAN_STATS: FanStats = Object.freeze({
  feedSulong: 0,
  feedPangbao: 0,
  wrongFeedSulong: false,
  wrongFeedPangbao: false,
  theaterSeenIds: Object.freeze([]) as unknown as string[],
  eggsFound: Object.freeze([]) as unknown as string[],
});

const THEME_SET = new Set<string>(FAN_THEME_ORDER);

function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const list: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry && !seen.has(entry)) {
      seen.add(entry);
      list.push(entry);
    }
  }
  return list;
}

function normalizePrefs(raw: unknown): FanPrefs {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_FAN_PREFS };
  }
  const source = raw as Record<string, unknown>;
  const theme = typeof source.theme === "string" && THEME_SET.has(source.theme)
    ? (source.theme as FanTheme)
    : DEFAULT_FAN_PREFS.theme;
  const nickname = typeof source.nickname === "string"
    ? source.nickname.slice(0, FAN_NICKNAME_MAX)
    : "";
  return {
    theme,
    quietMode: asBoolean(source.quietMode, false),
    lightStrip: asBoolean(source.lightStrip, false),
    soundEnabled: asBoolean(source.soundEnabled, false),
    nickname,
  };
}

function normalizeDailyFortune(raw: unknown): FanDailyFortuneState | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const source = raw as Record<string, unknown>;
  if (typeof source.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(source.date)) {
    return undefined;
  }
  if (typeof source.id !== "string" || !source.id) {
    return undefined;
  }
  return { date: source.date, id: source.id };
}

function normalizeStats(raw: unknown): FanStats {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_FAN_STATS, theaterSeenIds: [], eggsFound: [] };
  }
  const source = raw as Record<string, unknown>;
  return {
    feedSulong: asCount(source.feedSulong),
    feedPangbao: asCount(source.feedPangbao),
    wrongFeedSulong: asBoolean(source.wrongFeedSulong, false),
    wrongFeedPangbao: asBoolean(source.wrongFeedPangbao, false),
    theaterSeenIds: asStringList(source.theaterSeenIds),
    dailyFortune: normalizeDailyFortune(source.dailyFortune),
    midnightTipDate: typeof source.midnightTipDate === "string" ? source.midnightTipDate : undefined,
    eggsFound: asStringList(source.eggsFound),
  };
}

function readPrefs(): FanPrefs {
  try {
    const storage = safeStorage();
    const raw = storage?.getItem(FAN_PREFS_KEY);
    return raw ? normalizePrefs(JSON.parse(raw)) : { ...DEFAULT_FAN_PREFS };
  } catch {
    return { ...DEFAULT_FAN_PREFS };
  }
}

function readStats(): FanStats {
  try {
    const storage = safeStorage();
    const raw = storage?.getItem(FAN_STATS_KEY);
    return raw ? normalizeStats(JSON.parse(raw)) : normalizeStats(null);
  } catch {
    return normalizeStats(null);
  }
}

function persist(key: string, value: unknown): void {
  try {
    safeStorage()?.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式或配额受限时保持内存态，刷新后自然回到默认值。
  }
}

export const fanPrefs = signal<FanPrefs>(readPrefs());
export const fanStats = signal<FanStats>(readStats());
export const fanTheme = computed<FanTheme>(() => fanPrefs.value.theme);
export const quietMode = computed<boolean>(() => fanPrefs.value.quietMode);
export const lightStrip = computed<boolean>(() => fanPrefs.value.lightStrip);
export const soundEnabled = computed<boolean>(() => fanPrefs.value.soundEnabled);
export const fanNickname = computed<string>(() => fanPrefs.value.nickname || "發發");
export const dutyMascot = computed<MascotId>(() => {
  const theme = fanPrefs.value.theme;
  if (theme === "sulong") {
    return "sulong";
  }
  if (theme === "pangbao") {
    return "pangbao";
  }
  return new Date().getDate() % 2 === 0 ? "sulong" : "pangbao";
});

export const fanPanelOpen = signal<boolean>(false);
export const activeChatCue = signal<{ mascot: MascotId; at: number } | null>(null);
export const ticketPunch = signal<FanTicketPunch | null>(null);

function commitPrefs(patch: Partial<FanPrefs>): FanPrefs {
  const next = normalizePrefs({ ...fanPrefs.value, ...patch });
  fanPrefs.value = next;
  persist(FAN_PREFS_KEY, next);
  return next;
}

function commitStats(patch: Partial<FanStats>): FanStats {
  const next = normalizeStats({ ...fanStats.value, ...patch });
  fanStats.value = next;
  persist(FAN_STATS_KEY, next);
  return next;
}

export function setFanTheme(theme: FanTheme): void {
  if (!THEME_SET.has(theme)) {
    return;
  }
  commitPrefs({ theme });
}

export function setQuietMode(value: boolean): void {
  commitPrefs({ quietMode: Boolean(value) });
}

export function setLightStrip(value: boolean): void {
  commitPrefs({ lightStrip: Boolean(value) });
}

export function setSoundEnabled(value: boolean): void {
  commitPrefs({ soundEnabled: Boolean(value) });
}

export function setFanNickname(value: unknown): void {
  const nickname = String(value ?? "").slice(0, FAN_NICKNAME_MAX);
  commitPrefs({ nickname });
}

export interface FanBurstDetail {
  x?: number;
  y?: number;
  palette?: readonly string[];
  shape?: "star" | "leaf" | "spark" | "confetti";
  count?: number;
}

export function emitFanBurst(detail: FanBurstDetail): boolean {
  if (typeof document === "undefined" || typeof document.dispatchEvent !== "function") {
    return false;
  }
  if (typeof CustomEvent !== "function") {
    return false;
  }
  document.dispatchEvent(new CustomEvent("fan:burst", { bubbles: true, detail }));
  return true;
}

export function markEggFound(id: string): void {
  if (!id) {
    return;
  }
  const current = fanStats.value.eggsFound;
  if (current.includes(id)) {
    return;
  }
  commitStats({ eggsFound: [...current, id] });
}

export function hasEgg(id: string): boolean {
  return fanStats.value.eggsFound.includes(id);
}

interface SearchEggGroup {
  id: string;
  matches: (keyword: string) => boolean;
  palette: readonly string[];
  message: string;
}

const SEARCH_EGG_GROUPS: readonly SearchEggGroup[] = Object.freeze([
  {
    id: "search-dual",
    matches: (keyword) => keyword.includes("09170327") || keyword.includes("双担"),
    palette: ["#ff4f9a", "#9567c7", "#ffd166"],
    message: "0917 × 0327 双担暗号收到，粉紫灯牌亮起来啦",
  },
  {
    id: "search-sulong",
    matches: (keyword) => ["0917", "汪苏泷", "十万伏特", "罗曼城"].some((token) => keyword.includes(token)),
    palette: ["#ff4f9a", "#ffd166", "#ffb703"],
    message: "十万伏特暗号收到，素龙给你留了前排",
  },
  {
    id: "search-pangbao",
    matches: (keyword) => ["0327", "林俊杰", "圣所", "jj20", "miracle"].some((token) => keyword.includes(token)),
    palette: ["#9567c7", "#c4a7ff", "#ffd166"],
    message: "圣所暗号收到，胖宝把星海灯打开啦",
  },
]);

export function triggerSearchEasterEgg(rawKeyword: string): string | null {
  if (fanPrefs.value.quietMode) {
    return null;
  }
  const keyword = String(rawKeyword ?? "").trim().toLowerCase();
  if (!keyword) {
    return null;
  }
  const group = SEARCH_EGG_GROUPS.find((entry) => entry.matches(keyword));
  if (!group) {
    return null;
  }
  markEggFound(group.id);
  emitFanBurst({
    palette: group.palette,
    shape: group.id === "search-dual" ? "confetti" : "star",
    count: group.id === "search-dual" ? 28 : 22,
  });
  showToast(group.message, "ok");
  return group.id;
}

export function markTheaterSeen(id: string): void {
  if (!id) {
    return;
  }
  const current = fanStats.value.theaterSeenIds;
  if (current.includes(id)) {
    return;
  }
  commitStats({ theaterSeenIds: [...current, id].slice(-48) });
}

export function recordFeed(mascot: MascotId, item: "leaf" | "coffee"): boolean {
  const correct = (mascot === "sulong" && item === "leaf")
    || (mascot === "pangbao" && item === "coffee");
  const patch: Partial<FanStats> = {
    feedSulong: fanStats.value.feedSulong + (mascot === "sulong" ? 1 : 0),
    feedPangbao: fanStats.value.feedPangbao + (mascot === "pangbao" ? 1 : 0),
  };
  if (!correct) {
    if (mascot === "sulong") {
      patch.wrongFeedSulong = true;
      markEggFound("wrong-feed-sulong");
    } else {
      patch.wrongFeedPangbao = true;
      markEggFound("wrong-feed-pangbao");
    }
  }
  commitStats(patch);
  return correct;
}

export function localDateKey(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isMascotAnniversary(mascot: MascotId, date = new Date()): boolean {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return mascot === "sulong" ? month === 9 && day === 17 : month === 3 && day === 27;
}

export function anniversaryLine(mascot: MascotId): string {
  return mascot === "sulong" ? "0917 生日快乐呀" : "0327 生日快乐呀";
}

export const FAN_FORTUNES: readonly FanFortune[] = Object.freeze([
  { id: "volt-heart", name: "十万伏特心动", grade: "上上签", luckyColor: "#ff9ec7", luckyColorName: "应援粉", sulong: "今天电量满格", pangbao: "咖啡正好温", genre: "高甜下饭", keyword: "高甜" },
  { id: "sanctuary-breeze", name: "圣所晚风", grade: "特调签", luckyColor: "#b794f4", luckyColorName: "星海紫", sulong: "适合慢慢看", pangbao: "晚风替我抱你", genre: "治愈温情", keyword: "治愈" },
  { id: "leaf-luck", name: "嫩叶好运", grade: "上上签", luckyColor: "#52b788", luckyColorName: "嫩叶绿", sulong: "叶子分你一半", pangbao: "今天也会顺利", genre: "轻松喜剧", keyword: "喜剧" },
  { id: "miracle-foam", name: "Miracle 奶泡", grade: "特调签", luckyColor: "#ffd166", luckyColorName: "奶泡金", sulong: "甜度刚刚好", pangbao: "第一口给你", genre: "甜宠恋爱", keyword: "甜宠" },
  { id: "romanova-lamp", name: "罗曼城路灯", grade: "上上签", luckyColor: "#ff4f9a", luckyColorName: "罗曼粉", sulong: "今晚只管浪漫", pangbao: "我陪你走回去", genre: "都市爱情", keyword: "爱情" },
  { id: "midnight-star", name: "深夜小星星", grade: "特调签", luckyColor: "#9567c7", luckyColorName: "夜航紫", sulong: "困了就靠着我", pangbao: "看完这集就睡", genre: "悬疑烧脑", keyword: "悬疑" },
  { id: "sun-tee", name: "小太阳 T 恤", grade: "上上签", luckyColor: "#ffb703", luckyColorName: "太阳橙", sulong: "今天闪闪发光", pangbao: "笑一个给我看", genre: "青春热血", keyword: "青春" },
  { id: "paper-ticket", name: "手账票根", grade: "特调签", luckyColor: "#f472b6", luckyColorName: "票根粉", sulong: "座位留给你", pangbao: "副券我来收好", genre: "文艺片单", keyword: "文艺" },
  { id: "rainy-day", name: "雨天续命晴空", grade: "上上签", luckyColor: "#8ecae6", luckyColorName: "晴空蓝", sulong: "阴天也会放晴", pangbao: "伞往你那边偏", genre: "暖心家庭", keyword: "暖心" },
  { id: "comedy-night", name: "下饭爆笑夜", grade: "特调签", luckyColor: "#f9c74f", luckyColorName: "爆米花金", sulong: "笑到叶子抖", pangbao: "咖啡差点洒了", genre: "下饭爆笑", keyword: "爆笑" },
  { id: "tear-tissue", name: "痛快哭一场", grade: "上上签", luckyColor: "#90be6d", luckyColorName: "青草绿", sulong: "肩膀借你靠", pangbao: "纸巾我带着", genre: "催泪佳作", keyword: "催泪" },
  { id: "detective-eye", name: "侦探放大镜", grade: "特调签", luckyColor: "#6c63ff", luckyColorName: "推理蓝紫", sulong: "线索藏在细节", pangbao: "反转我来接住", genre: "推理反转", keyword: "反转" },
  { id: "duet-night", name: "双担合唱夜", grade: "上上签", luckyColor: "#c77dff", luckyColorName: "合唱紫", sulong: "我唱上半句", pangbao: "下半句给我", genre: "音乐现场", keyword: "音乐" },
  { id: "coffee-refill", name: "咖啡续杯", grade: "特调签", luckyColor: "#b5651d", luckyColorName: "烘焙棕", sulong: "苦一点更提神", pangbao: "糖包都给你", genre: "职场群像", keyword: "职场" },
  { id: "balcony-wind", name: "阳台晚风", grade: "上上签", luckyColor: "#a8dadc", luckyColorName: "晚风青", sulong: "今晚不赶时间", pangbao: "慢慢看就好", genre: "慢节奏日常", keyword: "日常" },
  { id: "end-credit", name: "片尾彩蛋", grade: "特调签", luckyColor: "#ff85a1", luckyColorName: "彩蛋粉", sulong: "字幕别急着关", pangbao: "后面还有惊喜", genre: "宝藏冷门", keyword: "宝藏" },
]);

export const MOOD_BOXES: readonly FanMoodBox[] = Object.freeze([
  { id: "sweet", label: "🍬 想磕甜糖", keywords: ["高甜", "甜宠", "下饭"] },
  { id: "brain", label: "🧠 烧脑反转", keywords: ["悬疑", "反转", "推理"] },
  { id: "laugh", label: "😂 下饭爆笑", keywords: ["喜剧", "爆笑", "搞笑"] },
  { id: "cry", label: "😭 痛快哭一场", keywords: ["催泪", "虐心", "感人"] },
  { id: "night", label: "🌃 深夜放空", keywords: ["治愈", "文艺", "慢节奏"] },
]);

export const MOOD_FALLBACK_KEYWORDS: Record<FanMoodId, readonly string[]> = Object.freeze({
  sweet: ["高甜", "甜宠", "下饭"],
  brain: ["悬疑", "反转", "推理"],
  laugh: ["喜剧", "爆笑", "搞笑"],
  cry: ["催泪", "虐心", "感人"],
  night: ["治愈", "文艺", "慢节奏"],
});

function dateSeed(date: string): number {
  let seed = 0;
  for (const char of date) {
    seed = (seed * 31 + char.charCodeAt(0)) % 1000003;
  }
  return seed;
}

export function readTodayFortune(date = new Date()): FanFortune | null {
  const today = localDateKey(date);
  const saved = fanStats.value.dailyFortune;
  if (!saved || saved.date !== today) {
    return null;
  }
  return FAN_FORTUNES.find((fortune) => fortune.id === saved.id) || null;
}

export function drawDailyFortune(date = new Date()): FanFortune {
  const today = localDateKey(date);
  const saved = fanStats.value.dailyFortune;
  if (saved && saved.date === today) {
    const existing = FAN_FORTUNES.find((fortune) => fortune.id === saved.id);
    if (existing) {
      return existing;
    }
  }
  const fortune = FAN_FORTUNES[dateSeed(today) % FAN_FORTUNES.length];
  commitStats({ dailyFortune: { date: today, id: fortune.id } });
  return fortune;
}

const TICKET_SEATS = Object.freeze([
  "罗曼城 A区 09排17座",
  "圣所 VIP 03排27座",
  "粉紫内场 1排1座",
  "罗曼城 B区 03排27座",
  "圣所 A区 09排17座",
  "双担应援席 0917号",
]);

export function triggerTicketPunch(date = new Date()): FanTicketPunch | null {
  if (fanPrefs.value.quietMode) {
    return null;
  }
  const punch: FanTicketPunch = {
    date: localDateKey(date),
    nickname: fanPrefs.value.nickname || "發發",
    seat: TICKET_SEATS[Math.floor(Math.random() * TICKET_SEATS.length)],
  };
  ticketPunch.value = punch;
  return punch;
}

export function dismissTicketPunch(): void {
  ticketPunch.value = null;
}

export function setActiveChatCue(mascot: MascotId): void {
  activeChatCue.value = { mascot, at: Date.now() };
}

export function clearActiveChatCue(): void {
  activeChatCue.value = null;
}

export function scheduleMidnightTip(date = new Date()): boolean {
  if (typeof window === "undefined" || typeof window.setTimeout !== "function") {
    return false;
  }
  const hour = date.getHours();
  if (hour >= 4) {
    return false;
  }
  if (fanPrefs.value.quietMode || fanPrefs.value.theme === "midnight") {
    return false;
  }
  const today = localDateKey(date);
  if (fanStats.value.midnightTipDate === today) {
    return false;
  }
  commitStats({ midnightTipDate: today });
  let attempts = 0;
  const showTip = () => {
    const modalOpen = typeof document !== "undefined"
      && Boolean(document.body?.classList?.contains?.("has-modal-open"));
    if (modalOpen && attempts < 12) {
      attempts += 1;
      window.setTimeout(showTip, 2500);
      return;
    }
    showToast("夜深啦，要不要切到深夜放映室护眼？", "", {
      durationMs: 6000,
      actionLabel: "切换",
      onAction: () => setFanTheme("midnight"),
    });
  };
  window.setTimeout(showTip, 1200);
  return true;
}

function applyTheme(theme: FanTheme): void {
  if (typeof document === "undefined" || !document.documentElement) {
    return;
  }
  const root = document.documentElement;
  if (theme === "dual") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", theme);
  }
  const meta = typeof document.querySelector === "function"
    ? document.querySelector('meta[name="theme-color"]')
    : null;
  meta?.setAttribute?.("content", FAN_THEME_META[theme].themeColor);
}

function applyBodyFlags(prefs: FanPrefs): void {
  const body = typeof document !== "undefined" ? document.body : null;
  if (!body?.classList?.toggle) {
    return;
  }
  body.classList.toggle("fan-midnight", prefs.theme === "midnight");
  body.classList.toggle("fan-quiet", prefs.quietMode);
  body.classList.toggle("fan-light-strip", prefs.lightStrip);
}

effect(() => applyTheme(fanPrefs.value.theme));
effect(() => applyBodyFlags(fanPrefs.value));
