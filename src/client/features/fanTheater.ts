export interface TheaterScript {
  id: string;
  sulong: string;
  pangbao: string;
}

export const THEATER_SCRIPTS: readonly TheaterScript[] = Object.freeze([
  { id: "leaf-miracle", sulong: "拿片嫩叶换你一口 Miracle", pangbao: "成交，奶泡分你一半" },
  { id: "pick-fight", sulong: "今晚看甜的还是看烧脑的？", pangbao: "先甜后烧，端水最稳" },
  { id: "birthday-0917", sulong: "今天 0917，我请客", pangbao: "那我负责唱生日歌" },
  { id: "birthday-0327", sulong: "0327 到啦，蛋糕呢", pangbao: "早藏在咖啡杯后面了" },
  { id: "stay-up", sulong: "这集看完就睡，说好了", pangbao: "你上次也是这么说的" },
  { id: "balance", sulong: "左边粉灯右边紫灯，刚刚好", pangbao: "端水这门课我满分" },
  { id: "coffee-leaf", sulong: "咖啡给我，叶子给你", pangbao: "反了反了，再换一次" },
  { id: "search-help", sulong: "观众在找一部下饭剧", pangbao: "先递喜剧，再递纸巾" },
  { id: "volt-charge", sulong: "十万伏特，充好电啦", pangbao: "那我负责圣所晚风" },
  { id: "night-shift", sulong: "今晚我值前半夜", pangbao: "后半夜交给我" },
  { id: "ticket-seat", sulong: "票根我收左边", pangbao: "副券我收右边" },
  { id: "popcorn", sulong: "爆米花只剩最后一颗", pangbao: "一人一半，不许抢" },
  { id: "rainy", sulong: "外面下雨了，看部暖的", pangbao: "伞我已经撑好了" },
  { id: "plot-twist", sulong: "我猜凶手是管家", pangbao: "你上次也猜管家" },
  { id: "sleepy", sulong: "哈欠……我还能再看一集", pangbao: "眼睛都闭上了" },
  { id: "lucky-color", sulong: "今天幸运色是粉金", pangbao: "明天该轮到星海紫" },
  { id: "fan-letter", sulong: "收到一封应援信", pangbao: "念出来，我也想听" },
  { id: "encore", sulong: "安可再来一首？", pangbao: "先把片尾字幕看完" },
  { id: "snack", sulong: "叶子零食分你", pangbao: "我用咖啡糖换" },
  { id: "seat-map", sulong: "A区九排十七座", pangbao: "VIP 三排二十七座" },
  { id: "cold-joke", sulong: "为什么恐龙不看恐怖片", pangbao: "因为会被自己吓到" },
  { id: "slow-day", sulong: "今天不赶时间", pangbao: "那就慢慢看到天亮" },
  { id: "double-idol", sulong: "粉灯交给你", pangbao: "紫灯交给我" },
  { id: "goodnight", sulong: "看完记得关灯", pangbao: "还有，做个好梦" },
]);

export function pickTheaterScript(
  seenIds: readonly string[] = [],
  randomOrExclude: (() => number) | string = Math.random,
  excludeId = "",
): TheaterScript {
  const random = typeof randomOrExclude === "function" ? randomOrExclude : Math.random;
  const excluded = typeof randomOrExclude === "string" ? randomOrExclude : excludeId;
  const unseen = THEATER_SCRIPTS.filter(
    (script) => !seenIds.includes(script.id) && script.id !== excluded,
  );
  const pool = unseen.length > 0
    ? unseen
    : THEATER_SCRIPTS.filter((script) => script.id !== excluded);
  const candidates = pool.length > 0 ? pool : THEATER_SCRIPTS;
  const index = Math.min(candidates.length - 1, Math.max(0, Math.floor(random() * candidates.length)));
  return candidates[index];
}
