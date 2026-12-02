import { effect, signal, type ReadonlySignal } from "@preact/signals";
import type { MediaPlayerElement, PlaybackPhase } from "../types";

const SCENE_COLORS = ["#ff66ab", "#9f75e0", "#f5b942", "#f472b6"];
const FADE_DURATION = 180;

interface Particle {
  x: number;
  y: number;
  size: number;
  speedX: number;
  speedY: number;
  rotation: number;
  rotationSpeed: number;
  alpha: number;
  color: string;
  shape: number;
  life: number;
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function createAmbientParticle(width: number, height: number): Particle {
  return {
    x: randomBetween(0, width), y: randomBetween(0, height),
    size: randomBetween(2, 5),
    speedX: randomBetween(-0.08, 0.08), speedY: randomBetween(-0.18, -0.05),
    rotation: randomBetween(0, Math.PI * 2), rotationSpeed: randomBetween(-0.004, 0.004),
    alpha: randomBetween(0.12, 0.28),
    color: SCENE_COLORS[Math.floor(Math.random() * SCENE_COLORS.length)],
    shape: Math.floor(Math.random() * 3), life: Infinity,
  };
}

function createBurstParticle(x: number, y: number, color: string): Particle {
  const angle = randomBetween(-Math.PI, 0);
  const speed = randomBetween(1.4, 3.2);
  return {
    x, y, color, size: randomBetween(3, 7),
    speedX: Math.cos(angle) * speed, speedY: Math.sin(angle) * speed - 0.6,
    rotation: randomBetween(0, Math.PI * 2), rotationSpeed: randomBetween(-0.08, 0.08),
    alpha: 0.9, shape: Math.floor(Math.random() * 3), life: 52,
  };
}

const FAN_BURST_SHAPES: Record<string, number> = {
  star: 0,
  leaf: 1,
  spark: 2,
  confetti: 3,
};

function createFanBurstParticle(
  x: number,
  y: number,
  color: string,
  shape: number,
): Particle {
  const angle = randomBetween(-Math.PI * 0.9, -Math.PI * 0.1);
  const speed = randomBetween(1.8, 4.6);
  return {
    x, y, color, size: randomBetween(2.5, 6.5),
    speedX: Math.cos(angle) * speed, speedY: Math.sin(angle) * speed - 0.4,
    rotation: randomBetween(0, Math.PI * 2), rotationSpeed: randomBetween(-0.12, 0.12),
    alpha: 0.95, shape, life: 58,
  };
}

function drawParticle(context: CanvasRenderingContext2D, particle: Particle): void {
  const { x, y, size, rotation, alpha, color, shape } = particle;
  context.save();
  context.translate(x, y);
  context.rotate(rotation);
  context.globalAlpha = Math.max(0, alpha);
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = Math.max(1, size * 0.28);
  context.lineCap = "round";
  if (shape === 0) {
    context.beginPath();
    context.moveTo(-size, 0);
    context.lineTo(size, 0);
    context.moveTo(0, -size);
    context.lineTo(0, size);
    context.stroke();
  } else if (shape === 1) {
    context.fillRect(-size * 0.8, -size * 0.2, size * 1.6, size * 0.4);
  } else if (shape === 2) {
    context.beginPath();
    context.moveTo(0, -size);
    context.lineTo(size * 0.7, 0);
    context.lineTo(0, size);
    context.lineTo(-size * 0.7, 0);
    context.closePath();
    context.stroke();
  } else {
    context.fillRect(-size * 0.7, -size * 0.35, size * 1.4, size * 0.7);
  }
  context.restore();
}

export function mountSceneEffects(
  canvas: HTMLCanvasElement,
  shell: HTMLElement,
  state: {
    chatOpen: ReadonlySignal<boolean>;
    playbackPhase: ReadonlySignal<PlaybackPhase>;
    mediaPlayer: ReadonlySignal<MediaPlayerElement | null>;
  },
): () => void {
  const context = canvas.getContext("2d", { alpha: true });
  if (!context) {
    return () => {};
  }
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const coarsePointer = window.matchMedia("(pointer: coarse)");
  const actualPlaying = signal(false);
  const particles: Particle[] = [];
  const pointer = { currentX: 0, currentY: 0, targetX: 0, targetY: 0 };
  let width = 0;
  let height = 0;
  let animationFrame = 0;
  let clearTimer = 0;
  let previousTime = 0;
  let covered = false;

  const clearCanvas = () => context.clearRect(0, 0, width, height);
  const resetPointer = () => {
    pointer.currentX = pointer.currentY = pointer.targetX = pointer.targetY = 0;
    shell.style.setProperty("--scene-x", "0px");
    shell.style.setProperty("--scene-y", "0px");
  };

  function drawScene(time = 0): void {
    animationFrame = 0;
    if (covered || document.hidden) {
      return;
    }
    const speedScale = Math.min((previousTime ? time - previousTime : 16.67) / 16.67, 2);
    previousTime = time;
    clearCanvas();
    if (!reducedMotion.matches) {
      if (!coarsePointer.matches) {
        pointer.currentX += (pointer.targetX - pointer.currentX) * 0.065;
        pointer.currentY += (pointer.targetY - pointer.currentY) * 0.065;
        shell.style.setProperty("--scene-x", `${pointer.currentX.toFixed(2)}px`);
        shell.style.setProperty("--scene-y", `${pointer.currentY.toFixed(2)}px`);
      }
      for (const particle of particles) {
        particle.x += particle.speedX * speedScale;
        particle.y += particle.speedY * speedScale;
        particle.rotation += particle.rotationSpeed * speedScale;
        if (Number.isFinite(particle.life)) {
          particle.life -= speedScale;
          particle.speedY += 0.035 * speedScale;
          particle.alpha = Math.min(0.9, particle.life / 24);
        } else {
          if (particle.y < -12) {
            particle.y = height + 12;
            particle.x = randomBetween(0, width);
          }
          if (particle.x < -12) particle.x = width + 12;
          else if (particle.x > width + 12) particle.x = -12;
        }
      }
      for (let index = particles.length - 1; index >= 0; index -= 1) {
        if (particles[index].life <= 0) particles.splice(index, 1);
      }
    }
    particles.forEach((particle) => drawParticle(context!, particle));
    if (!reducedMotion.matches) {
      animationFrame = window.requestAnimationFrame(drawScene);
    }
  }

  function syncAnimation(): void {
    window.cancelAnimationFrame(animationFrame);
    window.clearTimeout(clearTimer);
    animationFrame = clearTimer = 0;
    previousTime = 0;
    if (coarsePointer.matches || reducedMotion.matches) resetPointer();
    if (covered || document.hidden) {
      canvas.style.opacity = "0";
      // 用合成层淡出最后一帧，不为清屏继续运行全屏 Canvas rAF。
      if (reducedMotion.matches || document.hidden) clearCanvas();
      else clearTimer = window.setTimeout(clearCanvas, FADE_DURATION);
      return;
    }
    clearCanvas();
    canvas.style.opacity = "1";
    if (reducedMotion.matches) drawScene();
    else animationFrame = window.requestAnimationFrame(drawScene);
  }

  function resizeCanvas(): void {
    width = window.innerWidth;
    height = window.innerHeight;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, coarsePointer.matches ? 1 : 2);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    context!.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    const count = coarsePointer.matches ? 10 : Math.min(38, Math.max(18, Math.round(width * height / 42000)));
    particles.length = 0;
    for (let index = 0; index < count; index += 1) particles.push(createAmbientParticle(width, height));
    syncAnimation();
  }

  function handlePointerMove(event: PointerEvent): void {
    if (covered || coarsePointer.matches || reducedMotion.matches) return;
    pointer.targetX = (event.clientX / width - 0.5) * 14;
    pointer.targetY = (event.clientY / height - 0.5) * 10;
  }

  function handleMascotReaction(event: Event): void {
    if (covered || document.hidden || reducedMotion.matches) return;
    const button = event.target instanceof Element ? event.target.closest("[data-mascot]") : null;
    if (!button) return;
    const bounds = button.getBoundingClientRect();
    const color = (event as CustomEvent).detail?.mascot === "pangbao" ? SCENE_COLORS[1] : SCENE_COLORS[0];
    // 限制连续点击的瞬时粒子总数。
    const count = Math.min(13, 120 - particles.length);
    for (let index = 0; index < count; index += 1) {
      particles.push(createBurstParticle(
        bounds.left + bounds.width / 2,
        bounds.top + bounds.height * 0.36,
        index % 3 === 0 ? SCENE_COLORS[2] : color,
      ));
    }
  }

  function handleFanBurst(event: Event): void {
    if (covered || document.hidden || reducedMotion.matches) return;
    const detail = (event as CustomEvent).detail || {};
    const palette = Array.isArray(detail.palette) && detail.palette.length > 0
      ? detail.palette.filter((color: unknown): color is string => typeof color === "string")
      : SCENE_COLORS;
    const colors = palette.length > 0 ? palette : SCENE_COLORS;
    const shape = FAN_BURST_SHAPES[detail.shape] ?? FAN_BURST_SHAPES.spark;
    const originX = typeof detail.x === "number" ? detail.x : width / 2;
    const originY = typeof detail.y === "number" ? detail.y : height * 0.42;
    const requested = typeof detail.count === "number" && Number.isFinite(detail.count)
      ? Math.max(1, Math.floor(detail.count))
      : 18;
    const count = Math.min(requested, 120 - particles.length);
    for (let index = 0; index < count; index += 1) {
      particles.push(createFanBurstParticle(
        originX,
        originY,
        colors[index % colors.length],
        shape,
      ));
    }
  }

  resizeCanvas();
  const disposePlayer = effect(() => {
    const player = state.mediaPlayer.value;
    actualPlaying.value = Boolean(player && player.paused === false && !player.ended);
    if (!player) return;
    const onPlay = () => { actualPlaying.value = true; };
    const onIdle = () => { actualPlaying.value = false; };
    player.addEventListener("play", onPlay);
    player.addEventListener("playing", onPlay);
    player.addEventListener("pause", onIdle);
    player.addEventListener("ended", onIdle);
    player.addEventListener("emptied", onIdle);
    return () => {
      player.removeEventListener("play", onPlay);
      player.removeEventListener("playing", onPlay);
      player.removeEventListener("pause", onIdle);
      player.removeEventListener("ended", onIdle);
      player.removeEventListener("emptied", onIdle);
    };
  });
  const disposePause = effect(() => {
    const chatIsOpen = state.chatOpen.value;
    const phase = state.playbackPhase.value;
    const playing = actualPlaying.value;
    covered = chatIsOpen || phase === "playing" || playing;
    syncAnimation();
  });
  window.addEventListener("resize", resizeCanvas, { passive: true });
  window.addEventListener("pointermove", handlePointerMove, { passive: true });
  document.addEventListener("mascot:react", handleMascotReaction);
  document.addEventListener("fan:burst", handleFanBurst);
  document.addEventListener("visibilitychange", syncAnimation);
  reducedMotion.addEventListener("change", syncAnimation);
  coarsePointer.addEventListener("change", resizeCanvas);

  return () => {
    disposePause();
    disposePlayer();
    window.cancelAnimationFrame(animationFrame);
    window.clearTimeout(clearTimer);
    window.removeEventListener("resize", resizeCanvas);
    window.removeEventListener("pointermove", handlePointerMove);
    document.removeEventListener("mascot:react", handleMascotReaction);
    document.removeEventListener("fan:burst", handleFanBurst);
    document.removeEventListener("visibilitychange", syncAnimation);
    reducedMotion.removeEventListener("change", syncAnimation);
    coarsePointer.removeEventListener("change", resizeCanvas);
    clearCanvas();
    resetPointer();
  };
}
