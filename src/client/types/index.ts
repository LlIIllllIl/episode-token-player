export type AppRoute = "search" | "play";

export type AuthStatus = "checking" | "guest" | "authenticated";

export type StatusTone = "" | "ok" | "warn" | "error";

export type PlaybackPhase =
  | "idle"
  | "importing"
  | "resolving"
  | "ready"
  | "playing"
  | "error"
  | "countdown";

export interface Episode {
  index: number;
  number: number;
  title: string;
  url: string;
  mediaUrl: string;
  resolved: boolean;
}

export interface SourceOption {
  sourceId: string;
  sourceName: string;
  count: number;
}

export interface SourceDetail {
  dramaName: string;
  detailUrl: string;
  sources: SourceOption[];
}

export interface PlaylistData {
  ok: boolean;
  dramaName: string;
  sourceId: string;
  sourceName: string;
  episodePanelTitle: string;
  episodeCountText: string;
  episodes: Episode[];
}

export interface SearchResultItem {
  title: string;
  detailUrl: string;
  cover?: string;
  remark?: string;
  meta?: string;
  actors?: string;
  desc?: string;
  channelId?: string;
  channelName?: string;
  sourceName?: string;
}

export interface PaginationTarget {
  page: number;
  url: string;
  current?: boolean;
}

export interface PaginationData {
  currentPage?: number;
  totalPages?: number;
  previous?: PaginationTarget | null;
  next?: PaginationTarget | null;
  pages?: PaginationTarget[];
}

export interface RecentPlayItem {
  id: string;
  detailUrl: string;
  dramaName: string;
  sourceId: string;
  episodeIndex: number;
  episodeNumber: number;
  episodeTitle: string;
  progressSeconds: number;
  durationSeconds: number;
  updatedAt: number;
}

export interface WatchlistItem {
  id: string;
  detailUrl: string;
  dramaName: string;
  cover: string;
  remark: string;
  meta: string;
  actors: string;
  createdAt: number;
  updatedAt: number;
}

export interface VodSource {
  sourceId: string;
  name: string;
  apiBaseUrl: string;
  enabled: boolean;
  priority: number;
  publicSearchEnabled: boolean;
  publicSearchOrigin: string;
}

export interface UpdateAnnouncement {
  id: string;
  label: string;
  title: string;
  summary: string;
  items: readonly string[];
}

export type MascotId = "sulong" | "pangbao";

export interface ChatSearchGroup {
  keyword: string;
  pagination: PaginationData | null;
  results: SearchResultItem[];
  paging?: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  images?: string[];
  searches?: ChatSearchGroup[];
  streaming?: boolean;
  error?: boolean;
  noteClass?: string;
  noteText?: string;
}

export interface MediaPlayerElement extends HTMLElement {
  src: unknown;
  volume: number;
  muted: boolean;
  paused: boolean;
  ended: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  autoPlay: boolean;
  autoplay: boolean;
  fullscreen?: boolean;
  state?: { live?: boolean; canSeek?: boolean };
  provider?: {
    type?: string;
    video?: HTMLVideoElement;
    media?: HTMLMediaElement;
    instance?: unknown;
  };
  remoteControl?: {
    seek(time: number, trigger?: Event): void;
  };
  play(): Promise<void>;
  pause(): void;
  enterFullscreen?: () => Promise<void>;
  exitFullscreen?: () => Promise<void>;
  destroy?: () => void;
}
