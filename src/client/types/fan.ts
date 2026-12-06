import type { EraId } from "./idol";

export type FanMood = "volt" | "coffee" | "leaf" | "tissue";

export interface FanTicket {
  id: string;
  detailUrl: string;
  dramaName: string;
  episodeNumber: number;
  episodeTitle: string;
  progressSeconds: number;
  durationSeconds: number;
  mood: FanMood;
  moodCount: number;
  note: string;
  issuedAt: number;
  style: TicketStyle;
  serial: string;
}

export type TicketStyle = EraId;

export type BadgeId =
  | "sanctuary-first"
  | "volt-triple"
  | "dawn-watch"
  | "led-banner"
  | "daily-oracle"
  | "theater-expert"
  | "ticket-crafter"
  | "star-code"
  | "high-energy-note"
  | "lightstick-wave"
  | "lyric-master"
  | "feed-collector";

export interface JournalState {
  version: 1;
  tickets: FanTicket[];
  bookmarks: HighEnergyBookmark[];
  badges: Record<string, number>;
  treatCounts: Record<string, number>;
  theaterLines: number;
  heat: number;
  lyricBestStreak: number;
  gachaCards: string[];
  gachaCardCounts: Record<string, number>;
  savedFeedPosts: import("./feed").SavedFeedPost[];
  customMilestones: CustomMilestone[];
  hiddenMilestoneIds: string[];
  danmaku: DanmakuItem[];
}

export interface HighEnergyBookmark {
  id: string;
  detailUrl: string;
  episodeNumber: number;
  episodeTitle: string;
  seconds: number;
  mood: FanMood;
  createdAt: number;
}

export interface CustomMilestone {
  id: string;
  title: string;
  dateText: string;
  targetAt: number;
  color: string;
}

export interface DanmakuItem {
  id: string;
  text: string;
  color: "pink" | "purple" | "gold";
  createdAt: number;
  mine: boolean;
}

export type LightstickMode = "volt" | "sanctuary" | "duo" | "tap";

export type DanmakuColor = "pink" | "purple" | "gold";

export interface LyricQuestion {
  id: string;
  artist: "sulong" | "pangbao";
  type: "title" | "continuation";
  prompt: string;
  options: [string, string, string, string];
  answerIndex: 0 | 1 | 2 | 3;
  songTitle: string;
  note: string;
}

export interface GachaCardDefinition {
  id: string;
  name: string;
  rarity: "regular" | "foil" | "hidden";
  eraId: EraId;
  emojiFreeGlyph: string;
  seriesCode: string;
  idolTag: "sulong" | "pangbao" | "duo";
  subtitle: string;
  quote: string;
  accentA: string;
  accentB: string;
}

export interface OracleDefinition {
  id: string;
  level: "上上签" | "星光特调签" | "温柔护航签";
  wish: string;
  luckyColor: string;
  sulongWord: string;
  pangbaoWord: string;
  genreKeyword: string;
  actionLabel: string;
}

export interface TreatResult {
  ok: boolean;
  message: string;
  wrongFeed?: boolean;
  badgeUnlocked?: string;
}
