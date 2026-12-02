import { useEffect, useRef } from "preact/hooks";
import { era } from "../../stores/era";
import { effectsEnabled, quietMode } from "../../stores/era";
import type { BurstKind } from "../../stores/ui";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  drift: number;
  color: string;
  life: number;
  maxLife: number;
  burst: boolean;
}

const BURST_COLORS: Record<BurstKind, string> = {
  sparkle: "#e8c988",
  confetti: "#f05a97",
  ticket: "#e8c988",
  leaf: "#5ac48a",
  coffee: "#c9a07a",
  volt: "#a682f5",
};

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

function createAmbientParticle(width: number, height: number, colors: string[]): Particle {
  return {
    x: Math.random() * width,
    y: Math.random() * height,
    vx: (Math.random() - 0.5) * 0.08,
    vy: -0.04 - Math.random() * 0.1,
    size: 0.7 + Math.random() * 1.8,
    alpha: 0.12 + Math.random() * 0.42,
    phase: Math.random() * Math.PI * 2,
    drift: 0.004 + Math.random() * 0.012,
    color: colors[Math.floor(Math.random() * colors.length)],
    life: 0,
    maxLife: 0,
    burst: false,
  };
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
    let frame = 0;
    let running = false;
    let lastTime = 0;
    const colors = paletteFor(currentEra);
    const particleCount = Math.min(34, Math.max(16, Math.round(width / 14)));
    let particles: Particle[] = Array.from(
      { length: particleCount },
      () => createAmbientParticle(width, height, colors),
    );

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      particles = Array.from(
        { length: particleCount },
        () => createAmbientParticle(width, height, colors),
      );
      draw(0);
    };

    const drawParticle = (particle: Particle) => {
      const lifeAlpha = particle.burst
        ? Math.max(0, 1 - particle.life / Math.max(1, particle.maxLife))
        : 1;
      if (lifeAlpha <= 0) {
        return;
      }
      const twinkle = particle.burst
        ? 1
        : 0.55 + Math.sin(particle.phase + particle.life * particle.drift) * 0.45;
      context.globalAlpha = particle.alpha * twinkle * lifeAlpha;
      context.fillStyle = particle.color;
      context.beginPath();
      context.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
      context.fill();
      if (particle.size > 1.9) {
        context.globalAlpha *= 0.42;
        context.fillRect(particle.x - particle.size * 2.2, particle.y - 0.3, particle.size * 4.4, 0.6);
        context.fillRect(particle.x - 0.3, particle.y - particle.size * 2.2, 0.6, particle.size * 4.4);
      }
    };

    const draw = (deltaMs: number) => {
      context.clearRect(0, 0, width, height);
      const delta = Math.min(48, deltaMs) / 16.67;
      for (const particle of particles) {
        particle.life += deltaMs;
        if (particle.burst) {
          particle.x += particle.vx * delta;
          particle.y += particle.vy * delta;
          particle.vy += 0.012 * delta;
        } else {
          particle.x += particle.vx * delta;
          particle.y += particle.vy * delta;
          if (particle.y < -12) {
            particle.y = height + 8;
            particle.x = Math.random() * width;
          }
          if (particle.x < -12) {
            particle.x = width + 8;
          } else if (particle.x > width + 12) {
            particle.x = -8;
          }
        }
        drawParticle(particle);
      }
      particles = particles.filter(
        (particle) => !particle.burst || particle.life < particle.maxLife,
      );
      context.globalAlpha = 1;
    };

    const loop = (time: number) => {
      if (!running) {
        return;
      }
      const delta = lastTime ? time - lastTime : 16;
      lastTime = time;
      if (!document.body.classList.contains("is-playing")) {
        draw(delta);
      }
      frame = requestAnimationFrame(loop);
    };

    const start = () => {
      if (running || reduceMotion || !animated) {
        draw(0);
        return;
      }
      if (document.visibilityState === "hidden") {
        return;
      }
      running = true;
      lastTime = 0;
      frame = requestAnimationFrame(loop);
    };

    const stop = () => {
      running = false;
      cancelAnimationFrame(frame);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        stop();
      } else {
        start();
      }
    };

    const handleReducedMotion = () => {
      reduceMotion = reduceMotionQuery.matches;
      if (reduceMotion) {
        stop();
        draw(0);
      } else {
        start();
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
        particles.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.5,
          size: 1 + Math.random() * 2.4,
          alpha: 0.55 + Math.random() * 0.4,
          phase: 0,
          drift: 0,
          color: index % 3 === 0 ? colors[1] : color,
          life: 0,
          maxLife: 620 + Math.random() * 420,
          burst: true,
        });
      }
      start();
    };

    resize();
    start();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("starlight:burst", handleBurst);
    reduceMotionQuery.addEventListener?.("change", handleReducedMotion);

    return () => {
      stop();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", handleVisibility);
      document.removeEventListener("starlight:burst", handleBurst);
      reduceMotionQuery.removeEventListener?.("change", handleReducedMotion);
    };
  }, [currentEra, animated]);

  return <canvas ref={canvasRef} class="stage-particles" aria-hidden="true" />;
}
