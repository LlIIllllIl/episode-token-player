"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const SPEECH_MODULE = "../public/assets/js/features/mascot-speech.js";

// 浏览器环境替身：只实现 mascot-speech 真正用到的那部分接口。
// 语音列表默认同步可用；需要模拟 Chromium 异步加载时传 voicesInitiallyEmpty。
function createSpeechEnv({ voices = [{ lang: "zh-CN", name: "Tingting", localService: true }], voicesInitiallyEmpty = false } = {}) {
  const spoken = [];
  const listeners = new Map();
  let availableVoices = voicesInitiallyEmpty ? [] : voices;

  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.onend = null;
      this.onerror = null;
    }
  }

  const synth = {
    getVoices: () => availableVoices,
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    speak(utterance) {
      spoken.push(utterance);
    },
    cancel() {
      // 真实实现会同步触发被取消 utterance 的回调；这里记录调用次数即可，
      // 需要模拟时由测试自己调用 utterance.onerror。
      synth.cancelCount += 1;
    },
    cancelCount: 0,
  };

  return {
    windowRef: { speechSynthesis: synth, SpeechSynthesisUtterance: FakeUtterance },
    spoken,
    synth,
    // 模拟 Chromium 语音列表加载完成后触发 voiceschanged。
    fireVoicesChanged(nextVoices = voices) {
      availableVoices = nextVoices;
      listeners.get("voiceschanged")?.();
    },
  };
}

test("朗读文本按句子切分，单条不超过上限", async () => {
  const { splitSpeechChunks } = await import(SPEECH_MODULE);

  const sentence = "这是一句用来测试切分的中文句子，长度大约三十个字左右。";
  const text = sentence.repeat(12);
  const chunks = splitSpeechChunks(text, 120);

  assert.ok(chunks.length > 1, "长文本必须切成多段");
  assert.ok(chunks.every((chunk) => chunk.length <= 120), "单段不得超过上限");
  // 切分不能丢字：拼回去要和原文一致（忽略空白差异）。
  assert.equal(
    chunks.join("").replace(/\s/g, ""),
    text.replace(/\s/g, ""),
  );
  // 每段都应以句末标点收尾，说明切在了句子边界而不是词中间。
  chunks.slice(0, -1).forEach((chunk) => {
    assert.match(chunk, /[。！？!?…]$/, `切分点应在句子末尾：${chunk}`);
  });
});

test("朗读文本剥离 Markdown 标记并跳过代码块", async () => {
  const { toSpeechText } = await import(SPEECH_MODULE);

  const spoken = toSpeechText([
    "# 标题",
    "",
    "这是**粗体**和`行内代码`，还有[一个链接](https://example.com)。",
    "",
    "```js",
    "const x = 1;",
    "```",
    "",
    "- 列表项",
  ].join("\n"));

  assert.doesNotMatch(spoken, /[#*`]/, "Markdown 标记不能读出来");
  assert.doesNotMatch(spoken, /const x = 1/, "代码块应整段跳过");
  assert.match(spoken, /这是粗体和行内代码/, "行内标记只去掉符号，保留文字");
  assert.match(spoken, /一个链接/, "链接保留文字，去掉 URL");
  assert.doesNotMatch(spoken, /https:\/\/example\.com/);
});

test("朗读按队列逐条播放，结束后回到未朗读状态", async () => {
  const { createSpeechController } = await import(SPEECH_MODULE);
  const env = createSpeechEnv();
  const states = [];
  const controller = createSpeechController({
    windowRef: env.windowRef,
    onStateChange: (speaking) => states.push(speaking),
  });

  // 每句 33 字，五句合计 165 字，超过 120 上限必被切成两段。
  const sentence = "这是一段用来把队列撑开的中文测试句子，需要足够长才能跨过切分上限。";
  assert.equal(controller.isSupported(), true);
  assert.equal(controller.speak(sentence.repeat(5)), true);
  assert.equal(env.spoken.length, 1, "一次只送一条给 synthesis");
  assert.equal(controller.isSpeaking(), true);
  assert.deepEqual(states, [true]);

  // 第一条播完，自动接第二条。
  env.spoken[0].onend();
  assert.equal(env.spoken.length, 2);
  assert.equal(controller.isSpeaking(), true);

  // 最后一条播完，状态归零。
  env.spoken[1].onend();
  assert.equal(controller.isSpeaking(), false);
  assert.deepEqual(states, [true, false]);
});

test("播放新内容会先取消旧朗读，避免两段声音叠在一起", async () => {
  const { createSpeechController } = await import(SPEECH_MODULE);
  const env = createSpeechEnv();
  const controller = createSpeechController({ windowRef: env.windowRef });

  controller.speak("旧的内容。");
  assert.equal(env.spoken.length, 1);

  env.spoken[0].onend();

  controller.speak("新的内容。");
  assert.ok(env.synth.cancelCount > 0, "必须调用 cancel 打断旧朗读");
  assert.equal(controller.isSpeaking(), true);
});

test("stop() 立即静音，且被取消的 utterance 不会继续播下一句", async () => {
  const { createSpeechController } = await import(SPEECH_MODULE);
  const env = createSpeechEnv();
  const controller = createSpeechController({ windowRef: env.windowRef });

  controller.speak("第一句。第二句。第三句。");
  const first = env.spoken[0];
  controller.stop();
  assert.equal(controller.isSpeaking(), false);

  // 真实浏览器在 cancel 后会补一个 interrupted 的 error 回调。这条断言覆盖的是
  // 「取消后不得续播」这个可观测行为；实现里有两个守卫（清空队列 + 比对
  // currentUtterance），任一单独生效都能拦住，因此这里不绑定具体是哪一个。
  const before = env.spoken.length;
  first.onerror?.({ error: "interrupted" });
  assert.equal(env.spoken.length, before, "取消后不得继续播放");
  assert.equal(controller.isSpeaking(), false, "取消后不得回到朗读中");
});

test("Chromium 语音列表异步加载时，speak 仍使用默认语言且不抛错", async () => {
  const { createSpeechController } = await import(SPEECH_MODULE);
  const env = createSpeechEnv({ voicesInitiallyEmpty: true });
  const controller = createSpeechController({ windowRef: env.windowRef });

  assert.equal(controller.speak("没有语音列表也要能播。"), true);
  const utterance = env.spoken[0];
  assert.equal(utterance.lang, "zh-CN", "无可用语音时退回 zh-CN");
  assert.equal(utterance.voice, undefined);

  // 语音加载完成后，后续朗读应带上具体语音。
  env.fireVoicesChanged();
  controller.speak("语音就绪后的内容。");
  const second = env.spoken[env.spoken.length - 1];
  assert.equal(second.voice?.lang, "zh-CN");
});

test("优先选中文语音，其次本地语音", async () => {
  const { createSpeechController } = await import(SPEECH_MODULE);
  const env = createSpeechEnv({
    voices: [
      { lang: "en-US", name: "Samantha", localService: true },
      { lang: "zh-CN", name: "网络语音", localService: false },
      { lang: "zh-TW", name: "本地语音", localService: true },
    ],
  });
  const controller = createSpeechController({ windowRef: env.windowRef });

  controller.speak("测试语音选择。");
  assert.equal(env.spoken[0].voice.name, "本地语音", "中文且本地优先");
});

test("环境不支持 SpeechSynthesis 时降级为静默可用", async () => {
  const { createSpeechController } = await import(SPEECH_MODULE);
  const controller = createSpeechController({ windowRef: {} });

  assert.equal(controller.isSupported(), false);
  assert.equal(controller.speak("不支持时不应抛错"), false);
  assert.equal(controller.isSpeaking(), false);
  // stop 与 dispose 也必须安全。
  controller.stop();
  controller.dispose();
});

test("空白内容不触发朗读", async () => {
  const { createSpeechController } = await import(SPEECH_MODULE);
  const env = createSpeechEnv();
  const controller = createSpeechController({ windowRef: env.windowRef });

  assert.equal(controller.speak("   \n  "), false);
  assert.equal(controller.speak("```\ncode only\n```"), false, "纯代码块没有可读文本");
  assert.equal(env.spoken.length, 0);
  assert.equal(controller.isSpeaking(), false);
});
