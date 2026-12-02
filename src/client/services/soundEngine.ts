// Web Audio 舞台微音效：全部现场合成，不加载任何外链音频。
// AudioContext 必须在用户手势调用栈内创建/恢复，iOS Safari 才允许出声。
type AudioContextClass = typeof AudioContext;

let context: AudioContext | null = null;
let muted = false;

function getContext(): AudioContext | null {
  if (muted) {
    return null;
  }
  try {
    if (!context) {
      const Ctor: AudioContextClass | undefined = globalThis.AudioContext
        || (globalThis as unknown as { webkitAudioContext?: AudioContextClass }).webkitAudioContext;
      if (!Ctor) {
        return null;
      }
      context = new Ctor();
    }
    if (context.state === "suspended") {
      void context.resume().catch(() => {});
    }
    return context;
  } catch {
    return null;
  }
}

export function setSoundMuted(nextMuted: boolean): void {
  muted = nextMuted;
  if (muted) {
    try {
      void context?.suspend();
    } catch {
      // 忽略。
    }
  }
}

function tone(
  frequency: number,
  { delay = 0, duration = 0.16, gain = 0.05, type = "sine" as OscillatorType } = {},
): void {
  const ctx = getContext();
  if (!ctx) {
    return;
  }
  try {
    const oscillator = ctx.createOscillator();
    const volume = ctx.createGain();
    const startAt = ctx.currentTime + delay;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, startAt);
    volume.gain.setValueAtTime(0.0001, startAt);
    volume.gain.exponentialRampToValueAtTime(gain, startAt + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    oscillator.connect(volume).connect(ctx.destination);
    oscillator.start(startAt);
    oscillator.stop(startAt + duration + 0.02);
  } catch {
    // 合成失败时静默。
  }
}

export const sound = {
  chime(): void {
    tone(880, { duration: 0.22, gain: 0.04 });
    tone(1320, { delay: 0.08, duration: 0.28, gain: 0.03 });
  },
  pop(): void {
    tone(520, { duration: 0.1, gain: 0.05, type: "triangle" });
  },
  ticket(): void {
    tone(220, { duration: 0.08, gain: 0.05, type: "square" });
    tone(660, { delay: 0.05, duration: 0.16, gain: 0.035 });
    tone(990, { delay: 0.12, duration: 0.2, gain: 0.025 });
  },
  sparkle(): void {
    tone(1046, { duration: 0.12, gain: 0.028 });
    tone(1318, { delay: 0.06, duration: 0.14, gain: 0.024 });
    tone(1568, { delay: 0.12, duration: 0.18, gain: 0.02 });
  },
  error(): void {
    tone(196, { duration: 0.2, gain: 0.04, type: "sawtooth" });
  },
};
