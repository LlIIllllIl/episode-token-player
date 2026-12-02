import { signal } from "@preact/signals";
import { THEATER_LINES } from "../config/fanContent";
import { readRaw, writeRaw } from "../services/storage";
import { openSheet } from "./sheets";
import { registerSessionReset } from "./session";
import type { ChatMode, ChatWatchContext, FanMood } from "../types";

export type CompanionDuty = "sulong" | "pangbao" | "dual";
export type CompanionSpeaker = CompanionDuty;

export interface CompanionWhisper {
  id: number;
  speaker: CompanionSpeaker;
  text: string;
  createdAt: number;
}

const DUTY_STORAGE_KEY = "etp-companion-duty-v3";
const DUTY_IDS: readonly CompanionDuty[] = ["sulong", "pangbao", "dual"];

const DUTY_LABELS: Record<CompanionDuty, string> = {
  sulong: "素龙",
  pangbao: "胖宝",
  dual: "双宝",
};

const MOOD_WHISPERS: Record<FanMood, string[]> = {
  volt: [
    "素龙把荧光棒举到最高：十万伏特，这一刻值得尖叫。",
    "双宝同时探头：这段高能必须打谱记下来，灯牌已经亮起。",
  ],
  coffee: [
    "胖宝续上 Miracle 咖啡：这口糖，我先替你甜到了。",
    "素龙偷笑：咖啡杯都冒粉红泡泡了，这段请反复播放。",
  ],
  leaf: [
    "素龙咔嚓咬了口嫩叶：这段真的笑到打鸣，叶子都掉了。",
    "胖宝没忍住笑：圣所的形象管理，在这集短暂下线。",
  ],
  tissue: [
    "胖宝把纸巾推过来：先擦擦，圣所的灯还亮着。",
    "素龙安静下来：这一集的后劲，我陪你慢慢缓。",
  ],
};

function readDuty(): CompanionDuty {
  const stored = readRaw(DUTY_STORAGE_KEY);
  return DUTY_IDS.includes(stored as CompanionDuty) ? (stored as CompanionDuty) : "dual";
}

function initialWhisper(duty: CompanionDuty): CompanionWhisper {
  return {
    id: 1,
    speaker: duty,
    text: duty === "dual"
      ? "双宝在星光陪看席坐好啦，看到高能、发糖、爆笑或泪目，随时打 Call。"
      : `${DUTY_LABELS[duty]}在星光陪看席坐好啦，看到高能、发糖、爆笑或泪目，随时打 Call。`,
    createdAt: Date.now(),
  };
}

export const companionDuty = signal<CompanionDuty>(readDuty());
export const companionWhispers = signal<CompanionWhisper[]>([initialWhisper(companionDuty.value)]);
export const companionMood = signal<FanMood | null>(null);
export const companionGlow = signal<FanMood | null>(null);

export interface PendingCompanionChat {
  persona: "sulong" | "pangbao" | "dual";
  mode: ChatMode;
  context: ChatWatchContext;
}

/** 播放页交给 M5 AI 聊天抽屉的一次性只读上下文。 */
export const pendingCompanionChat = signal<PendingCompanionChat | null>(null);

let whisperSerial = 1;
let glowTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
let moodLineSerial = 0;

function pickTheaterLine(duty: CompanionDuty): string {
  const lines = THEATER_LINES[duty];
  return lines[Math.floor(Math.random() * lines.length)] || lines[0] || "";
}

export function setCompanionDuty(duty: CompanionDuty): void {
  if (!DUTY_IDS.includes(duty) || companionDuty.value === duty) {
    return;
  }
  companionDuty.value = duty;
  writeRaw(DUTY_STORAGE_KEY, duty);
  pushCompanionWhisper(pickTheaterLine(duty), duty);
}

export function pushCompanionWhisper(
  text: string,
  speaker: CompanionSpeaker = companionDuty.value,
): CompanionWhisper | null {
  const clean = String(text || "").trim().slice(0, 160);
  if (!clean) {
    return null;
  }
  const now = Date.now();
  const current = companionWhispers.value;
  const last = current[current.length - 1];
  if (last && last.text === clean && now - last.createdAt < 1_500) {
    return last;
  }
  const whisper: CompanionWhisper = {
    id: ++whisperSerial,
    speaker,
    text: clean,
    createdAt: now,
  };
  companionWhispers.value = [...current, whisper].slice(-24);
  return whisper;
}

export function resetCompanionWhispers(): void {
  whisperSerial = 1;
  companionWhispers.value = [initialWhisper(companionDuty.value)];
}

export function reactToMood(mood: FanMood): void {
  companionMood.value = mood;
  if (glowTimer !== null) {
    globalThis.clearTimeout(glowTimer);
  }
  companionGlow.value = mood;
  glowTimer = globalThis.setTimeout(() => {
    glowTimer = null;
    companionGlow.value = null;
  }, 1_400);

  const lines = MOOD_WHISPERS[mood];
  const text = lines[moodLineSerial % lines.length] || lines[0] || "";
  moodLineSerial += 1;
  pushCompanionWhisper(text);
}

export function clearCompanionMood(): void {
  companionMood.value = null;
}

export function requestCompanionChat(input: PendingCompanionChat): void {
  pendingCompanionChat.value = {
    persona: input.persona,
    mode: input.mode,
    context: { ...input.context },
  };
  openSheet("chat");
}

export function takePendingCompanionChat(): PendingCompanionChat | null {
  const current = pendingCompanionChat.value;
  pendingCompanionChat.value = null;
  return current;
}

registerSessionReset(() => {
  pendingCompanionChat.value = null;
  companionMood.value = null;
  companionGlow.value = null;
  resetCompanionWhispers();
});
