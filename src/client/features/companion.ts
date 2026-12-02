import type { MascotId } from "../types";
import type { FanTheme } from "../stores/fan";

export const MASCOT_QUICK_PROMPTS: Record<MascotId, readonly string[]> = Object.freeze({
  sulong: [
    "帮我推荐一部十万伏特般高甜下饭的剧",
    "在罗曼城避难中，搜几部口碑新剧",
    "汪老师今天推荐看点什么？",
  ],
  pangbao: [
    "带着圣所治愈感，帮我挑一部今晚看的电影",
    "搜一下高分悬疑或音乐现场佳作",
    "点杯 Miracle 咖啡，深夜陪我聊两句",
  ],
});

export const MASCOT_BUBBLE_LINES: Record<MascotId, readonly string[]> = Object.freeze({
  sulong: [
    "汪老师陪你看",
    "十万伏特充电中",
    "罗曼城找到好片啦",
    "小泷包坐好啦",
    "叶子真香",
    "今天也要开心",
    "粉灯给你留着",
    "这部我看过三遍",
    "别熬太晚呀",
    "电充满了，出发",
    "罗曼城不打烊",
    "陪你看到片尾",
  ],
  pangbao: [
    "胖宝陪你看",
    "圣所放映中",
    "黎明前再看一集",
    "Miracle 特调已备好",
    "坐好啦",
    "咖啡趁热喝",
    "紫灯已经亮起",
    "今晚慢慢看",
    "困了就说一声",
    "圣所晚风很轻",
    "片尾还有彩蛋",
    "陪你到字幕结束",
  ],
});

export const COMPANION_COPY: Record<
  FanTheme,
  { nowPlaying: Record<MascotId, string>; nextEpisode: Record<MascotId, string> }
> = Object.freeze({
  dual: {
    nowPlaying: {
      sulong: "正在播放 · 素龙陪看中",
      pangbao: "正在播放 · 胖宝陪看中",
    },
    nextEpisode: {
      sulong: "素龙帮你切下一集",
      pangbao: "胖宝帮你切下一集",
    },
  },
  sulong: {
    nowPlaying: {
      sulong: "正在播放 · 十万伏特陪看中",
      pangbao: "正在播放 · 粉金双担陪看中",
    },
    nextEpisode: {
      sulong: "素龙帮你切下一集",
      pangbao: "胖宝帮你切下一集",
    },
  },
  pangbao: {
    nowPlaying: {
      sulong: "正在播放 · 星海紫陪看中",
      pangbao: "正在播放 · 胖宝陪看中",
    },
    nextEpisode: {
      sulong: "素龙帮你切下一集",
      pangbao: "胖宝帮你切下一集",
    },
  },
  midnight: {
    nowPlaying: {
      sulong: "正在播放 · 双宝守夜中",
      pangbao: "正在播放 · 双宝守夜中",
    },
    nextEpisode: {
      sulong: "素龙帮你切下一集",
      pangbao: "胖宝帮你切下一集",
    },
  },
});

export type CompanionDuty = "sulong" | "pangbao" | "dual";

export function getCompanionNowPlaying(
  theme: FanTheme,
  mascot: MascotId,
  duty?: CompanionDuty,
): string {
  if (duty === "dual") {
    return "正在播放 · 双宝陪看中";
  }
  if (duty === "sulong") {
    return COMPANION_COPY[theme]?.nowPlaying.sulong || COMPANION_COPY.dual.nowPlaying.sulong;
  }
  if (duty === "pangbao") {
    return COMPANION_COPY[theme]?.nowPlaying.pangbao || COMPANION_COPY.dual.nowPlaying.pangbao;
  }
  return COMPANION_COPY[theme]?.nowPlaying[mascot] || COMPANION_COPY.dual.nowPlaying[mascot];
}

export function getCompanionNextEpisode(
  theme: FanTheme,
  mascot: MascotId,
  duty?: CompanionDuty,
): string {
  if (duty === "dual") {
    return "素龙 & 胖宝一起帮你切下一集";
  }
  if (duty === "sulong") {
    return "素龙帮你切下一集";
  }
  if (duty === "pangbao") {
    return "胖宝帮你切下一集";
  }
  return COMPANION_COPY[theme]?.nextEpisode[mascot] || COMPANION_COPY.dual.nextEpisode[mascot];
}
