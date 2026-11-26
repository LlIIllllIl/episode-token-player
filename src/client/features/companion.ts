import type { MascotId } from "../types";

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
  sulong: ["汪老师陪你看", "十万伏特充电中", "罗曼城找到好片啦", "小泷包坐好啦"],
  pangbao: ["胖宝陪你看", "圣所放映中", "黎明前再看一集", "Miracle 特调已备好"],
});
