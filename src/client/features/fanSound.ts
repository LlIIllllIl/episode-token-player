import { fanPrefs } from "../stores/fan";
import { playbackPhase } from "../stores/player";

export type FanSoundName =
  | "ticket_tear"
  | "leaf_crunch"
  | "coffee_clink"
  | "cheer_pop"
  | "stamp_thud";

type AudioContextCtor = new () => AudioContext;

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  if (audioContext) {
    return audioContext;
  }
  const globalWindow = window as Window & { webkitAudioContext?: AudioContextCtor };
  const Ctor = window.AudioContext || globalWindow.webkitAudioContext;
  if (!Ctor) {
    return null;
  }
  try {
    audioContext = new Ctor();
    return audioContext;
  } catch {
    return null;
  }
}

function playTone(
  context: AudioContext,
  frequency: number,
  duration: number,
  options: { type?: OscillatorType; gain?: number; delay?: number; slideTo?: number } = {},
): void {
  const startAt = context.currentTime + (options.delay ?? 0);
  const oscillator = context.createOscillator();
  const gainNode = context.createGain();
  oscillator.type = options.type ?? "sine";
  oscillator.frequency.setValueAtTime(frequency, startAt);
  if (options.slideTo) {
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, options.slideTo), startAt + duration);
  }
  const peak = Math.max(0.0001, options.gain ?? 0.05);
  gainNode.gain.setValueAtTime(0.0001, startAt);
  gainNode.gain.exponentialRampToValueAtTime(peak, startAt + 0.012);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  oscillator.connect(gainNode);
  gainNode.connect(context.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.02);
}

function playNoise(
  context: AudioContext,
  duration: number,
  options: { gain?: number; delay?: number; filterFrequency?: number } = {},
): void {
  const startAt = context.currentTime + (options.delay ?? 0);
  const frameCount = Math.max(1, Math.floor(context.sampleRate * duration));
  const buffer = context.createBuffer(1, frameCount, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < frameCount; index += 1) {
    data[index] = (Math.random() * 2 - 1) * (1 - index / frameCount);
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  const filter = context.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = options.filterFrequency ?? 1600;
  filter.Q.value = 0.8;
  const gainNode = context.createGain();
  gainNode.gain.setValueAtTime(options.gain ?? 0.045, startAt);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  source.connect(filter);
  filter.connect(gainNode);
  gainNode.connect(context.destination);
  source.start(startAt);
  source.stop(startAt + duration + 0.02);
}

function synthesize(context: AudioContext, name: FanSoundName): void {
  switch (name) {
    case "ticket_tear":
      playNoise(context, 0.16, { gain: 0.05, filterFrequency: 2400 });
      playTone(context, 880, 0.08, { type: "triangle", gain: 0.025, delay: 0.06, slideTo: 1320 });
      break;
    case "leaf_crunch":
      playNoise(context, 0.09, { gain: 0.055, filterFrequency: 3200 });
      playNoise(context, 0.07, { gain: 0.035, delay: 0.07, filterFrequency: 2600 });
      break;
    case "coffee_clink":
      playTone(context, 1760, 0.12, { type: "sine", gain: 0.04 });
      playTone(context, 2640, 0.16, { type: "sine", gain: 0.025, delay: 0.02 });
      break;
    case "cheer_pop":
      playTone(context, 520, 0.12, { type: "triangle", gain: 0.045, slideTo: 1040 });
      playTone(context, 1040, 0.1, { type: "sine", gain: 0.03, delay: 0.08 });
      break;
    case "stamp_thud":
      playTone(context, 180, 0.14, { type: "square", gain: 0.035, slideTo: 90 });
      playNoise(context, 0.05, { gain: 0.03, filterFrequency: 700 });
      break;
  }
}

export function resetFanAudioContextForTests(): void {
  audioContext = null;
}

function playbackIsPlaying(): boolean {
  return playbackPhase.value === "playing";
}

export async function playFanSound(name: FanSoundName): Promise<boolean> {
  if (!fanPrefs.value.soundEnabled || fanPrefs.value.quietMode) {
    return false;
  }
  if (playbackIsPlaying()) {
    return false;
  }
  const context = getAudioContext();
  if (!context) {
    return false;
  }
  try {
    await context.resume();
  } catch {
    // iOS 需要用户手势解锁音频；失败时静默降级。
  }
  if (playbackIsPlaying()) {
    return false;
  }
  try {
    synthesize(context, name);
    return true;
  } catch {
    return false;
  }
}
