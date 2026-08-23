const SCENE_COLORS = ["#ff4f9a", "#a678d5", "#ffd166", "#72c9a1"];
const MAX_DEVICE_PIXEL_RATIO = 2;

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function createAmbientParticle(width, height) {
  return {
    x: randomBetween(0, width),
    y: randomBetween(0, height),
    size: randomBetween(2, 5),
    speedX: randomBetween(-0.08, 0.08),
    speedY: randomBetween(-0.18, -0.05),
    rotation: randomBetween(0, Math.PI * 2),
    rotationSpeed: randomBetween(-0.004, 0.004),
    alpha: randomBetween(0.16, 0.42),
    color: SCENE_COLORS[Math.floor(Math.random() * SCENE_COLORS.length)],
    shape: Math.floor(Math.random() * 3),
    life: Infinity,
  };
}

function createBurstParticle(x, y, color) {
  const angle = randomBetween(-Math.PI, 0);
  const speed = randomBetween(1.4, 3.2);

  return {
    x,
    y,
    size: randomBetween(3, 7),
    speedX: Math.cos(angle) * speed,
    speedY: Math.sin(angle) * speed - 0.6,
    rotation: randomBetween(0, Math.PI * 2),
    rotationSpeed: randomBetween(-0.08, 0.08),
    alpha: 0.9,
    color,
    shape: Math.floor(Math.random() * 3),
    life: 52,
  };
}

function drawParticle(context, particle) {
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
  } else {
    context.beginPath();
    context.moveTo(0, -size);
    context.lineTo(size * 0.7, 0);
    context.lineTo(0, size);
    context.lineTo(-size * 0.7, 0);
    context.closePath();
    context.stroke();
  }

  context.restore();
}

export function mountSceneEffects(root = document) {
  const canvas = root.querySelector("#ambientCanvas");
  const shell = root.querySelector(".shell");

  if (!canvas || !shell) {
    return;
  }

  const context = canvas.getContext("2d", { alpha: true });

  if (!context) {
    return;
  }

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const particles = [];
  const pointer = { currentX: 0, currentY: 0, targetX: 0, targetY: 0 };
  let width = 0;
  let height = 0;
  let animationFrame = 0;
  let previousTime = 0;
  let isChatOpen = Boolean(root.body?.classList.contains("mascot-chat-open"));

  function resizeCanvas() {
    width = window.innerWidth;
    height = window.innerHeight;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

    const ambientCount = Math.min(38, Math.max(18, Math.round((width * height) / 42000)));
    const burstParticles = particles.filter((particle) => Number.isFinite(particle.life));
    particles.length = 0;
    particles.push(...burstParticles);

    while (particles.length < ambientCount + burstParticles.length) {
      particles.push(createAmbientParticle(width, height));
    }
  }

  function updateScene(delta) {
    pointer.currentX += (pointer.targetX - pointer.currentX) * 0.065;
    pointer.currentY += (pointer.targetY - pointer.currentY) * 0.065;
    shell.style.setProperty("--scene-x", `${pointer.currentX.toFixed(2)}px`);
    shell.style.setProperty("--scene-y", `${pointer.currentY.toFixed(2)}px`);

    particles.forEach((particle) => {
      const speedScale = Math.min(delta / 16.67, 2);
      particle.x += particle.speedX * speedScale;
      particle.y += particle.speedY * speedScale;
      particle.rotation += particle.rotationSpeed * speedScale;

      if (Number.isFinite(particle.life)) {
        particle.life -= speedScale;
        particle.speedY += 0.035 * speedScale;
        particle.alpha = Math.min(0.9, particle.life / 24);
        return;
      }

      if (particle.y < -12) {
        particle.y = height + 12;
        particle.x = randomBetween(0, width);
      }

      if (particle.x < -12) {
        particle.x = width + 12;
      } else if (particle.x > width + 12) {
        particle.x = -12;
      }
    });

    for (let index = particles.length - 1; index >= 0; index -= 1) {
      if (Number.isFinite(particles[index].life) && particles[index].life <= 0) {
        particles.splice(index, 1);
      }
    }
  }

  function renderScene(time = 0) {
    if (isChatOpen) {
      animationFrame = 0;
      return;
    }

    const delta = previousTime ? time - previousTime : 16.67;
    previousTime = time;
    context.clearRect(0, 0, width, height);

    if (!reducedMotion.matches) {
      updateScene(delta);
    }

    particles.forEach((particle) => drawParticle(context, particle));

    if (!reducedMotion.matches && !document.hidden && !isChatOpen) {
      animationFrame = window.requestAnimationFrame(renderScene);
    }
  }

  function handlePointerMove(event) {
    pointer.targetX = ((event.clientX / width) - 0.5) * 14;
    pointer.targetY = ((event.clientY / height) - 0.5) * 10;
  }

  function handleMascotReaction(event) {
    const button = event.target.closest("[data-mascot]");

    if (!button) {
      return;
    }

    const bounds = button.getBoundingClientRect();
    const color = event.detail?.mascot === "pangbao" ? SCENE_COLORS[1] : SCENE_COLORS[0];
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height * 0.36;

    for (let index = 0; index < 13; index += 1) {
      particles.push(createBurstParticle(x, y, index % 3 === 0 ? SCENE_COLORS[2] : color));
    }

    if (reducedMotion.matches) {
      renderScene();
    }
  }

  function handleVisibilityChange() {
    window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;

    if (!document.hidden && !reducedMotion.matches && !isChatOpen) {
      previousTime = 0;
      animationFrame = window.requestAnimationFrame(renderScene);
    }
  }

  function handleChatVisibility(event) {
    isChatOpen = Boolean(event.detail?.open);
    window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;

    if (!isChatOpen && !document.hidden && !reducedMotion.matches) {
      previousTime = 0;
      animationFrame = window.requestAnimationFrame(renderScene);
    }
  }

  function handleMotionPreferenceChange() {
    window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    previousTime = 0;
    renderScene();
  }

  resizeCanvas();
  renderScene();
  window.addEventListener("resize", resizeCanvas, { passive: true });
  window.addEventListener("pointermove", handlePointerMove, { passive: true });
  document.addEventListener("mascot:react", handleMascotReaction);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  root.addEventListener("mascot:chat-visibility", handleChatVisibility);
  reducedMotion.addEventListener("change", handleMotionPreferenceChange);
}
