import { useState } from "preact/hooks";
import { playFanSound } from "../../features/fanSound";
import { aiChatEnabled } from "../../stores/auth";
import { token } from "../../stores/api";
import { openChat } from "../../stores/chat";
import {
  drawDailyFortune,
  dutyMascot,
  emitFanBurst,
  fanStats,
  MOOD_BOXES,
  MOOD_FALLBACK_KEYWORDS,
  quietMode,
  readTodayFortune,
  recordFeed,
  type FanFortune,
  type FanMoodId,
} from "../../stores/fan";
import { watchlist } from "../../stores/library";
import { selectWatchlistItem } from "../../stores/player";
import { searchDrama } from "../../stores/search";
import { showToast } from "../../stores/toast";
import type { MascotId, WatchlistItem } from "../../types";

export interface FanTicketLyric {
  id: string;
  artist: "汪苏泷" | "JJ";
  mascot: MascotId;
  song: string;
  lyric: string;
}

export const FAN_TICKET_LYRICS: readonly FanTicketLyric[] = Object.freeze([
  {
    id: "smile-city",
    artist: "汪苏泷",
    mascot: "sulong",
    song: "《一笑倾城》",
    lyric: "“这世界总有人在忙忙碌碌寻宝藏”",
  },
  {
    id: "sanctuary",
    artist: "JJ",
    mascot: "pangbao",
    song: "《圣所》",
    lyric: "“黎明换来什么？我要带你点燃圣所的光芒”",
  },
  {
    id: "ten-thousand-volts",
    artist: "汪苏泷",
    mascot: "sulong",
    song: "《十万伏特》",
    lyric: "“十万伏特的自由，此刻正穿过夜空”",
  },
  {
    id: "exchange-lives",
    artist: "JJ",
    mascot: "pangbao",
    song: "《交换余生》",
    lyric: "“阴天之后总有续命的晴空”",
  },
  {
    id: "romanova",
    artist: "汪苏泷",
    mascot: "sulong",
    song: "《21世纪罗曼史》",
    lyric: "“欢迎来到罗曼城，今晚只负责浪漫”",
  },
  {
    id: "survivor",
    artist: "JJ",
    mascot: "pangbao",
    song: "《幸存者》",
    lyric: "“别害怕黑夜漫长，光会抵达圣所”",
  },
  {
    id: "little-stars",
    artist: "汪苏泷",
    mascot: "sulong",
    song: "《小星星》",
    lyric: "“想陪你看遍剧集里每一颗发光的小星星”",
  },
  {
    id: "jj20-wish",
    artist: "JJ",
    mascot: "pangbao",
    song: "《愿与愁》",
    lyric: "“若命运是一场宏大放映，愿与你共赴星河”",
  },
]);

export interface FanTicketFlip {
  id: string;
  mascot: MascotId;
  front: string;
  back: string;
}

export const FAN_TICKET_FLIPS: readonly FanTicketFlip[] = Object.freeze([
  { id: "flip-volt", mascot: "sulong", front: "十万伏特，为你充满今晚", back: "素龙：叶子留好，电量我包了" },
  { id: "flip-sanctuary", mascot: "pangbao", front: "圣所的灯，为你亮到片尾", back: "胖宝：咖啡温着，慢慢看" },
  { id: "flip-0917", mascot: "sulong", front: "0917，粉灯永远亮着", back: "素龙：今天也要闪闪发光" },
  { id: "flip-0327", mascot: "pangbao", front: "0327，星海替你铺好", back: "胖宝：晚风很轻，别熬太晚" },
  { id: "flip-romanova", mascot: "sulong", front: "罗曼城不打烊", back: "素龙：今晚只负责浪漫" },
  { id: "flip-miracle", mascot: "pangbao", front: "Miracle 的第一口给你", back: "胖宝：奶泡分你一半" },
  { id: "flip-duet", mascot: "sulong", front: "粉紫双担，一人一句", back: "素龙：上半句我来" },
  { id: "flip-goodnight", mascot: "pangbao", front: "看完记得关灯", back: "胖宝：还有，做个好梦" },
]);

const MASCOT_NAMES: Record<MascotId, string> = { sulong: "素龙", pangbao: "胖宝" };

function burstAt(target: EventTarget | null, palette: string[], shape: "leaf" | "spark"): void {
  let x: number | undefined;
  let y: number | undefined;
  const element = typeof Element !== "undefined" && target instanceof Element ? target : null;
  if (element) {
    const bounds = element.getBoundingClientRect();
    x = bounds.left + bounds.width / 2;
    y = bounds.top + bounds.height / 2;
  }
  emitFanBurst({ x, y, palette, shape, count: 18 });
}

export function FanMerchShelf() {
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<"fortune" | "treats">("fortune");
  const [fortune, setFortune] = useState<FanFortune | null>(null);
  const [mood, setMood] = useState<FanMoodId | "">("");
  const [moodPick, setMoodPick] = useState<WatchlistItem | null>(null);
  const [moodKeywords, setMoodKeywords] = useState<readonly string[] | null>(null);
  const [flipIndex, setFlipIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [feedNote, setFeedNote] = useState("");

  const current = FAN_TICKET_LYRICS[index % FAN_TICKET_LYRICS.length];
  const stats = fanStats.value;
  const quiet = quietMode.value;
  const savedFortune = readTodayFortune();
  const shownFortune = fortune || savedFortune;
  const flip = FAN_TICKET_FLIPS[flipIndex % FAN_TICKET_FLIPS.length];

  const handleNext = () => {
    setIndex((prev) => (prev + 1) % FAN_TICKET_LYRICS.length);
  };

  const handleDrawFortune = () => {
    const next = drawDailyFortune();
    setFortune(next);
    void playFanSound("stamp_thud");
  };

  const handleMood = (id: FanMoodId) => {
    setMood(id);
    setFeedNote("");
    const items = watchlist.value;
    if (items.length > 0) {
      setMoodPick(items[Math.floor(Math.random() * items.length)]);
      setMoodKeywords(null);
    } else {
      setMoodPick(null);
      setMoodKeywords(MOOD_FALLBACK_KEYWORDS[id]);
    }
    void playFanSound("cheer_pop");
  };

  const handleFeed = (mascot: MascotId, item: "leaf" | "coffee", event: Event) => {
    const correct = recordFeed(mascot, item);
    void playFanSound(item === "leaf" ? "leaf_crunch" : "coffee_clink");
    burstAt(event.currentTarget, item === "leaf" ? ["#49a86b", "#52b788", "#ffd166"] : ["#9567c7", "#ffd166", "#ff4f9a"], item === "leaf" ? "leaf" : "spark");
    if (correct) {
      setFeedNote(`${MASCOT_NAMES[mascot]}开心地蹦了起来！`);
    } else if (mascot === "sulong") {
      setFeedNote("素龙眨眨眼：咖啡我先替你收着，叶子才是本命");
      showToast("错喂彩蛋：素龙其实更爱嫩叶", "ok");
    } else {
      setFeedNote("胖宝护住咖啡：叶子还是留给素龙吧");
      showToast("错喂彩蛋：胖宝其实更爱咖啡", "ok");
    }
  };

  const totalFeed = stats.feedSulong + stats.feedPangbao;
  const balancePct = totalFeed > 0
    ? Math.round((stats.feedSulong / totalFeed) * 100)
    : 50;

  return (
    <section class="fan-shelf" aria-label="今日双担营业台">
      <div class="fan-shelf-head">
        <button
          type="button"
          class={`fan-ticket-strip is-${current.mascot}`}
          onClick={handleNext}
          title="点击切换双担应援歌词票签"
          aria-label={`双担歌词票签：${current.lyric} ${current.artist} ${current.song}，点击换一句`}
        >
          <span class="fan-ticket-stub" aria-hidden="true">
            0917 × 0327
          </span>
          <span class="fan-ticket-line">
            {current.lyric} — {current.artist}
            {current.song}
          </span>
          <span class="fan-ticket-cue" aria-hidden="true">
            换词 ↻
          </span>
        </button>
        {!quiet ? (
          <button
            type="button"
            class="fan-shelf-toggle"
            aria-expanded={expanded}
            onClick={() => {
              setExpanded((open) => !open);
              void playFanSound("stamp_thud");
            }}
          >
            {expanded ? "收起营业台 ▴" : "展开营业台 ▾"}
          </button>
        ) : null}
      </div>

      {expanded && !quiet ? (
        <div class="fan-shelf-body">
          <div class="fan-shelf-tabs" role="tablist" aria-label="双担营业台分类">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "fortune"}
              class={`fan-shelf-tab${tab === "fortune" ? " is-active" : ""}`}
              onClick={() => setTab("fortune")}
            >
              🎴 今日签·盲盒
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "treats"}
              class={`fan-shelf-tab${tab === "treats" ? " is-active" : ""}`}
              onClick={() => setTab("treats")}
            >
              🍃 翻面票·投喂
            </button>
          </div>

          {tab === "fortune" ? (
            <div class="fan-shelf-panel">
              <section class="fan-fortune" aria-label="每日应援签">
                <h4>每日应援签</h4>
                {shownFortune ? (
                  <div class="fan-fortune-card">
                    <div class="fan-fortune-head">
                      <span class={`fan-fortune-grade is-${shownFortune.grade === "上上签" ? "best" : "special"}`}>
                        {shownFortune.grade}
                      </span>
                      <strong>{shownFortune.name}</strong>
                      <span class="fan-fortune-color">
                        <i style={{ backgroundColor: shownFortune.luckyColor }} aria-hidden="true" />
                        {shownFortune.luckyColorName}
                      </span>
                    </div>
                    <p class="fan-fortune-line">素龙：{shownFortune.sulong}</p>
                    <p class="fan-fortune-line">胖宝：{shownFortune.pangbao}</p>
                    <div class="fan-fortune-foot">
                      <span>推荐剧风 · {shownFortune.genre}</span>
                      <button
                        type="button"
                        class="fan-mini-button"
                        onClick={() => {
                          void searchDrama({ keyword: shownFortune.keyword });
                          showToast(`按签去搜「${shownFortune.keyword}」好剧`, "ok");
                        }}
                      >
                        🔍 按签搜好剧
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" class="fan-fortune-draw" onClick={handleDrawFortune}>
                    <span>🎴 撕开今日应援签</span>
                    <small>每天一支，双宝亲手写</small>
                  </button>
                )}
              </section>

              <section class="fan-mood" aria-label="情绪点剧盲盒">
                <h4>情绪点剧盲盒</h4>
                <div class="fan-mood-capsules">
                  {MOOD_BOXES.map((box) => (
                    <button
                      key={box.id}
                      type="button"
                      class={`fan-mood-capsule${mood === box.id ? " is-active" : ""}`}
                      aria-pressed={mood === box.id}
                      onClick={() => handleMood(box.id)}
                    >
                      {box.label}
                    </button>
                  ))}
                </div>

                {mood && moodPick ? (
                  <div class="fan-mood-result">
                    <span class="fan-mood-result-kicker">今晚盲抽到</span>
                    <strong>{moodPick.dramaName}</strong>
                    <div class="fan-mood-actions">
                      <button
                        type="button"
                        class="fan-mini-button is-primary"
                        onClick={() => {
                          void selectWatchlistItem(moodPick);
                        }}
                      >
                        ▶ 立即开播
                      </button>
                      <button
                        type="button"
                        class="fan-mini-button"
                        onClick={() => {
                          setMoodPick(null);
                          setMoodKeywords(MOOD_FALLBACK_KEYWORDS[mood]);
                        }}
                      >
                        换个口味搜新剧
                      </button>
                    </div>
                  </div>
                ) : null}

                {mood && !moodPick && moodKeywords ? (
                  <div class="fan-mood-result">
                    <span class="fan-mood-result-kicker">待看空空的，先搜这些</span>
                    <div class="fan-mood-keywords">
                      {moodKeywords.map((keyword) => (
                        <button
                          key={keyword}
                          type="button"
                          class="fan-mini-button"
                          onClick={() => {
                            void searchDrama({ keyword });
                          }}
                        >
                          {keyword}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {token.value && aiChatEnabled.value ? (
                  <button
                    type="button"
                    class="fan-ai-entry"
                    onClick={() => openChat(dutyMascot.value, true)}
                  >
                    ✨ 让双宝帮你现挖宝藏 →
                  </button>
                ) : null}
              </section>
            </div>
          ) : (
            <div class="fan-shelf-panel">
              <section class="fan-flip" aria-label="可翻面灵感票签">
                <h4>可翻面灵感票签</h4>
                <button
                  type="button"
                  class={`fan-flip-ticket is-${flip.mascot}${flipped ? " is-flipped" : ""}`}
                  aria-pressed={flipped}
                  onClick={() => {
                    setFlipped((value) => !value);
                    void playFanSound("ticket_tear");
                  }}
                >
                  <span class="fan-flip-face fan-flip-front">{flip.front}</span>
                  <span class="fan-flip-face fan-flip-back">{flip.back}</span>
                  <span class="fan-flip-cue" aria-hidden="true">{flipped ? "翻回 ↻" : "翻面 ↻"}</span>
                </button>
                <button
                  type="button"
                  class="fan-mini-button fan-flip-next"
                  onClick={() => {
                    setFlipIndex((value) => (value + 1) % FAN_TICKET_FLIPS.length);
                    setFlipped(false);
                  }}
                >
                  换一张票签
                </button>
              </section>

              <section class="fan-feed" aria-label="双宝投喂小摊">
                <h4>双宝投喂小摊</h4>
                <div class="fan-feed-cards">
                  {(["sulong", "pangbao"] as const).map((mascot) => (
                    <div key={mascot} class={`fan-feed-card is-${mascot}`}>
                      <strong>{MASCOT_NAMES[mascot]}</strong>
                      <span class="fan-feed-count">
                        {mascot === "sulong" ? `喂过 ${stats.feedSulong} 次` : `喂过 ${stats.feedPangbao} 次`}
                      </span>
                      <div class="fan-feed-actions">
                        <button
                          type="button"
                          class="fan-feed-button is-leaf"
                          aria-label={`给${MASCOT_NAMES[mascot]}递嫩叶`}
                          onClick={(event) => handleFeed(mascot, "leaf", event)}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                            <path d="M20 4C10 4 4 9 4 17c0 1 .2 2 .6 3C7 13 12 9 20 8c-6 3-9 7-11 12 8 0 12-5 12-12 0-1.4-.3-2.7-1-4Z" fill="#49a86b" />
                          </svg>
                          递嫩叶
                        </button>
                        <button
                          type="button"
                          class="fan-feed-button is-coffee"
                          aria-label={`给${MASCOT_NAMES[mascot]}递咖啡`}
                          onClick={(event) => handleFeed(mascot, "coffee", event)}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                            <path d="M5 8h11v6a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5V8Zm11 1h2a2 2 0 0 1 0 4h-2" fill="none" stroke="#9567c7" stroke-width="2" stroke-linecap="round" />
                          </svg>
                          递咖啡
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                {feedNote ? <p class="fan-feed-note" role="status">{feedNote}</p> : null}
                <div class="fan-balance" aria-label="双担端水条">
                  <span class="fan-balance-label">双担端水条</span>
                  <span class="fan-balance-track" aria-hidden="true">
                    <span class="fan-balance-fill" style={{ width: `${balancePct}%` }} />
                  </span>
                  <span class="fan-balance-text">
                    素龙 {stats.feedSulong} · 胖宝 {stats.feedPangbao}
                  </span>
                </div>
              </section>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
