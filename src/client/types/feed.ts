import type { SocialPlatform } from "./idol";

export type FeedPlatform = SocialPlatform;

export type FeedMediaType = "image" | "video_cover" | "video";

export type FeedVideoProvider = "youtube" | "bilibili" | "direct";

export interface FeedMedia {
  type: FeedMediaType;
  url: string;
  mediumUrl?: string;
  streamUrl?: string;
  thumbUrl?: string;
  provider?: FeedVideoProvider;
  videoId?: string;
  embedUrl?: string;
  width?: number;
  height?: number;
  alt?: string;
}

export interface IdolFeedPost {
  id: string;
  idolId: string;
  platform: FeedPlatform;
  externalPostId: string;
  authorHandle: string;
  authorName: string;
  authorAvatarUrl: string;
  textContent: string;
  media: FeedMedia[];
  hashtags: string[];
  originalUrl: string;
  locationLabel: string;
  likeCount: number | null;
  commentCount: number | null;
  repostCount: number | null;
  isPinned: boolean;
  sourceKind: "manual" | "webhook" | "rss";
  sourceId?: string | null;
  /** 订阅源配置的名称；同步自 RSS 的动态优先用它作为展示名。 */
  sourceName?: string;
  publishedAt: number;
  fetchedAt: number;
  createdAt?: number;
  updatedAt?: number;
}

export type FeedSourceFormat = "rss" | "atom" | "json";

export interface IdolFeedSource {
  id: string;
  idolId: string;
  platform: FeedPlatform;
  name: string;
  feedUrl: string;
  format: FeedSourceFormat;
  enabled: boolean;
  lastSyncedAt: number | null;
  lastStatus: string;
  lastError: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface FeedPage {
  ok: boolean;
  items: IdolFeedPost[];
  nextCursor: string | null;
  totalStored: number;
}

export interface FeedQuery {
  idolId?: string;
  platform?: FeedPlatform | "all";
  q?: string;
  cursor?: string | null;
  limit?: number;
}

export interface SavedFeedPost extends IdolFeedPost {
  savedAt: number;
}

export type FeedViewMode = "timeline" | "lookbook";
