import type {
  BadgeId,
  GachaCardDefinition,
  LyricQuestion,
  OracleDefinition,
} from "../types";

export const FAN_MOOD_META = {
  volt: {
    id: "volt",
    label: "十万伏特",
    shortLabel: "高能",
    color: "#F05A97",
    particle: "#FFD166",
    description: "高能名场面 · 粉金星芒",
  },
  coffee: {
    id: "coffee",
    label: "续杯咖啡",
    shortLabel: "发糖",
    color: "#A682F5",
    particle: "#E8C988",
    description: "甜度超标 · 星海金火花",
  },
  leaf: {
    id: "leaf",
    label: "喂片叶子",
    shortLabel: "爆笑",
    color: "#5AC48A",
    particle: "#9BE7B8",
    description: "笑到打鸣 · 嫩叶飞散",
  },
  tissue: {
    id: "tissue",
    label: "递纸巾",
    shortLabel: "泪目",
    color: "#C4B5FD",
    particle: "#DDD6FE",
    description: "温柔暴击 · 柔紫微光",
  },
} as const;

export interface BadgeDefinition {
  id: BadgeId;
  name: string;
  description: string;
  hint: string;
}

export const BADGE_DEFINITIONS: BadgeDefinition[] = [
  { id: "sanctuary-first", name: "圣所初遇", description: "收下第一张观影票根", hint: "完成任意一集的观影票根" },
  { id: "volt-triple", name: "十万伏特连击", description: "单日留存 3 集票根", hint: "同一天打出 3 张票根" },
  { id: "dawn-watch", name: "黎明守望者", description: "00:00–04:00 留下票根", hint: "深夜追剧并打孔存票" },
  { id: "led-banner", name: "星海举牌手", description: "开启一次全屏星海灯牌", hint: "在企划馆点亮全屏灯牌" },
  { id: "daily-oracle", name: "星光拆签人", description: "撕开一次今日星光签", hint: "去游乐厅拆开今日签文" },
  { id: "theater-expert", name: "听相声专家", description: "触发 10 段双宝舞台剧台词", hint: "多和陪看席聊聊天" },
  { id: "ticket-crafter", name: "手账制票师", description: "生成电子票或累计留存 5 张票根", hint: "在电子票工坊出票" },
  { id: "star-code", name: "0917 / 0327 星章", description: "触发搜索暗号或纪念日打卡", hint: "在大厅搜索 0917 或 0327" },
  { id: "high-energy-note", name: "高能记事本", description: "记下 3 个高能时间点书签", hint: "观影时打 Call 记书签" },
  { id: "lightstick-wave", name: "星海点灯人", description: "荧光棒累计应援热力 ≥ 30 次", hint: "连续点亮虚拟荧光棒" },
  { id: "lyric-master", name: "金曲词库王", description: "歌词挑战达成 5 连胜", hint: "在游乐厅挑战歌词接龙" },
  { id: "feed-collector", name: "追星手账家", description: "收藏 ≥ 3 条动态或发给 AI 热聊", hint: "点亮星标或把动态发给 AI 搭子" },
];

export const ORACLES: OracleDefinition[] = [
  { id: "oracle-01", level: "上上签", wish: "今晚的剧情会像十万伏特一样击中你", luckyColor: "玫瑰粉", sulongWord: "叶子管够，高能管饱。", pangbaoWord: "咖啡续上，圣所为你亮灯。", genreKeyword: "高甜发糖", actionLabel: "按签搜甜剧" },
  { id: "oracle-02", level: "星光特调签", wish: "适合把想看的剧一次看到天亮", luckyColor: "星海紫", sulongWord: "罗曼城的夜，越追越有电。", pangbaoWord: "慢一点看，故事才入味。", genreKeyword: "深夜治愈", actionLabel: "搜一部治愈剧" },
  { id: "oracle-03", level: "温柔护航签", wish: "今天适合被剧情温柔地抱一下", luckyColor: "雾霭蓝", sulongWord: "纸巾备好，素龙陪你。", pangbaoWord: "哭完记得喝口热的。", genreKeyword: "痛快催泪", actionLabel: "按签搜催泪剧" },
  { id: "oracle-04", level: "上上签", wish: "反转会来得比你预想的更漂亮", luckyColor: "香槟金", sulongWord: "别眨眼，彩蛋在下一集。", pangbaoWord: "答案藏在细节里。", genreKeyword: "烧脑反转", actionLabel: "搜一部反转剧" },
  { id: "oracle-05", level: "星光特调签", wish: "下饭剧的快乐会在今晚准时抵达", luckyColor: "嫩叶绿", sulongWord: "笑着吃饭，电量满格。", pangbaoWord: "配一杯 Miracle 更香。", genreKeyword: "下饭爆笑", actionLabel: "搜一部下饭剧" },
  { id: "oracle-06", level: "温柔护航签", wish: "适合重温一集你最喜欢的高能片段", luckyColor: "月光银", sulongWord: "那一秒，十万伏特还在。", pangbaoWord: "回忆也有回响。", genreKeyword: "青春群像", actionLabel: "按签搜青春剧" },
  { id: "oracle-07", level: "上上签", wish: "今天会挖到一部冷门宝藏", luckyColor: "玫瑰金", sulongWord: "宝藏要一起挖才香。", pangbaoWord: "圣所永远有隐藏曲目。", genreKeyword: "冷门宝藏", actionLabel: "去挖宝藏剧" },
  { id: "oracle-08", level: "星光特调签", wish: "适合一个人安静地看完一集", luckyColor: "墨紫", sulongWord: "安静也很好，我在。", pangbaoWord: "把世界调成静音。", genreKeyword: "文艺治愈", actionLabel: "搜文艺片单" },
  { id: "oracle-09", level: "温柔护航签", wish: "会遇到让你想二刷的台词", luckyColor: "暖金", sulongWord: "把台词记进手账里。", pangbaoWord: "好句子值得被留下。", genreKeyword: "口碑佳作", actionLabel: "按签搜口碑剧" },
  { id: "oracle-10", level: "上上签", wish: "追剧运爆棚，片源一路通畅", luckyColor: "朱砂红", sulongWord: "线路全绿，今晚连播。", pangbaoWord: "圣所网络，永不掉线。", genreKeyword: "连播爽剧", actionLabel: "搜连播爽剧" },
  { id: "oracle-11", level: "星光特调签", wish: "适合和双宝一起边看边吐槽", luckyColor: "粉紫渐变", sulongWord: "弹幕开麦，快乐加倍。", pangbaoWord: "我在陪看席等你。", genreKeyword: "轻喜日常", actionLabel: "搜轻喜剧" },
  { id: "oracle-12", level: "温柔护航签", wish: "今晚的心动会刚刚好", luckyColor: "杏子橙", sulongWord: "心动信号，收到。", pangbaoWord: "别急，慢慢靠近。", genreKeyword: "暗恋心动", actionLabel: "按签搜心动剧" },
  { id: "oracle-13", level: "上上签", wish: "会遇见一个和你同频的角色", luckyColor: "杉木绿", sulongWord: "同频的人终会相遇。", pangbaoWord: "共鸣比剧情更动人。", genreKeyword: "人物群像", actionLabel: "搜群像剧" },
  { id: "oracle-14", level: "星光特调签", wish: "适合把待看清单清掉一部", luckyColor: "夜幕蓝", sulongWord: "清单减一，快乐加一。", pangbaoWord: "今晚就从收藏开始。", genreKeyword: "口碑待看", actionLabel: "从待看开播" },
  { id: "oracle-15", level: "温柔护航签", wish: "剧情会给你一个体面的和解", luckyColor: "雾粉", sulongWord: "所有遗憾都有回声。", pangbaoWord: "故事会替你抱抱你。", genreKeyword: "成长治愈", actionLabel: "按签搜成长剧" },
  { id: "oracle-16", level: "上上签", wish: "星光会把最好的那一集送到你面前", luckyColor: "香槟金", sulongWord: "十万伏特，今晚满格。", pangbaoWord: "圣所灯光，为你而亮。", genreKeyword: "星光精选", actionLabel: "按签寻宝" },
];

export const GACHA_CARDS: GachaCardDefinition[] = [
  { id: "card-01", name: "罗曼城初雪", rarity: "regular", eraId: "romanova", emojiFreeGlyph: "snow" },
  { id: "card-02", name: "十万伏特心跳", rarity: "foil", eraId: "romanova", emojiFreeGlyph: "volt" },
  { id: "card-03", name: "圣所星海", rarity: "regular", eraId: "sanctuary", emojiFreeGlyph: "star" },
  { id: "card-04", name: "JJ20 黎明", rarity: "foil", eraId: "sanctuary", emojiFreeGlyph: "dawn" },
  { id: "card-05", name: "星光红毯", rarity: "regular", eraId: "starlight", emojiFreeGlyph: "carpet" },
  { id: "card-06", name: "香槟金箔夜", rarity: "foil", eraId: "starlight", emojiFreeGlyph: "foil" },
  { id: "card-07", name: "高定画报", rarity: "regular", eraId: "editorial", emojiFreeGlyph: "frame" },
  { id: "card-08", name: "素龙嫩叶雨", rarity: "regular", eraId: "romanova", emojiFreeGlyph: "leaf" },
  { id: "card-09", name: "胖宝咖啡星云", rarity: "regular", eraId: "sanctuary", emojiFreeGlyph: "coffee" },
  { id: "card-10", name: "双担永恒", rarity: "hidden", eraId: "starlight", emojiFreeGlyph: "duo" },
  { id: "card-11", name: "万人大合唱", rarity: "foil", eraId: "sanctuary", emojiFreeGlyph: "chorus" },
  { id: "card-12", name: "后台通行证", rarity: "hidden", eraId: "editorial", emojiFreeGlyph: "pass" },
];

export const LYRIC_QUESTIONS: LyricQuestion[] = [
  { id: "lyric-01", artist: "pangbao", type: "title", prompt: "「圈圈圆圆圈圈，天天年年天天的我」出自哪首歌？", options: ["江南", "一千年以后", "修炼爱情", "不为谁而作的歌"], answerIndex: 0, songTitle: "江南", note: "圣所大合唱永远的高光前奏。" },
  { id: "lyric-02", artist: "pangbao", type: "continuation", prompt: "「确认过眼神，我遇上对的人」下一句是？", options: ["我挥剑转身，而鲜血如红唇", "我策马出征，马蹄声如泪奔", "你眼带笑意，我心神不宁", "这一秒，世界都安静"], answerIndex: 0, songTitle: "醉赤壁", note: "确认过眼神，是双担的人。" },
  { id: "lyric-03", artist: "pangbao", type: "title", prompt: "「东汉末年分三国，烽火连天不休」出自哪首歌？", options: ["曹操", "醉赤壁", "江南", "一千年以后"], answerIndex: 0, songTitle: "曹操", note: "圣所摇滚位，永远不会缺席。" },
  { id: "lyric-04", artist: "pangbao", type: "continuation", prompt: "「小酒窝长睫毛，是你最美的记号」下一句是？", options: ["我每天睡不着，想念你的微笑", "你不知道，你对我多重要", "我们一起，慢慢变老", "就像星星，落进眼角"], answerIndex: 0, songTitle: "小酒窝", note: "甜度严重超标。" },
  { id: "lyric-05", artist: "pangbao", type: "title", prompt: "「修炼爱情的心酸，学会放好以前的渴望」是哪首歌？", options: ["修炼爱情", "可惜没如果", "那些你很冒险的梦", "关键词"], answerIndex: 0, songTitle: "修炼爱情", note: "圣所现场纸巾预警。" },
  { id: "lyric-06", artist: "pangbao", type: "continuation", prompt: "「交换余生，是我」下一句是？", options: ["非你不可", "唯一的执着", "最真的梦", "不换的选择"], answerIndex: 0, songTitle: "交换余生", note: "JJ20 的浪漫宣言。" },
  { id: "lyric-07", artist: "pangbao", type: "title", prompt: "「梦为努力浇了水，爱在背后往前推」出自哪首歌？", options: ["不为谁而作的歌", "伟大的渺小", "曹操", "进阶"], answerIndex: 0, songTitle: "不为谁而作的歌", note: "写给每一个认真生活的人。" },
  { id: "lyric-08", artist: "pangbao", type: "continuation", prompt: "「冻结那时间，冻结初遇那天」下一句是？", options: ["冻结将你的喜欢", "冻结所有思念", "让爱停在从前", "把心跳都冻结"], answerIndex: 0, songTitle: "冻结", note: "初遇滤镜永远拉满。" },
  { id: "lyric-09", artist: "pangbao", type: "title", prompt: "「一千年以后，世界早已没有我」出自哪首歌？", options: ["一千年以后", "江南", "编号89757", "美人鱼"], answerIndex: 0, songTitle: "一千年以后", note: "圣所星海级催泪弹。" },
  { id: "lyric-10", artist: "sulong", type: "title", prompt: "「你就是我的小星星，挂在那天上放光明」出自哪首歌？", options: ["小星星", "有点甜", "一笑倾城", "年轮"], answerIndex: 0, songTitle: "小星星", note: "罗曼城最温柔的一束光。" },
  { id: "lyric-11", artist: "sulong", type: "continuation", prompt: "「是你让我看见干枯沙漠开出花一朵」下一句是？", options: ["是你让我想要每天为你写一首情歌", "是你让我的心跳不再沉默", "是你让星光落进我的眼窝", "是你让春天提前经过"], answerIndex: 0, songTitle: "有点甜", note: "十万伏特甜度直接拉满。" },
  { id: "lyric-12", artist: "sulong", type: "title", prompt: "「终于等到响起了下课铃，已经约好在操场等你」是哪首歌？", options: ["万有引力", "不分手的恋爱", "专属味道", "苦笑"], answerIndex: 0, songTitle: "万有引力", note: "被温柔圈住的瞬间。" },
  { id: "lyric-13", artist: "sulong", type: "continuation", prompt: "「我一个人的失眠，一个人的空间」下一句是？", options: ["一个人的想念，两个人的画面", "一个人的电影，两个人的遗憾", "一个人的星光，两个人的夜晚", "一个人的城市，两个人的从前"], answerIndex: 0, songTitle: "不分手的恋爱", note: "深夜 emo 指定曲目。" },
  { id: "lyric-14", artist: "sulong", type: "title", prompt: "「我总是轻描淡写告诉你我的愿望」出自哪首歌？", options: ["一笑倾城", "年轮", "放不下", "苦笑"], answerIndex: 0, songTitle: "一笑倾城", note: "一笑倾城，再笑倾心。" },
  { id: "lyric-15", artist: "sulong", type: "continuation", prompt: "「我总是轻描淡写告诉你我的愿望」下一句是？", options: ["也给你千言万语都说不尽的目光", "也给你十万伏特都充不满的电量", "也给你整个罗曼城的星光", "也给你一整个夏天的风"], answerIndex: 0, songTitle: "一笑倾城", note: "罗曼城式的温柔直球。" },
  { id: "lyric-16", artist: "sulong", type: "title", prompt: "「我承认我自卑，我真的很怕黑」出自哪首歌？", options: ["苦笑", "放不下", "年轮", "桃花扇"], answerIndex: 0, songTitle: "苦笑", note: "素龙拍拍：怕黑就开着小夜灯。" },
  { id: "lyric-17", artist: "pangbao", type: "title", prompt: "「反正现在的感情都暧昧」是哪首歌？", options: ["关键词", "可惜没如果", "学不会", "背对背拥抱"], answerIndex: 0, songTitle: "关键词", note: "圣所金句制造机。" },
  { id: "lyric-18", artist: "pangbao", type: "title", prompt: "「那些你很冒险的梦，我陪你去疯」是哪位歌手的作品？", options: ["林俊杰", "汪苏泷", "薛之谦", "许嵩"], answerIndex: 0, songTitle: "那些你很冒险的梦", note: "双担混战陷阱题，答对是真爱。" },
  { id: "lyric-19", artist: "pangbao", type: "title", prompt: "「如果那天我，不受情绪挑拨」出自哪首歌？", options: ["可惜没如果", "修炼爱情", "幸存者", "那些你很冒险的梦"], answerIndex: 0, songTitle: "可惜没如果", note: "人生没有如果，但歌里有。" },
  { id: "lyric-20", artist: "sulong", type: "title", prompt: "「牛顿说过有种东西叫万有引力」出自哪首歌？", options: ["万有引力", "有点甜", "专属味道", "不分手的恋爱"], answerIndex: 0, songTitle: "万有引力", note: "理科生式浪漫，汪苏泷独家。" },
  { id: "lyric-21", artist: "pangbao", type: "title", prompt: "「你说我就像豆浆油条」出自哪首歌？", options: ["豆浆油条", "小酒窝", "被风吹过的夏天", "发现爱"], answerIndex: 0, songTitle: "豆浆油条", note: "早餐系甜歌，胖宝专属。" },
  { id: "lyric-22", artist: "sulong", type: "title", prompt: "「没有你的世界，我该怎么过」出自哪首歌？", options: ["不分手的恋爱", "有点甜", "小星星", "万有引力"], answerIndex: 0, songTitle: "不分手的恋爱", note: "深夜 emo 二连击。" },
];

export const THEATER_LINES = {
  sulong: [
    "素龙探出头：这一集的高能在第 17 分钟，别眨眼。",
    "素龙把嫩叶递过来：看到这里要不要先深呼吸一下？",
    "素龙小声说：罗曼城的彩蛋，通常藏在最后三秒。",
    "素龙拍拍你的肩：哭吧，纸巾管够。",
    "素龙举起荧光棒：十万伏特，为这一集充能！",
  ],
  pangbao: [
    "胖宝抿了一口咖啡：别急，故事要慢慢入味。",
    "胖宝把 Miracle 咖啡推给你：熬到这个点，辛苦啦。",
    "胖宝轻声说：圣所的灯，永远不会为你熄灭。",
    "胖宝看着屏幕：这段配乐，值得戴耳机再听一遍。",
    "胖宝笑：JJ20 的现场，也会这样万人合唱。",
  ],
  dual: [
    "素龙：我赌下一集有反转。胖宝：我赌你猜不到。",
    "胖宝：纸巾够吗？素龙：我先递为敬。",
    "素龙：今晚追到几点？胖宝：追到圣所天亮。",
    "素龙：咖啡和嫩叶都备好了。胖宝：这配置很双担。",
    "双宝同时出现：0917 × 0327，应援永远在线。",
    "素龙：这段高能必须打孔存票根。胖宝：附议。",
    "胖宝：要不要一起把这一集看完？素龙：我可以再陪一集。",
    "素龙：你看，星光落在他身上了。胖宝：也落在你身上。",
    "双宝小声讨论：这个镜头，值得截帧做壁纸。",
    "素龙：片尾曲别跳过。胖宝：彩蛋在最后。",
  ],
} as const;

export const DANMAKU_SEEDS = {
  sulong: [
    "罗曼城不打烊",
    "十万伏特满格",
    "粉色灯海已就位",
    "0917 生日快乐",
    "素龙今天也在营业",
    "小泷包永远在",
    "这一句直接封神",
  ],
  pangbao: [
    "圣所为你亮灯",
    "JJ20 永远的神",
    "0327 星海之约",
    "胖宝咖啡续上",
    "JM 灯海集合",
    "一千年以后还在听",
    "高音天花板",
  ],
  common: [
    "双担永恒",
    "今天也要好好追剧",
    "星光不负赶路人",
    "大屏应援官报道",
  ],
} as const;

export const TREAT_LINES = {
  sulongLeaf: ["素龙咔嚓咔嚓：嫩叶最棒了！", "素龙抱着叶子打滚：电量 +10！"],
  pangbaoCoffee: ["胖宝满足地眯眼：Miracle 咖啡，续命成功。", "胖宝举杯：圣所特调，给你留了一杯。"],
  wrongSulongCoffee: ["素龙：我……我不是咖啡豆龙啦！", "素龙抱着咖啡杯发呆：这个苦苦的，叶子呢？"],
  wrongPangbaoLeaf: ["胖宝：这是……沙拉吗？", "胖宝嚼了两口：嗯，很健康，但我的咖啡呢？"],
} as const;

export const CONCERT_TICKET_ZONES = [
  "内场 VIP · 09排17座",
  "圣所前排 · 03排27座",
  "星光池座 · 01排01座",
  "罗曼城包厢 · 10排06座",
  "画报长廊 · 08排12座",
] as const;
