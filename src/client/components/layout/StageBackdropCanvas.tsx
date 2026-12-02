import { useEffect, useRef } from "preact/hooks";
import { era } from "../../stores/era";
import { effectsEnabled, quietMode } from "../../stores/era";
import type { BurstKind } from "../../stores/ui";

interface StarParticle {
  x: number;
  y: number;
  size: number;
  alpha: number;
  phase: number;
  color: string;
}

interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  color: string;
  life: number;
  maxLife: number;
}

const BURST_COLORS: Record<BurstKind, string> = {
  sparkle: "#e8c988",
  confetti: "#f05a97",
  ticket: "#e8c988",
  leaf: "#5ac48a",
  coffee: "#c9a07a",
  volt: "#a682f5",
};

const MAX_DPR = 1.5;
const RESIZE_DEBOUNCE_MS = 150;
const RESIZE_HEIGHT_TOLERANCE = 120;

function paletteFor(currentEra: string): string[] {
  if (currentEra === "romanova") {
    return ["#e6a6b8", "#be3866", "#845c96"];
  }
  if (currentEra === "sanctuary") {
    return ["#d6c39a", "#7eb6ec", "#a596ec"];
  }
  if (currentEra === "starlight") {
    return ["#dec293", "#e87a9e", "#a494ec"];
  }
  return ["#c79a56", "#bf406c", "#6e5fa8"];
}

function createStar(width: number, height: number, colors: string[]): StarParticle {
  return {
    x: Math.random() * width,
    y: Math.random() * height,
    size: 0.7 + Math.random() * 1.8,
    alpha: 0.12 + Math.random() * 0.42,
    phase: Math.random() * Math.PI * 2,
    color: colors[Math.floor(Math.random() * colors.length)],
  };
}

function drawStar(context: CanvasRenderingContext2D, star: StarParticle): void {
  // 静态星尘：闪烁只由固定相位决定，不随帧变化。
  const twinkle = 0.55 + Math.sin(star.phase) * 0.45;
  context.globalAlpha = star.alpha * twinkle;
  context.fillStyle = star.color;
  context.beginPath();
  context.arc(star.x, star.y, star.size, 0, Math.PI * 2);
  context.fill();
  if (star.size > 1.9) {
    context.globalAlpha *= 0.42;
    context.fillRect(star.x - star.size * 2.2, star.y - 0.3, star.size * 4.4, 0.6);
    context.fillRect(star.x - 0.3, star.y - star.size * 2.2, 0.6, star.size * 4.4);
  }
}

function drawBurst(context: CanvasRenderingContext2D, burst: BurstParticle): void {
  const lifeAlpha = Math.max(0, 1 - burst.life / Math.max(1, burst.maxLife));
  if (lifeAlpha <= 0) {
    return;
  }
  context.globalAlpha = burst.alpha * lifeAlpha;
  context.fillStyle = burst.color;
  context.beginPath();
  context.arc(burst.x, burst.y, burst.size, 0, Math.PI * 2);
  context.fill();
  if (burst.size > 1.9) {
    context.globalAlpha *= 0.42;
    context.fillRect(burst.x - burst.size * 2.2, burst.y - 0.3, burst.size * 4.4, 0.6);
    context.fillRect(burst.x - 0.3, burst.y - burst.size * 2.2, 0.6, burst.size * 4.4);
  }
}

export function StageBackdropCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentEra = era.value;
  const animated = effectsEnabled.value && !quietMode.value;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === "undefined") {
      return undefined;
    }
    const context = canvas.getContext("2d");
    if (!context) {
      return undefined;
    }

    const reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduceMotion = reduceMotionQuery.matches;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let lastWidth = width;
    let lastHeight = height;
    let frame = 0;
    let running = false;
    let lastTime = 0;
    let resizeTimer = 0;
    const colors = paletteFor(currentEra);
    let stars: StarParticle[] = [];
    // 爆发粒子独立存放，生命周期结束后原地压缩清空，不做 filter 新数组分配。
    const bursts: BurstParticle[] = [];

    const drawStaticScene = () => {
      context.clearRect(0, 0, width, height);
      for (const star of stars) {
        drawStar(context, star);
      }
      context.globalAlpha = 1;
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const starCount = Math.min(34, Math.max(16, Math.round(width / 14)));
      stars = Array.from({ length: starCount }, () => createStar(width, height, colors));
      if (!running) {
        drawStaticScene();
      }
    };

    const stop = () => {
      running = false;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    };

    const drawFrame = (deltaMs: number) => {
      context.clearRect(0, 0, width, height);
      for (const star of stars) {
        drawStar(context, star);
      }
      const delta = Math.min(48, deltaMs) / 16.67;
      let alive = 0;
      for (const burst of bursts) {
        burst.life += deltaMs;
        if (burst.life >= burst.maxLife) {
          continue;
        }
        burst.x += burst.vx * delta;
        burst.y += burst.vy * delta;
        burst.vy += 0.012 * delta;
        drawBurst(context, burst);
        bursts[alive] = burst;
        alive += 1;
      }
      bursts.length = alive;
      context.globalAlpha = 1;
      if (bursts.length === 0) {
        // 所有爆发粒子结束：停掉 rAF，画布回到静态星尘。
        stop();
      }
    };

    const loop = (time: number) => {
      if (!running) {
        return;
      }
      const delta = lastTime ? time - lastTime : 16;
      lastTime = time;
      if (!document.body.classList.contains("is-playing")) {
        drawFrame(delta);
      }
      if (running) {
        frame = requestAnimationFrame(loop);
      }
    };

    const start = () => {
      if (running || reduceMotion || !animated) {
        return;
      }
      if (document.visibilityState === "hidden") {
        return;
      }
      running = true;
      lastTime = 0;
      frame = requestAnimationFrame(loop);
    };

    const handleResize = () => {
      if (resizeTimer) {
        window.clearTimeout(resizeTimer);
      }
      resizeTimer = window.setTimeout(() => {
        resizeTimer = 0;
        const nextWidth = window.innerWidth;
        const nextHeight = window.innerHeight;
        // 移动端地址栏收起只改变高度：120px 以内忽略，避免反复重建画布。
        if (nextWidth === lastWidth && Math.abs(nextHeight - lastHeight) <= RESIZE_HEIGHT_TOLERANCE) {
          return;
        }
        lastWidth = nextWidth;
        lastHeight = nextHeight;
        resize();
      }, RESIZE_DEBOUNCE_MS);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        stop();
        return;
      }
      if (bursts.length > 0) {
        start();
      } else {
        drawStaticScene();
      }
    };

    const handleReducedMotion = () => {
      reduceMotion = reduceMotionQuery.matches;
      if (reduceMotion) {
        bursts.length = 0;
        stop();
        drawStaticScene();
      }
    };

    const handleBurst = (event: Event) => {
      if (reduceMotion || !animated) {
        return;
      }
      const kind = ((event as CustomEvent<{ kind?: BurstKind }>).detail?.kind || "sparkle") as BurstKind;
      const color = BURST_COLORS[kind] || colors[0];
      const originX = width / 2;
      const originY = height * 0.52;
      const count = 22;
      for (let index = 0; index < count; index += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 0.5 + Math.random() * 2.4;
        bursts.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.5,
          size: 1 + Math.random() * 2.4,
          alpha: 0.55 + Math.random() * 0.4,
          color: index % 3 === 0 ? colors[1] : color,
          life: 0,
          maxLife: 620 + Math.random() * 420,
        });
      }
      if (!running) {
        lastTime = 0;
        start();
      }
    };

    resize();
    window.addEventListener("resize", handleResize);
    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("starlight:burst", handleBurst);
    reduceMotionQuery.addEventListener?.("change", handleReducedMotion);

    return () => {
      stop();
      if (resizeTimer) {
        window.clearTimeout(resizeTimer);
      }
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("visibilitychange", handleVisibility);
      document.removeEventListener("starlight:burst", handleBurst);
      reduceMotionQuery.removeEventListener?.("change", handleReducedMotion);
    };
  }, [currentEra, animated]);

  return <canvas ref={canvasRef} class="stage-particles" aria-hidden="true" />;
}
