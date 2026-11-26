import type { MascotId } from "../types";

/**
 * 按当前时段返回圣所放映室的简洁问候语。
 */
export function getSanctuaryGreeting(hour: number = new Date().getHours()): string {
  const safeHour = Number.isFinite(hour) ? ((Math.floor(hour) % 24) + 24) % 24 : 20;
  if (safeHour >= 5 && safeHour < 11) {
    return "早安";
  }
  if (safeHour >= 11 && safeHour < 14) {
    return "午安";
  }
  if (safeHour >= 14 && safeHour < 18) {
    return "下午好";
  }
  if (safeHour >= 18 && safeHour < 23) {
    return "晚上好";
  }
  return "晚安";
}

export const MASCOT_QUICK_PROMPTS: Record<MascotId, readonly string[]> = Object.freeze({
  sulong: [
    "帮我推荐一部轻松下饭的剧",
    "搜一下最近口碑很好的新剧",
    "汪老师今天推荐看点什么？",
  ],
  pangbao: [
    "帮我挑一部适合今晚看的电影",
    "搜一下高分悬疑或音乐片",
    "深夜想放松，陪我聊两句",
  ],
});

export const MASCOT_BUBBLE_LINES: Record<MascotId, readonly string[]> = Object.freeze({
  sulong: ["汪老师陪你看", "十万伏特充电中", "找到好片啦", "叶子真香"],
  pangbao: ["胖宝陪你看", "圣所放映中", "黎明前再看一集", "坐好啦"],
});
