import { useEffect, useRef, useState } from "preact/hooks";
import { playFanSound } from "../../features/fanSound";
import { aiChatEnabled } from "../../stores/auth";
import { token } from "../../stores/api";
import {
  anniversaryLine,
  emitFanBurst,
  isMascotAnniversary,
  markEggFound,
  setActiveChatCue,
} from "../../stores/fan";
import type { MascotId } from "../../types";

const MASCOT_MESSAGES: Record<MascotId, readonly string[]> = {
  sulong: [
    "汪老师陪你看",
    "十万伏特充电中",
    "找到好片啦",
    "叶子真香",
    "今天也闪闪发光",
    "粉灯给你留着",
    "罗曼城不打烊",
    "电充满了，出发",
    "别熬太晚呀",
    "这部我看过三遍",
    "陪你看到片尾",
    "小泷包坐好啦",
  ],
  pangbao: [
    "胖宝陪你看",
    "圣所放映中",
    "黎明前再看一集",
    "坐好啦",
    "咖啡趁热喝",
    "紫灯已经亮起",
    "今晚慢慢看",
    "困了就说一声",
    "圣所晚风很轻",
    "片尾还有彩蛋",
    "陪你到字幕结束",
    "Miracle 特调已备好",
  ],
};

const COMBO_LINES: Record<MascotId, Readonly<Record<number, string>>> = {
  sulong: {
    3: "别戳啦，叶子要掉了",
    6: "再戳要收电费啦",
    10: "好啦好啦，陪你看",
  },
  pangbao: {
    3: "别戳啦，咖啡要洒了",
    6: "再戳要收奶泡钱啦",
    10: "好啦好啦，陪你到天亮",
  },
};

const MASCOT_META: Record<
  MascotId,
  { name: string; label: string; smSrc: string; fullSrc: string }
> = {
  sulong: {
    name: "素龙",
    label: "点点素龙",
    smSrc: "/assets/img/decor/sulong-mascot-v3-sm.webp",
    fullSrc: "/assets/img/decor/sulong-mascot-v3.webp",
  },
  pangbao: {
    name: "胖宝",
    label: "点点胖宝",
    smSrc: "/assets/img/decor/pangbao-mascot-v4-sm.webp",
    fullSrc: "/assets/img/decor/pangbao-mascot-v4.webp",
  },
};

export interface MascotButtonProps {
  mascot: MascotId;
  figureClass?: string;
  sizes?: string;
}

export function MascotButton({
  mascot,
  figureClass = "",
  sizes = "(max-width: 639px) 78px, 212px",
}: MascotButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const indexRef = useRef<number>(0);
  const comboRef = useRef<number>(0);
  const comboTimerRef = useRef<number | null>(null);
  const comboIdleTimerRef = useRef<number | null>(null);
  const [speechText, setSpeechText] = useState<string>("");
  const [reacting, setReacting] = useState<boolean>(false);
  const [comboText, setComboText] = useState<string>("");

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      if (comboTimerRef.current !== null) {
        window.clearTimeout(comboTimerRef.current);
      }
      if (comboIdleTimerRef.current !== null) {
        window.clearTimeout(comboIdleTimerRef.current);
      }
    };
  }, []);

  const handleClick = () => {
    const anniversary = isMascotAnniversary(mascot);
    const messages = MASCOT_MESSAGES[mascot];
    if (anniversary) {
      setSpeechText(anniversaryLine(mascot));
      markEggFound(mascot === "sulong" ? "anniversary-0917" : "anniversary-0327");
    } else {
      const current = indexRef.current % messages.length;
      indexRef.current = current + 1;
      setSpeechText(messages[current]);
    }

    comboRef.current += 1;
    if (comboIdleTimerRef.current !== null) {
      window.clearTimeout(comboIdleTimerRef.current);
    }
    comboIdleTimerRef.current = window.setTimeout(() => {
      comboRef.current = 0;
    }, 6000);
    const comboLine = COMBO_LINES[mascot][comboRef.current] || "";
    setComboText(comboLine);
    if (comboLine && comboTimerRef.current !== null) {
      window.clearTimeout(comboTimerRef.current);
    }
    if (comboLine) {
      comboTimerRef.current = window.setTimeout(() => {
        setComboText("");
      }, 2200);
    }
    if (comboRef.current === 10) {
      markEggFound("ten-poke");
      emitFanBurst({
        palette: mascot === "pangbao" ? ["#9567c7", "#ffd166", "#ff4f9a"] : ["#ff4f9a", "#ffd166", "#52b788"],
        shape: "star",
        count: 24,
      });
      comboRef.current = 0;
    }

    setReacting(false);
    window.requestAnimationFrame(() => {
      setReacting(true);
    });

    buttonRef.current?.dispatchEvent(
      new CustomEvent("mascot:react", {
        bubbles: true,
        detail: { mascot },
      }),
    );

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setReacting(false);
    }, 1800);

    void playFanSound("cheer_pop");
    setActiveChatCue(mascot);
  };

  const meta = MASCOT_META[mascot];
  const srcSet = `${meta.smSrc} 240w, ${meta.fullSrc} 468w`;
  const canChat = Boolean(token.value && aiChatEnabled.value);

  return (
    <figure class={figureClass || undefined}>
      <button
        ref={buttonRef}
        type="button"
        class={`mascot-trigger${reacting ? " is-reacting" : ""}${comboText ? " is-combo" : ""}`}
        data-mascot={mascot}
        aria-label={`${meta.label}${canChat ? "，轻点互动" : ""}`}
        onClick={handleClick}
      >
        {isMascotAnniversary(mascot) ? (
          <span class="mascot-birthday-hat" aria-hidden="true">
            <svg viewBox="0 0 40 28" focusable="false">
              <path d="M6 24 17 4l4 9 5-4 8 15Z" fill="#ffd166" stroke="#291f29" stroke-width="2" stroke-linejoin="round" />
              <circle cx="17" cy="4" r="2.6" fill="#ff4f9a" stroke="#291f29" stroke-width="1.5" />
              <path d="M5 25h30" stroke="#291f29" stroke-width="2.5" stroke-linecap="round" />
            </svg>
          </span>
        ) : null}
        {comboText ? null : (
          <span
            class={`mascot-speech${reacting ? " is-visible" : ""}`}
            aria-live="polite"
          >
            {speechText}
          </span>
        )}
        {comboText ? (
          <span class="mascot-combo-bubble" aria-live="polite">
            {comboText}
          </span>
        ) : null}
        <span class="mascot-burst" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <img
          src={meta.smSrc}
          srcSet={srcSet}
          sizes={sizes}
          width={468}
          height={468}
          alt={meta.name}
          decoding="async"
        />
      </button>
    </figure>
  );
}
