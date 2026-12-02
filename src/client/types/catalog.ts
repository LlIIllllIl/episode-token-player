export type AppRoute = "stage" | "feed" | "concert" | "library" | "play";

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
  detailUrl?: string;
  cover?: string;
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

export interface SearchResponse {
  ok: boolean;
  items?: SearchResultItem[];
  pagination?: PaginationData;
  total?: number;
  [key: string]: unknown;
}

export interface RecentPlayItem {
  id: string;
  detailUrl: string;
  dramaName: string;
  sourceId: string;
  episodeIndex: number;
  episodeNumber: number;
  episodeTitle: string;
  cover: string;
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
