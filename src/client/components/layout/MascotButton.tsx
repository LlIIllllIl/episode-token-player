import { useEffect, useRef, useState } from "preact/hooks";
import { aiChatEnabled } from "../../stores/auth";
import { token } from "../../stores/api";
import { openChat } from "../../stores/chat";
import type { MascotId } from "../../types";

const MASCOT_MESSAGES: Record<MascotId, readonly string[]> = {
  sulong: ["汪老师陪你看", "十万伏特充电中", "找到好片啦", "叶子真香"],
  pangbao: ["胖宝陪你看", "圣所放映中", "黎明前再看一集", "坐好啦"],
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
  const [speechText, setSpeechText] = useState<string>("");
  const [reacting, setReacting] = useState<boolean>(false);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleClick = () => {
    const messages = MASCOT_MESSAGES[mascot];
    const current = indexRef.current % messages.length;
    indexRef.current = current + 1;
    setSpeechText(messages[current]);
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

    if (token.value && aiChatEnabled.value) {
      openChat(mascot, Boolean(token.value));
    }
  };

  const meta = MASCOT_META[mascot];
  const srcSet = `${meta.smSrc} 240w, ${meta.fullSrc} 468w`;

  return (
    <figure class={figureClass || undefined}>
      <button
        ref={buttonRef}
        type="button"
        class={`mascot-trigger${reacting ? " is-reacting" : ""}`}
        data-mascot={mascot}
        aria-label={`${meta.label}${aiChatEnabled.value && token.value ? "，打开AI对话" : ""}`}
        onClick={handleClick}
      >
        <span
          class={`mascot-speech${reacting ? " is-visible" : ""}`}
          aria-live="polite"
        >
          {speechText}
        </span>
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
