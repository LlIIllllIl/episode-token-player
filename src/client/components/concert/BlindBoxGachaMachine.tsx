import { useEffect, useRef, useState } from "preact/hooks";
import { RotateCw, Scissors, Sparkles } from "lucide-preact";
import {
  drawBlindBox,
  gachaCollectedCount,
  gachaDrawing,
  gachaTotalCount,
  gachaTotalOwnedCount,
  lastDrawCount,
  lastDrawWasNew,
  lastDrawnCard,
} from "../../stores/concert";
import { vibrate } from "../../services/haptics";
import { sound } from "../../services/soundEngine";
import { Button } from "../primitives/Button";
import { PhotocardArtwork } from "./PhotocardArtwork";

export function BlindBoxGachaMachine() {
  const drawing = gachaDrawing.value;
  const drawn = lastDrawnCard.value;
  const wasNew = lastDrawWasNew.value;
  const drawCount = lastDrawCount.value;
  const collected = gachaCollectedCount.value;
  const totalOwned = gachaTotalOwnedCount.value;

  const [tearProgress, setTearProgress] = useState(0);
  const [tearing, setTearing] = useState(false);
  const [showBack, setShowBack] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) {
      globalThis.clearTimeout(timerRef.current);
    }
  }, []);

  const triggerDraw = () => {
    if (gachaDrawing.value) {
      return;
    }
    setShowBack(false);
    gachaDrawing.value = true;
    setTearProgress(100);
    vibrate("tap");
    sound.pop();

    timerRef.current = globalThis.setTimeout(() => {
      timerRef.current = null;
      drawBlindBox();
      gachaDrawing.value = false;
      setTearProgress(0);
    }, 460);
  };

  const resetToPouch = () => {
    setShowBack(false);
    setTearProgress(0);
    lastDrawnCard.value = null;
  };

  const updateTearFromClientX = (clientX: number) => {
    const track = trackRef.current;
    if (!track) {
      return 0;
    }
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) {
      return 0;
    }
    const pct = Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100));
    setTearProgress(pct);
    return pct;
  };

  const handleTearDown = (event: PointerEvent) => {
    if (drawing) {
      return;
    }
    setTearing(true);
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      // 合成事件可能不支持 capture。
    }
    updateTearFromClientX(event.clientX);
  };

  const handleTearMove = (event: PointerEvent) => {
    if (!tearing || drawing) {
      return;
    }
    const pct = updateTearFromClientX(event.clientX);
    if (pct >= 76) {
      setTearing(false);
      triggerDraw();
    }
  };

  const handleTearEnd = () => {
    if (!tearing) {
      return;
    }
    setTearing(false);
    if (tearProgress >= 68) {
      triggerDraw();
    } else {
      setTearProgress(0);
    }
  };

  return (
    <section class="concert-module gacha-module" aria-labelledby="gacha-title">
      <div class="section-head">
        <h2 id="gacha-title">双担盲盒抽卡机</h2>
        <span class="state-chip numeric">
          图鉴 {collected}/{gachaTotalCount}
          {totalOwned > collected ? ` · 共 ${totalOwned} 张` : ""}
        </span>
      </div>

      {drawn && !drawing ? (
        <div class="gacha-reveal-stage">
          <div class="gacha-reveal-banner">
            <span class={`gacha-new-badge${wasNew ? " is-new" : " is-dup"}`}>
              <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
              {wasNew ? "NEW! 首次收录" : `重复获得 · 持有 ×${Math.max(2, drawCount)}`}
            </span>
            <button
              type="button"
              class="gacha-flip-btn"
              onClick={() => {
                setShowBack((current) => !current);
                vibrate("tap");
              }}
            >
              <RotateCw size={14} strokeWidth={1.8} aria-hidden="true" />
              {showBack ? "看卡面" : "看卡背寄语"}
            </button>
          </div>

          <div class="gacha-revealed-card">
            <PhotocardArtwork card={drawn} size="full" flipped={showBack} />
          </div>

          <p class="gacha-reveal-hint">手指在卡面滑动，查看 3D 镭射炫彩反光</p>

          <div class="gacha-reveal-actions">
            <Button variant="ghost" onClick={resetToPouch}>
              收进卡册
            </Button>
            <Button variant="foil" onClick={triggerDraw}>
              <Sparkles size={15} strokeWidth={1.8} aria-hidden="true" />
              再拆一袋
            </Button>
          </div>
        </div>
      ) : (
        <div class="gacha-pouch-stage">
          <div
            class={`gacha-foil-pouch${drawing ? " is-shaking" : ""}${tearProgress > 12 ? " is-tearing" : ""}`}
            style={{ "--tear-pct": `${tearProgress.toFixed(1)}%` } as Record<string, string>}
          >
            <div class="gacha-pouch-crimp is-top" aria-hidden="true" />

            <div
              ref={trackRef}
              class="gacha-tear-strip"
              role="slider"
              tabIndex={0}
              aria-label="向右滑动撕开盲盒封口"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(tearProgress)}
              onPointerDown={handleTearDown}
              onPointerMove={handleTearMove}
              onPointerUp={handleTearEnd}
              onPointerCancel={handleTearEnd}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " " || event.key === "ArrowRight") {
                  event.preventDefault();
                  triggerDraw();
                }
              }}
            >
              <span class="gacha-tear-fill" aria-hidden="true" />
              <span class="gacha-tear-knob" aria-hidden="true">
                <Scissors size={14} strokeWidth={2} />
              </span>
              <span class="gacha-tear-label">
                {drawing ? "正在拆封盲袋…" : "向右滑动撕开盲袋"}
              </span>
            </div>

            <div class="gacha-pouch-body">
              <span class="gacha-pouch-series numeric">SERIES 01–02 · {gachaTotalCount} CARDS</span>
              <strong class="gacha-pouch-title">双宝镭射小卡盲袋</strong>

              <div class="gacha-pouch-mascots" aria-hidden="true">
                <img
                  class="mascot-acrylic-cutout"
                  src="/assets/img/decor/sulong-mascot-v3-sm.webp"
                  alt=""
                  width={76}
                  height={76}
                  decoding="async"
                  draggable={false}
                />
                <span class="gacha-pouch-x">×</span>
                <img
                  class="mascot-acrylic-cutout"
                  src="/assets/img/decor/pangbao-mascot-v4-sm.webp"
                  alt=""
                  width={76}
                  height={76}
                  decoding="async"
                  draggable={false}
                />
              </div>

              <div class="gacha-odds-row" aria-label="盲盒掉率说明">
                <span>常规 65%</span>
                <span>闪卡 25%</span>
                <span class="is-secret">隐藏 10%</span>
              </div>
            </div>

            <div class="gacha-pouch-crimp is-bottom" aria-hidden="true" />
          </div>

          <Button
            variant="foil"
            block
            loading={drawing}
            class="gacha-draw-btn"
            onClick={triggerDraw}
          >
            <Sparkles size={16} strokeWidth={1.8} aria-hidden="true" />
            {drawing ? "摇晃拆袋中…" : "摇一摇 · 拆一袋盲盒"}
          </Button>
        </div>
      )}
    </section>
  );
}
