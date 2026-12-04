import { useEffect, useRef, useState } from "preact/hooks";
import { THEATER_LINES } from "../../config/fanContent";
import { DEFAULT_IDOLS } from "../../config/idols";
import { vibrate } from "../../services/haptics";
import { dispatchBurst } from "../../stores/ui";
import { idols } from "../../stores/idols";
import type { IdolProfile } from "../../types";

interface BubbleState {
  idolId: string;
  text: string;
}

function greetingFor(idol: IdolProfile): string {
  if (idol.id === "sulong") {
    return THEATER_LINES.sulong[Math.floor(Math.random() * THEATER_LINES.sulong.length)];
  }
  if (idol.id === "pangbao") {
    return THEATER_LINES.pangbao[Math.floor(Math.random() * THEATER_LINES.pangbao.length)];
  }
  return `${idol.mascotName}：今晚也一起把剧情看到发光。`;
}

export function StageHero() {
  const enabled = idols.value.filter((idol) => idol.enabled);
  const mascots = (enabled.length > 0 ? enabled : DEFAULT_IDOLS).slice(0, 2);
  const [bubble, setBubble] = useState<BubbleState | null>(null);
  const bubbleTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const pressTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const longPressedRef = useRef(false);

  useEffect(() => () => {
    if (bubbleTimerRef.current) {
      globalThis.clearTimeout(bubbleTimerRef.current);
    }
    if (pressTimerRef.current) {
      globalThis.clearTimeout(pressTimerRef.current);
    }
  }, []);

  const showBubble = (idolId: string, text: string, durationMs = 4200) => {
    if (bubbleTimerRef.current) {
      globalThis.clearTimeout(bubbleTimerRef.current);
    }
    setBubble({ idolId, text });
    bubbleTimerRef.current = globalThis.setTimeout(() => {
      setBubble(null);
    }, durationMs);
  };

  const handlePointerDown = (idol: IdolProfile) => {
    longPressedRef.current = false;
    if (pressTimerRef.current) {
      globalThis.clearTimeout(pressTimerRef.current);
    }
    pressTimerRef.current = globalThis.setTimeout(() => {
      pressTimerRef.current = null;
      longPressedRef.current = true;
      vibrate("heartbeat");
      dispatchBurst("sparkle");
      showBubble(idol.id, "0917 × 0327，双宝的暗号被你发现啦。", 5200);
    }, 650);
  };

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      globalThis.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handleMascotClick = (idol: IdolProfile) => {
    if (longPressedRef.current) {
      longPressedRef.current = false;
      return;
    }
    vibrate("tap");
    showBubble(idol.id, greetingFor(idol));
  };

  return (
    <section class="stage-hero starlight-card" aria-labelledby="stage-hero-title">

      <header class="stage-hero-head">
        <p class="eyebrow stage-hero-eyebrow">ROMANOVA × SANCTUARY · LIVE</p>
        <h1 id="stage-hero-title" class="type-hero stage-hero-title">忙忙碌碌寻宝藏</h1>
        <p class="stage-hero-sub">今晚的剧情，双宝陪你把宝藏挖到发光。</p>
      </header>

      <div class="stage-hero-cast">
        {mascots.map((idol) => (
          <figure
            key={idol.id}
            class={`hero-mascot${bubble?.idolId === idol.id ? " has-bubble" : ""}`}
            style={{ "--idol-glow": idol.theme.accentColor } as Record<string, string>}
          >
            <button
              type="button"
              class="mascot-hit"
              aria-label={`和${idol.mascotName}打招呼，轻点互动，长按有惊喜`}
              onPointerDown={() => handlePointerDown(idol)}
              onPointerUp={clearPressTimer}
              onPointerCancel={clearPressTimer}
              onPointerLeave={clearPressTimer}
              onClick={() => handleMascotClick(idol)}
            >
              <span class="mascot-medallion is-idle">
                <img
                  src={idol.mascotAvatarUrl}
                  alt={`${idol.mascotName}徽章`}
                  loading="eager"
                  decoding="async"
                  draggable={false}
                />
              </span>
            </button>
            <figcaption>
              <strong>{idol.mascotName}</strong>
              <span>{idol.theme.badgeText}</span>
            </figcaption>
          </figure>
        ))}
      </div>

      {bubble ? (
        <p
          class="hero-bubble"
          role="status"
          aria-live="polite"
          style={{
            "--idol-glow": mascots.find((idol) => idol.id === bubble.idolId)?.theme.accentColor || "var(--accent-foil)",
          } as Record<string, string>}
        >
          {bubble.text}
        </p>
      ) : null}
    </section>
  );
}
