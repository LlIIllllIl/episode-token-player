const MAX_CHUNK_CHARS = 120;
const SENTENCE_END_PATTERN = /[。！？!?…\n]+/g;
const CLAUSE_END_PATTERN = /[，、；：,;:]+/g;

function trimChunk(text: string): string {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function lastMatchEnd(text: string, pattern: RegExp): number {
  pattern.lastIndex = 0;
  let end = -1;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    end = match.index + match[0].length;
  }
  return end;
}

export function splitSpeechChunks(text: string, maxChars = MAX_CHUNK_CHARS): string[] {
  const source = String(text || "").trim();
  if (!source) {
    return [];
  }

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < source.length) {
    const remaining = source.slice(cursor);
    if (remaining.length <= maxChars) {
      const tail = trimChunk(remaining);
      if (tail) {
        chunks.push(tail);
      }
      break;
    }

    const window = remaining.slice(0, maxChars);
    let cut = lastMatchEnd(window, SENTENCE_END_PATTERN);
    if (cut <= 0) {
      cut = lastMatchEnd(window, CLAUSE_END_PATTERN);
    }
    if (cut <= 0) {
      cut = window.length;
    }

    const piece = trimChunk(window.slice(0, cut));
    if (piece) {
      chunks.push(piece);
    }
    cursor += cut;
  }
  return chunks;
}

export function toSpeechText(markdown: string): string {
  let text = String(markdown || "");
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  text = text.replace(/^ {0,3}#{1,6}\s+/gm, "");
  text = text.replace(/^ {0,3}>\s?/gm, "");
  text = text.replace(/^ {0,3}[-*+]\s+/gm, "");
  text = text.replace(/^ {0,3}\d{1,9}[.)、]\s+/gm, "");
  text = text.replace(/[*_~]{1,3}/g, "");
  text = text.replace(/^ {0,3}([-*_])\s*(?:\1\s*){2,}$/gm, " ");
  return trimChunk(text);
}

function preferVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (voices.length === 0) {
    return null;
  }
  const chinese = voices.filter((voice) => /^zh\b|^zh-/i.test(String(voice.lang || "")));
  const pool = chinese.length > 0 ? chinese : voices;
  return pool.find((voice) => voice.localService) || pool[0];
}

export interface SpeechController {
  supported: boolean;
  speak(text: string): void;
  toggle(text: string): boolean;
  stop(): void;
  isSpeaking(): boolean;
  dispose(): void;
}

export interface SpeechControllerOptions {
  onStateChange?: (speaking: boolean) => void;
  chunks?: (text: string) => string[];
}

export function createSpeechController({
  onStateChange = () => {},
  chunks = splitSpeechChunks,
}: SpeechControllerOptions = {}): SpeechController {
  const win = typeof window !== "undefined" ? window : null;
  const synth = win?.speechSynthesis;
  const Utterance = win?.SpeechSynthesisUtterance;
  const supported = Boolean(synth && typeof Utterance === "function");

  let queue: string[] = [];
  let index = 0;
  let speaking = false;
  let disposed = false;
  let voices: SpeechSynthesisVoice[] = [];

  const readVoices = () => {
    try {
      voices = synth ? synth.getVoices() : [];
    } catch {
      voices = [];
    }
  };
  const handleVoicesChanged = () => readVoices();
  if (supported) {
    readVoices();
    try {
      synth?.addEventListener?.("voiceschanged", handleVoicesChanged);
    } catch {
      // 旧浏览器没有事件接口，不影响 speak 时的同步读取。
    }
  }

  const emit = () => {
    try {
      onStateChange(speaking);
    } catch {
      // 回调异常不得影响朗读队列。
    }
  };

  const speakNext = () => {
    if (disposed || !synth || !Utterance) {
      return;
    }
    if (index >= queue.length) {
      queue = [];
      index = 0;
      speaking = false;
      emit();
      return;
    }

    const chunk = queue[index];
    index += 1;
    const utterance = new Utterance(chunk);
    if (voices.length === 0) {
      readVoices();
    }
    const voice = preferVoice(voices);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang || "zh-CN";
    } else {
      utterance.lang = "zh-CN";
    }
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.onend = () => speakNext();
    utterance.onerror = () => speakNext();
    try {
      synth.speak(utterance);
    } catch {
      speakNext();
    }
  };

  const stop = () => {
    queue = [];
    index = 0;
    if (supported && synth) {
      try {
        synth.cancel();
      } catch {
        // 忽略取消失败。
      }
    }
    if (speaking) {
      speaking = false;
      emit();
    }
  };

  const speak = (text: string) => {
    stop();
    if (!supported) {
      return;
    }
    const nextQueue = chunks(toSpeechText(text));
    if (nextQueue.length === 0) {
      return;
    }
    queue = nextQueue;
    index = 0;
    speaking = true;
    emit();
    // 必须处于用户手势调用栈内（由朗读按钮直接调用）。
    speakNext();
  };

  return {
    supported,
    speak,
    toggle(text: string): boolean {
      if (speaking) {
        stop();
        return false;
      }
      speak(text);
      return speaking;
    },
    stop,
    isSpeaking: () => speaking,
    dispose() {
      disposed = true;
      stop();
      try {
        synth?.removeEventListener?.("voiceschanged", handleVoicesChanged);
      } catch {
        // 忽略。
      }
    },
  };
}
