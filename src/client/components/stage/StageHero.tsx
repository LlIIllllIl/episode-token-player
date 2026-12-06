import { useEffect, useRef, useState } from "preact/hooks";
import { MessageCircleHeart, Sparkles } from "lucide-preact";
import { DEFAULT_IDOLS } from "../../config/idols";
import { vibrate } from "../../services/haptics";
import { sound } from "../../services/soundEngine";
import { readRaw, writeRaw } from "../../services/storage";
import { aiChatEnabled } from "../../stores/auth";
import { openChatSheet } from "../../stores/chat";
import { idols } from "../../stores/idols";
import { dispatchBurst } from "../../stores/ui";
import type { IdolProfile } from "../../types";

type StandeeScene = "studio" | "gingham" | "nightlamp";

const SCENE_STORAGE_KEY = "etp-standee-scene-v4";

const SCENES: ReadonlyArray<{ id: StandeeScene; label: string }> = [
  { id: "studio", label: "星光展台" },
  { id: "gingham", label: "手账格纹" },
  { id: "nightlamp", label: "圣所夜灯" },
];

const STANDEE_LINES = {
  sulong: [
    "这一集的高能在第 17 分钟，别眨眼。",
    "看到这里要不要先深呼吸一下？嫩叶递给你。",
    "罗曼城的彩蛋，通常藏在最后三秒。",
    "哭吧，纸巾管够，今晚十万伏特为你充能！",
    "企划馆盲盒里藏着我的闪卡，去撕一袋试试手气？",
    "长按立牌就可以直接拉我进小窗热聊哦！",
  ],
  pangbao: [
    "别急，好故事要慢慢入味。",
    "熬到这个点辛苦啦，Miracle 咖啡已经续上。",
    "圣所的灯，永远不会为你熄灭。",
    "这段配乐值得戴上耳机再听一遍。",
    "去企划馆摇一摇盲袋，说不定能开出隐藏款！",
    "长按立牌就能开启专属 AI 小剧场喔。",
  ],
  dual: [
    "0917 × 0327 合体彩蛋触发！今晚陪你看到圣所天亮！",
    "粉色灯海与紫色星海都为你点亮，好运十万伏特满格！",
    "高能名场面预警，纸巾和热咖啡都为你备好啦~",
    "片尾曲别跳过，彩蛋常常藏在最后一秒。",
    "这段高能必须打孔存票根，今晚再陪你看一集！",
  ],
} as const;

interface BubbleState {
  idolId: string;
  text: string;
}

function readInitialScene(): StandeeScene {
  const saved = readRaw(SCENE_STORAGE_KEY);
  return saved === "gingham" || saved === "nightlamp" ? saved : "studio";
}

function pickLine(bucket: readonly string[], cursor: number): string {
  return bucket[cursor % bucket.length] || bucket[0] || "";
}

export function StageHero() {
  const enabled = idols.value.filter((idol) => idol.enabled);
  const mascots = (enabled.length > 0 ? enabled : DEFAULT_IDOLS).slice(0, 2);
  const aiReady = aiChatEnabled.value;

  const [scene, setScene] = useState<StandeeScene>(readInitialScene);
  const [wobbleId, setWobbleId] = useState<string>("");
  const [duoParty, setDuoParty] = useState(false);
  const [bubble, setBubble] = useState<BubbleState>(() => ({
    idolId: "duo",
    text: aiReady
      ? "轻戳立牌听我们拌嘴，长按直呼 AI 小窗聊~"
      : "轻戳立牌听我们拌嘴，连戳 5 下有合体彩蛋~",
  }));

  const tapCountRef = useRef(0);
  const pressTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const partyTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const longPressedRef = useRef(false);
  const heroRef = useRef<HTMLElement | null>(null);

  useEffect(() => () => {
    if (pressTimerRef.current) {
      globalThis.clearTimeout(pressTimerRef.current);
    }
    if (partyTimerRef.current) {
      globalThis.clearTimeout(partyTimerRef.current);
    }
  }, []);

  const cycleScene = () => {
    const idx = SCENES.findIndex((item) => item.id === scene);
    const next = SCENES[(idx + 1) % SCENES.length].id;
    setScene(next);
    writeRaw(SCENE_STORAGE_KEY, next);
    vibrate("tap");
    sound.pop();
  };

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      globalThis.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handlePointerDown = (idol: IdolProfile) => {
    longPressedRef.current = false;
    clearPressTimer();
    pressTimerRef.current = globalThis.setTimeout(() => {
      pressTimerRef.current = null;
      longPressedRef.current = true;
      vibrate("heartbeat");
      sound.chime();
      dispatchBurst("sparkle");
      if (aiChatEnabled.value) {
        openChatSheet({
          persona: idol.id === "pangbao" ? "pangbao" : "sulong",
          mode: "single",
        });
      } else {
        setBubble({
          idolId: idol.id,
          text: "0917 × 0327，双宝的暗号被你发现啦。",
        });
      }
    }, 560);
  };

  const handleMascotClick = (idol: IdolProfile) => {
    if (longPressedRef.current) {
      longPressedRef.current = false;
      return;
    }
    tapCountRef.current += 1;
    const count = tapCountRef.current;

    setWobbleId("");
    window.requestAnimationFrame(() => setWobbleId(idol.id));

    if (count % 5 === 0) {
      setDuoParty(true);
      if (partyTimerRef.current) {
        globalThis.clearTimeout(partyTimerRef.current);
      }
      partyTimerRef.current = globalThis.setTimeout(() => setDuoParty(false), 680);
      vibrate("success");
      sound.ticket();
      dispatchBurst("confetti");
      setBubble({
        idolId: "duo",
        text: pickLine(STANDEE_LINES.dual, Math.floor(count / 5) - 1),
      });
      return;
    }

    vibrate("tap");
    sound.pop();
    dispatchBurst("sparkle");
    const bucket = idol.id === "pangbao"
      ? STANDEE_LINES.pangbao
      : idol.id === "sulong"
        ? STANDEE_LINES.sulong
        : ["今晚也一起把剧情看到发光。"];
    setBubble({
      idolId: idol.id,
      text: pickLine(bucket, count - 1),
    });
  };

  const handleHeroMove = (event: PointerEvent) => {
    const el = heroRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    el.style.setProperty("--sheen-x", `${(ratio * 100).toFixed(1)}%`);
  };

  const handleSlabMove = (event: PointerEvent) => {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) {
      return;
    }
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const ry = ((x - 0.5) * 14).toFixed(2);
    const rx = ((0.5 - y) * 12).toFixed(2);
    target.style.setProperty("--slab-rx", `${rx}deg`);
    target.style.setProperty("--slab-ry", `${ry}deg`);
  };

  const handleSlabLeave = (event: PointerEvent) => {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) {
      return;
    }
    target.style.setProperty("--slab-rx", "0deg");
    target.style.setProperty("--slab-ry", "0deg");
  };

  const activeSceneLabel = SCENES.find((item) => item.id === scene)?.label || "星光展台";
  const bubbleColor = mascots.find((idol) => idol.id === bubble.idolId)?.theme.accentColor
    || "var(--accent-foil)";

  return (
    <section
      ref={heroRef}
      class={`stage-hero starlight-card is-scene-${scene}${duoParty ? " is-party" : ""}`}
      aria-labelledby="stage-hero-title"
      onPointerMove={handleHeroMove}
    >
      <div class="stage-hero-top">
        <header class="stage-hero-head">
          <p class="eyebrow stage-hero-eyebrow">ROMANOVA × SANCTUARY</p>
          <h1 id="stage-hero-title" class="type-hero stage-hero-title">忙忙碌碌寻宝藏</h1>
        </header>

        <button
          type="button"
          class="standee-scene-btn"
          aria-label={`切换立牌陈列微场景，当前：${activeSceneLabel}`}
          onClick={cycleScene}
        >
          <Sparkles size={12} strokeWidth={1.9} aria-hidden="true" />
          <span>{activeSceneLabel}</span>
        </button>
      </div>

      <div class="stage-hero-cast" role="group" aria-label="素龙与胖宝亚克力互动立牌">
        {mascots.map((idol) => {
          const wobbling = wobbleId === idol.id || duoParty;
          const active = bubble.idolId === idol.id;
          return (
            <figure
              key={idol.id}
              class={`hero-mascot${active ? " has-bubble" : ""}${wobbling ? " is-wobble" : ""}`}
              style={{ "--idol-glow": idol.theme.accentColor } as Record<string, string>}
            >
              <button
                type="button"
                class="mascot-hit standee-figure"
                aria-label={`和${idol.mascotName}立牌互动，轻点摇晃拌嘴，长按${aiReady ? "召唤 AI 对话" : "触发双宝暗号"}`}
                onPointerDown={() => handlePointerDown(idol)}
                onPointerUp={clearPressTimer}
                onPointerCancel={clearPressTimer}
                onPointerMove={handleSlabMove}
                onPointerLeave={(event) => {
                  clearPressTimer();
                  handleSlabLeave(event);
                }}
                onClick={() => handleMascotClick(idol)}
              >
                <span class="standee-acrylic-slab">
                  <span class="standee-acrylic-sheen" aria-hidden="true" />
                  <img
                    class="mascot-acrylic-cutout standee-art"
                    src={idol.mascotAvatarUrl}
                    alt=""
                    loading="eager"
                    decoding="async"
                    draggable={false}
                  />
                </span>
                <span class="standee-pedestal">
                  <span class="standee-slot" aria-hidden="true" />
                  <span class="standee-pedestal-copy">
                    <strong>{idol.mascotName}</strong>
                    <small class="numeric">{idol.theme.badgeText}</small>
                  </span>
                </span>
              </button>
            </figure>
          );
        })}
      </div>

      <div
        class="hero-bubble standee-bubble"
        role="status"
        aria-live="polite"
        style={{ "--idol-glow": bubbleColor } as Record<string, string>}
      >
        <p class="standee-bubble-text">{bubble.text}</p>
        {aiReady ? (
          <button
            type="button"
            class="standee-chat-trigger"
            aria-label="打开双宝 AI 陪聊"
            onClick={() => openChatSheet({ mode: "dual_theater" })}
          >
            <MessageCircleHeart size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </section>
  );
}
