import { useState } from "preact/hooks";
import type { MascotId } from "../../types";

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

export function FanMerchShelf() {
  const [index, setIndex] = useState(0);
  const current = FAN_TICKET_LYRICS[index % FAN_TICKET_LYRICS.length];

  const handleNext = () => {
    setIndex((prev) => (prev + 1) % FAN_TICKET_LYRICS.length);
  };

  return (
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
  );
}
