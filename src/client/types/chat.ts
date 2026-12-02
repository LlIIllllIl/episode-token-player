import type { PaginationData, SearchResultItem } from "./catalog";
import type { FeedPlatform } from "./feed";

export type ChatMode = "single" | "dual_theater";

export interface ChatWatchContext {
  dramaName: string;
  episodeTitle: string;
  progressText: string;
}

export interface ChatFeedContext {
  idolName: string;
  platform: FeedPlatform;
  publishedAtText?: string;
  excerpt: string;
}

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
  noteText?: string;
  speaker?: "sulong" | "pangbao" | "dual";
}

export interface ChatRequestBody {
  persona: string;
  mode: ChatMode;
  messages: Array<{ role: "user" | "assistant"; content: string; images?: string[] }>;
  watchContext?: ChatWatchContext;
  feedContext?: ChatFeedContext;
}

export interface ChatActivityEvent {
  action: string;
  query?: string;
}

export interface ChatResultsEvent {
  items: SearchResultItem[];
  keyword?: string;
  pagination?: PaginationData;
}
