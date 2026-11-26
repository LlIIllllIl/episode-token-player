// 角色对话的朗读能力。
//
// 只用浏览器内置的 SpeechSynthesis，不引入任何第三方 TTS 服务：
// 上游 AI 中转站没有 /v1/audio/speech，也没有音频模型，服务端合成走不通。
//
// 三个必须处理的平台差异：
// 1. Chrome 对网络语音在 ~15 秒后会静默截断，且不触发 end 事件。对策是把文本
//    切成句子逐条朗读，每条独立 utterance —— 单条短，截断就不会发生。
// 2. Chromium 首次 getVoices() 返回空数组，语音列表是异步加载的。对策是首次为空
//    时等 voiceschanged；Firefox 从不触发该事件，所以同步读取也要生效。
// 3. iOS Safari 要求 speak() 处在用户手势的调用栈里。朗读只由按钮点击触发，
//    满足这条约束；这里不做自动朗读。

const MAX_CHUNK_CHARS = 120;
// 句末标点优先切分；没有标点时退到逗号等次级停顿。
const SENTENCE_END_PATTERN = /[。！？!?…\n]+/g;
const CLAUSE_END_PATTERN = /[，、；：,;:]+/g;

function trimChunk(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

// 把长文本切成适合单条 utterance 的片段。过长会让 Chrome 网络语音中途截断，
// 过短会把语调切碎，120 字符是实测比较稳的折中。
export function splitSpeechChunks(text, maxChars = MAX_CHUNK_CHARS) {
  const source = String(text || "").trim();
  if (!source) {
    return [];
  }

  const chunks = [];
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
    // 从后往前找最后一个句末标点，找不到再找次级停顿，都没有就硬切。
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

function lastMatchEnd(text, pattern) {
  pattern.lastIndex = 0;
  let end = -1;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    end = match.index + match[0].length;
  }
  return end;
}

// 朗读文本要先去 Markdown 语法：把 **粗体**、`代码`、# 标题、列表符号读出来
// 会明显破坏语感。链接只保留文字，代码块整段跳过（逐字读代码没有意义）。
export function toSpeechText(markdown) {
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

function preferVoice(voices) {
  if (!voices.length) {
    return null;
  }
  const chinese = voices.filter((voice) => /^zh\b|^zh-/i.test(String(voice.lang || "")));
  const pool = chinese.length > 0 ? chinese : voices;
  // 本地语音不受 Chrome 网络语音的 15 秒截断影响，优先选。
  return pool.find((voice) => voice.localService) || pool[0];
}

export function createSpeechController({
  windowRef = globalThis,
  onStateChange = () => {},
  chunks = splitSpeechChunks,
} = {}) {
  const synth = windowRef.speechSynthesis;
  const Utterance = windowRef.SpeechSynthesisUtterance;
  // 环境不支持时保持可用对象：其它模块无需到处判空。
  const supported = Boolean(synth && typeof Utterance === "function");

  let queue = [];
  let index = 0;
  let speaking = false;
  let currentUtterance = null;
  let voicesReady = false;
  let disposed = false;

  function setSpeaking(next) {
    if (speaking === next) {
      return;
    }
    speaking = next;
    onStateChange(speaking);
  }

  function ensureVoices() {
    if (!supported || voicesReady) {
      return;
    }
    const voices = synth.getVoices?.() || [];
    if (voices.length > 0) {
      voicesReady = true;
      return;
    }
    // Chromium 异步加载语音列表；一次性的监听足够，Firefox 不触发也不影响，
    // 因为 speak() 时还会再读一次。
    synth.addEventListener?.("voiceschanged", () => {
      voicesReady = true;
    }, { once: true });
  }

  function stop() {
    if (!supported) {
      return;
    }
    queue = [];
    index = 0;
    currentUtterance = null;
    // cancel() 会同步触发被取消 utterance 的 error 回调，先置空队列避免它
    // 把下一句当成功继续播。
    synth.cancel();
    setSpeaking(false);
  }

  function speakNext() {
    if (disposed || index >= queue.length) {
      queue = [];
      index = 0;
      currentUtterance = null;
      setSpeaking(false);
      return;
    }

    const text = queue[index];
    index += 1;

    const utterance = new Utterance(text);
    const voice = preferVoice(synth.getVoices?.() || []);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = "zh-CN";
    }
    utterance.rate = 1;
    utterance.pitch = 1;

    utterance.onend = () => {
      if (currentUtterance !== utterance) {
        return;
      }
      speakNext();
    };
    utterance.onerror = (event) => {
      // interrupt/canceled 是主动取消的正常结果，不算失败。
      if (currentUtterance !== utterance) {
        return;
      }
      if (event?.error && event.error !== "interrupted" && event.error !== "canceled") {
        stop();
        return;
      }
      speakNext();
    };

    currentUtterance = utterance;
    synth.speak(utterance);
  }

  function speak(markdown) {
    if (!supported || disposed) {
      return false;
    }
    const plain = toSpeechText(markdown);
    const parts = chunks(plain);
    if (parts.length === 0) {
      return false;
    }

    ensureVoices();
    // 先停掉上一次朗读：用户连续点不同气泡时只应听到最新的一条。
    stop();
    queue = parts;
    index = 0;
    setSpeaking(true);
    speakNext();
    return true;
  }

  function dispose() {
    disposed = true;
    stop();
  }

  function isSpeaking() {
    return speaking;
  }

  return Object.freeze({
    dispose,
    isSpeaking,
    isSupported: () => supported,
    speak,
    stop,
  });
}
