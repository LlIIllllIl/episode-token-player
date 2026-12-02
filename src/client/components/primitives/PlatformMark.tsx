import type { FeedPlatform } from "../../types";
import { BilibiliIcon, InstagramIcon, WeiboIcon, XPlatformIcon, YouTubeIcon } from "../icons";

export function PlatformMark({
  platform,
  size = 16,
}: {
  platform: FeedPlatform;
  size?: number;
}) {
  if (platform === "instagram") {
    return <InstagramIcon size={size} strokeWidth={1.5} />;
  }
  if (platform === "x") {
    return <XPlatformIcon size={Math.max(12, size - 2)} />;
  }
  if (platform === "youtube") {
    return <YouTubeIcon size={size} strokeWidth={1.5} />;
  }
  if (platform === "bilibili") {
    return <BilibiliIcon size={size} strokeWidth={1.5} />;
  }
  return <WeiboIcon size={size} strokeWidth={1.5} />;
}

export function platformLabel(platform: FeedPlatform): string {
  if (platform === "instagram") {
    return "Instagram";
  }
  if (platform === "x") {
    return "X";
  }
  if (platform === "youtube") {
    return "YouTube";
  }
  if (platform === "bilibili") {
    return "B站";
  }
  return "微博";
}
