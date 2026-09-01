"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

class FakeClock {
  constructor() {
    this.now = 0;
    this.nextId = 1;
    this.timers = new Map();
  }

  setTimeout(callback, delay = 0) {
    const id = this.nextId++;
    this.timers.set(id, {
      callback,
      dueAt: this.now + Math.max(0, Number(delay) || 0),
    });
    return id;
  }

  clearTimeout(id) {
    this.timers.delete(id);
  }

  tick(milliseconds) {
    const target = this.now + milliseconds;
    while (true) {
      const next = [...this.timers.entries()]
        .filter(([, timer]) => timer.dueAt <= target)
        .sort((left, right) => left[1].dueAt - right[1].dueAt || left[0] - right[0])[0];
      if (!next) {
        break;
      }

      const [id, timer] = next;
      this.timers.delete(id);
      this.now = timer.dueAt;
      timer.callback();
    }
    this.now = target;
  }
}

class BrowserEventTarget {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, listener, options = {}) {
    const listeners = this.listeners.get(type) || [];
    listeners.push({
      listener,
      capture: typeof options === "boolean" ? options : Boolean(options.capture),
    });
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener, options = {}) {
    const capture = typeof options === "boolean" ? options : Boolean(options.capture);
    const listeners = this.listeners.get(type) || [];
    this.listeners.set(type, listeners.filter((entry) => (
      entry.listener !== listener || entry.capture !== capture
    )));
  }

  dispatchEvent(event) {
    const listeners = [...(this.listeners.get(event.type) || [])];
    for (const capture of [true, false]) {
      for (const entry of listeners) {
        if (entry.capture === capture) {
          entry.listener.call(this, event);
        }
      }
    }
    return true;
  }

  listenersFor(type) {
    return (this.listeners.get(type) || []).map((entry) => entry.listener);
  }
}

class FakePlayer extends EventTarget {
  constructor() {
    super();
    this.assignments = [];
    this.autoPlay = false;
    this.autoplay = false;
    this.currentTime = 0;
    this.playCalls = 0;
    this._src = "";
  }

  get src() {
    return this._src;
  }

  set src(value) {
    this._src = value;
    this.assignments.push(value);
  }

  play() {
    this.playCalls += 1;
    return Promise.resolve();
  }
}

function dispatch(target, type, detail) {
  const event = new Event(type);
  if (arguments.length >= 3) {
    Object.defineProperty(event, "detail", { value: detail });
  }
  target.dispatchEvent(event);
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

async function loadRecoveryModule() {
  return import("../public/assets/js/services/hls-seek-recovery.js");
}

function createManagedMediaSourceHarness(ManagedMediaSource, { attached = true } = {}) {
  class FakeHls {
    static Events = {
      MEDIA_ATTACHING: "hlsMediaAttaching",
      MEDIA_DETACHING: "hlsMediaDetaching",
    };

    constructor() {
      this.bufferingEnabled = true;
      this.pauseCalls = 0;
      this.resumeCalls = 0;
      this.bufferController = {
        appendSource: true,
        mediaSource: null,
        _onEndStreaming: () => this.pauseBuffering(),
      };
      this.listeners = new Map();
      this.on(FakeHls.Events.MEDIA_ATTACHING, (event, data) => {
        this.unbindManagedMediaSource();
        this.bufferController.mediaSource = data.mediaSource;
        this.bindManagedMediaSource();
      });
      this.on(FakeHls.Events.MEDIA_DETACHING, () => {
        this.unbindManagedMediaSource();
        this.bufferController.mediaSource = null;
      });
      this.handleStartStreaming = () => this.resumeBuffering();
    }

    on(type, listener) {
      const listeners = this.listeners.get(type) || [];
      listeners.push(listener);
      this.listeners.set(type, listeners);
    }

    off(type, listener) {
      const listeners = this.listeners.get(type) || [];
      this.listeners.set(type, listeners.filter((entry) => entry !== listener));
    }

    trigger(type, data) {
      for (const listener of [...(this.listeners.get(type) || [])]) {
        listener(type, data);
      }
    }

    pauseBuffering() {
      this.pauseCalls += 1;
      this.bufferingEnabled = false;
    }

    resumeBuffering() {
      this.resumeCalls += 1;
      this.bufferingEnabled = true;
    }

    bindManagedMediaSource() {
      const mediaSource = this.bufferController.mediaSource;
      if (!(mediaSource instanceof ManagedMediaSource)) {
        return;
      }
      mediaSource.addEventListener(
        "endstreaming",
        this.bufferController._onEndStreaming,
      );
      mediaSource.addEventListener("startstreaming", this.handleStartStreaming);
    }

    unbindManagedMediaSource() {
      const mediaSource = this.bufferController.mediaSource;
      if (!(mediaSource instanceof ManagedMediaSource)) {
        return;
      }
      mediaSource.removeEventListener(
        "endstreaming",
        this.bufferController._onEndStreaming,
      );
      mediaSource.removeEventListener("startstreaming", this.handleStartStreaming);
    }

    attach(mediaSource) {
      this.trigger(FakeHls.Events.MEDIA_ATTACHING, { mediaSource });
    }

    detach() {
      this.trigger(FakeHls.Events.MEDIA_DETACHING);
    }
  }

  const hls = new FakeHls();
  const mediaSource = new ManagedMediaSource();
  if (attached) {
    hls.attach(mediaSource);
  }
  return { hls, mediaSource };
}

function createHarness(createMonitor, policyOverrides = {}) {
  const target = new EventTarget();
  const clock = new FakeClock();
  const state = {
    currentTime: 40,
    duration: 600,
    paused: false,
    ended: false,
    seeking: false,
    hasHls: true,
    bufferingEnabled: true,
  };
  const calls = {
    restart: [],
    reload: [],
    errors: [],
  };
  const policy = {
    seekSettleMs: 250,
    initialStallMs: 8_000,
    restartGraceMs: 6_000,
    reloadGraceMs: 12_000,
    progressSeconds: 0.25,
    endToleranceSeconds: 1,
    providerResetTimeoutMs: 250,
    stallProbeMs: 1_000,
    ...policyOverrides,
  };
  const monitor = createMonitor({
    target,
    readState: () => ({ ...state }),
    restartLoad: (payload) => {
      calls.restart.push(payload);
      return true;
    },
    reloadSource: (payload) => {
      calls.reload.push(payload);
      return true;
    },
    onExhausted: (error, session) => calls.errors.push({ error, session }),
    setTimeoutFn: clock.setTimeout.bind(clock),
    clearTimeoutFn: clock.clearTimeout.bind(clock),
    nowFn: () => clock.now,
    policy,
  });
  monitor.activate("source-1");

  return { target, clock, state, calls, monitor, policy };
}

function beginStalledSeek(harness) {
  dispatch(harness.target, "seeking");
  dispatch(harness.target, "seeked");
  harness.clock.tick(harness.policy.seekSettleMs);
  dispatch(harness.target, "waiting");
}

test("重复 MMS endstreaming 暂停仍只允许一次 seek 恢复", async () => {
  const { createManagedMediaSourceSeekRecovery } = await loadRecoveryModule();
  class FakeManagedMediaSource extends BrowserEventTarget {}
  const { hls, mediaSource } = createManagedMediaSourceHarness(FakeManagedMediaSource);
  const recovery = createManagedMediaSourceSeekRecovery(hls, {
    ManagedMediaSource: FakeManagedMediaSource,
  });

  dispatch(mediaSource, "endstreaming");
  dispatch(mediaSource, "endstreaming");
  assert.equal(hls.bufferingEnabled, false);
  assert.equal(recovery.resumeForSeek(), true, "重复事件不能撤销尚未消费的 MMS 资格");
  assert.equal(hls.resumeCalls, 1);
  assert.equal(hls.bufferingEnabled, true);
  assert.equal(recovery.resumeForSeek(), false, "一次 endstreaming 资格只能消费一次");
  assert.equal(hls.resumeCalls, 1);

  recovery.dispose();
});

test("MMS 上的 interstitial 或直接暂停不会被 seek 擅自恢复", async () => {
  const { createManagedMediaSourceSeekRecovery } = await loadRecoveryModule();
  class FakeManagedMediaSource extends BrowserEventTarget {}
  const { hls, mediaSource } = createManagedMediaSourceHarness(FakeManagedMediaSource);
  const recovery = createManagedMediaSourceSeekRecovery(hls, {
    ManagedMediaSource: FakeManagedMediaSource,
  });

  hls.pauseBuffering();
  assert.equal(recovery.resumeForSeek(), false);
  assert.equal(hls.resumeCalls, 0);

  hls.resumeBuffering();
  dispatch(mediaSource, "endstreaming");
  hls.pauseBuffering();
  assert.equal(
    recovery.resumeForSeek(),
    false,
    "endstreaming 后的另一次主动 pause 必须撤销恢复资格",
  );

  recovery.dispose();
});

test("MMS startstreaming 会撤销尚未消费的 seek 恢复资格", async () => {
  const { createManagedMediaSourceSeekRecovery } = await loadRecoveryModule();
  class FakeManagedMediaSource extends BrowserEventTarget {}
  const { hls, mediaSource } = createManagedMediaSourceHarness(FakeManagedMediaSource);
  const recovery = createManagedMediaSourceSeekRecovery(hls, {
    ManagedMediaSource: FakeManagedMediaSource,
  });

  dispatch(mediaSource, "endstreaming");
  dispatch(mediaSource, "startstreaming");
  assert.equal(hls.bufferingEnabled, true);
  assert.equal(recovery.resumeForSeek(), false);
  assert.equal(hls.resumeCalls, 1, "只应记录 hls.js 自己处理 startstreaming 的恢复");

  recovery.dispose();
});

test("MMS tracker 支持 detach 后重新 attach，且旧 MediaSource 不再生效", async () => {
  const { createManagedMediaSourceSeekRecovery } = await loadRecoveryModule();
  class FakeManagedMediaSource extends BrowserEventTarget {}
  const { hls, mediaSource: firstMediaSource } = createManagedMediaSourceHarness(
    FakeManagedMediaSource,
    { attached: false },
  );
  const recovery = createManagedMediaSourceSeekRecovery(hls, {
    ManagedMediaSource: FakeManagedMediaSource,
  });

  hls.attach(firstMediaSource);
  dispatch(firstMediaSource, "endstreaming");
  assert.equal(hls.bufferingEnabled, false);

  hls.detach();
  assert.equal(recovery.resumeForSeek(), false, "detach 必须清除旧源尚未消费的资格");
  hls.resumeBuffering();
  dispatch(firstMediaSource, "endstreaming");
  assert.equal(hls.bufferingEnabled, true, "detach 后 hls.js 与 tracker 都应解绑旧 MediaSource");

  const secondMediaSource = new FakeManagedMediaSource();
  hls.attach(secondMediaSource);
  assert.equal(recovery.resumeForSeek(), false, "attach 新源不能继承旧源资格");
  dispatch(secondMediaSource, "endstreaming");
  assert.equal(recovery.resumeForSeek(), true);

  recovery.dispose();
});

test("MMS tracker dispose 会恢复原方法并解绑事件", async () => {
  const { createManagedMediaSourceSeekRecovery } = await loadRecoveryModule();
  class FakeManagedMediaSource extends BrowserEventTarget {}
  const { hls, mediaSource } = createManagedMediaSourceHarness(FakeManagedMediaSource);
  const originalPauseBuffering = hls.pauseBuffering;
  const originalResumeBuffering = hls.resumeBuffering;
  const originalEndStreaming = hls.bufferController._onEndStreaming;
  const recovery = createManagedMediaSourceSeekRecovery(hls, {
    ManagedMediaSource: FakeManagedMediaSource,
  });

  assert.notEqual(hls.pauseBuffering, originalPauseBuffering);
  assert.notEqual(hls.resumeBuffering, originalResumeBuffering);
  assert.notEqual(hls.bufferController._onEndStreaming, originalEndStreaming);
  assert.deepEqual(mediaSource.listenersFor("endstreaming"), [
    hls.bufferController._onEndStreaming,
  ]);

  recovery.dispose();
  assert.equal(hls.pauseBuffering, originalPauseBuffering);
  assert.equal(hls.resumeBuffering, originalResumeBuffering);
  assert.equal(hls.bufferController._onEndStreaming, originalEndStreaming);
  assert.deepEqual(
    mediaSource.listenersFor("endstreaming"),
    [originalEndStreaming],
    "dispose 必须恢复已挂载 MediaSource 上的原 listener 身份",
  );

  dispatch(mediaSource, "endstreaming");
  assert.equal(hls.bufferingEnabled, false, "dispose 不应破坏 hls.js 原有的 MMS listener");
  assert.equal(recovery.resumeForSeek(), false);
  hls.detach();
  hls.resumeBuffering();
  dispatch(mediaSource, "endstreaming");
  assert.equal(hls.bufferingEnabled, true, "detach 后旧 MediaSource 不得残留 wrapper listener");
  recovery.dispose();
});

test("普通 MSE、无 MMS 或不完整 hls 实例不创建 tracker", async () => {
  const { createManagedMediaSourceSeekRecovery } = await loadRecoveryModule();
  class FakeManagedMediaSource extends BrowserEventTarget {}
  const { hls } = createManagedMediaSourceHarness(FakeManagedMediaSource);
  hls.bufferController.mediaSource = new EventTarget();

  const ordinaryRecovery = createManagedMediaSourceSeekRecovery(hls, {
    ManagedMediaSource: FakeManagedMediaSource,
  });
  assert.ok(ordinaryRecovery, "实例配置为 MMS 时应保留 tracker，等待后续重新 attach");
  hls.pauseBuffering();
  assert.equal(ordinaryRecovery.resumeForSeek(), false);
  ordinaryRecovery.dispose();

  hls.bufferController.appendSource = false;
  assert.equal(
    createManagedMediaSourceSeekRecovery(hls, {
      ManagedMediaSource: FakeManagedMediaSource,
    }),
    null,
    "普通 MSE 实例必须 fail closed",
  );
  hls.bufferController.appendSource = true;
  const originalEndStreaming = hls.bufferController._onEndStreaming;
  hls.bufferController._onEndStreaming = null;
  assert.equal(
    createManagedMediaSourceSeekRecovery(hls, {
      ManagedMediaSource: FakeManagedMediaSource,
    }),
    null,
    "hls.js 私有回调形状变化时必须 fail closed",
  );
  hls.bufferController._onEndStreaming = originalEndStreaming;

  assert.equal(
    createManagedMediaSourceSeekRecovery(hls, { ManagedMediaSource: undefined }),
    null,
  );
  assert.equal(
    createManagedMediaSourceSeekRecovery({ resumeBuffering() {} }, {
      ManagedMediaSource: FakeManagedMediaSource,
    }),
    null,
  );
  assert.equal(createManagedMediaSourceSeekRecovery(null, {
    ManagedMediaSource: FakeManagedMediaSource,
  }), null);
});

test("正常 seek 产生进展时不会触发恢复", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  beginStalledSeek(harness);
  harness.state.currentTime += 0.1;
  dispatch(harness.target, "time-update", { currentTime: harness.state.currentTime });
  harness.state.currentTime += 0.2;
  dispatch(harness.target, "time-update", { currentTime: harness.state.currentTime });
  harness.clock.tick(60_000);

  assert.deepEqual(harness.calls.restart, []);
  assert.deepEqual(harness.calls.reload, []);
  assert.deepEqual(harness.calls.errors, []);
});

test("暂停、无卡顿证据和接近结尾时不恢复", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();

  const paused = createHarness(createHlsSeekRecoveryMonitor);
  paused.state.paused = true;
  dispatch(paused.target, "seeking");
  dispatch(paused.target, "seeked");
  dispatch(paused.target, "waiting");
  paused.clock.tick(60_000);
  assert.equal(paused.calls.restart.length, 0);

  const noEvidence = createHarness(createHlsSeekRecoveryMonitor);
  dispatch(noEvidence.target, "seeking");
  dispatch(noEvidence.target, "seeked");
  noEvidence.clock.tick(60_000);
  assert.equal(noEvidence.calls.restart.length, 0);

  const nearEnd = createHarness(createHlsSeekRecoveryMonitor);
  nearEnd.state.currentTime = 599.25;
  beginStalledSeek(nearEnd);
  nearEnd.clock.tick(60_000);
  assert.equal(nearEnd.calls.restart.length, 0);
});

test("无 waiting 事件且 seek 持续未完成时也会恢复", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  dispatch(harness.target, "media-seek-request", 90);
  harness.state.currentTime = 90;
  dispatch(harness.target, "seeking");
  harness.clock.tick(harness.policy.seekSettleMs);
  harness.clock.tick(harness.policy.stallProbeMs * 2);
  assert.equal(harness.calls.restart.length, 0, "轮询只建立证据，仍应保留初始宽限期");

  harness.clock.tick(harness.policy.initialStallMs);
  assert.equal(harness.calls.restart.length, 1);
  assert.equal(harness.calls.restart[0].time, 40, "应从 seek 前时间恢复，而不是卡死目标点");
});

test("显式暂停 hls buffering 时看门狗不会间接恢复或重载", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  dispatch(harness.target, "media-seek-request", 90);
  harness.state.currentTime = 90;
  harness.state.bufferingEnabled = false;
  dispatch(harness.target, "seeking");
  harness.clock.tick(harness.policy.seekSettleMs);
  dispatch(harness.target, "waiting");
  harness.clock.tick(120_000);

  assert.deepEqual(harness.calls.restart, []);
  assert.deepEqual(harness.calls.reload, []);
  assert.deepEqual(harness.calls.errors, []);

  harness.state.bufferingEnabled = true;
  dispatch(harness.target, "waiting");
  harness.clock.tick(harness.policy.initialStallMs);
  assert.equal(harness.calls.restart.length, 1, "buffering 恢复后网络停滞仍受看门狗保护");
});

test("restart 回调抑制恢复时不会继续升级到 source reload", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);
  harness.monitor.dispose();
  harness.calls.restart.length = 0;

  const monitor = createHlsSeekRecoveryMonitor({
    target: harness.target,
    readState: () => ({ ...harness.state }),
    restartLoad: (payload) => {
      harness.calls.restart.push(payload);
      harness.state.bufferingEnabled = false;
      return "suppressed";
    },
    reloadSource: (payload) => {
      harness.calls.reload.push(payload);
      return true;
    },
    onExhausted: (error, session) => harness.calls.errors.push({ error, session }),
    setTimeoutFn: harness.clock.setTimeout.bind(harness.clock),
    clearTimeoutFn: harness.clock.clearTimeout.bind(harness.clock),
    nowFn: () => harness.clock.now,
    policy: harness.policy,
  });
  monitor.activate("source-1");

  beginStalledSeek({ ...harness, monitor });
  harness.clock.tick(harness.policy.initialStallMs);
  assert.equal(harness.calls.restart.length, 1);

  harness.clock.tick(120_000);
  assert.deepEqual(harness.calls.reload, []);
  assert.deepEqual(harness.calls.errors, []);
  monitor.dispose();
});

test("慢而活的源：目标位置分片持续返回时不误杀，seek 完成即结束", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  beginStalledSeek(harness);
  dispatch(harness.target, "media-seek-request", 90);
  harness.state.currentTime = 90;
  dispatch(harness.target, "seeking");

  // 每次都差一点点到 8s 看门狗期限，但每次目标位置分片都成功返回：
  // 冷 CDN 的正常慢 seek，不该被 restartLoad 中止在途分片、从零重下。
  for (let round = 0; round < harness.policy.fragGrantLimit + 2; round += 1) {
    harness.clock.tick(harness.policy.initialStallMs - 500);
    dispatch(harness.target, "hls-frag-loaded", {
      frag: { start: 90, duration: 6 },
    });
  }
  assert.equal(harness.calls.restart.length, 0, "分片在返回的慢 seek 不应触发 restartLoad");

  // 分片到齐，播放头终于推进：周期正常结束，此后看门狗不再计时。
  harness.state.currentTime = 90.5;
  dispatch(harness.target, "seeked");
  dispatch(harness.target, "time-update", { currentTime: 90.5 });
  harness.clock.tick(120_000);
  assert.equal(harness.calls.restart.length, 0);
  assert.equal(harness.calls.reload.length, 0);
  assert.equal(harness.calls.errors.length, 0);
});

test("半死源：分片续期有上限，额度耗尽后按原预算恢复", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  beginStalledSeek(harness);
  dispatch(harness.target, "media-seek-request", 90);
  harness.state.currentTime = 90;
  dispatch(harness.target, "seeking");

  for (let round = 0; round < harness.policy.fragGrantLimit; round += 1) {
    harness.clock.tick(harness.policy.initialStallMs - 500);
    dispatch(harness.target, "hls-frag-loaded", {
      frag: { start: 90, duration: 6 },
    });
  }
  assert.equal(harness.calls.restart.length, 0, "额度内分片返回持续续命");

  // 额度耗尽：即使分片仍在慢速返回，也要按完整初始宽限期触发恢复。
  harness.clock.tick(harness.policy.initialStallMs);
  dispatch(harness.target, "hls-frag-loaded", { frag: { start: 90, duration: 6 } });
  assert.equal(harness.calls.restart.length, 1, "超出续期上限后必须恢复");
  assert.equal(harness.calls.restart[0].time, 40);
});

test("旧位置的在途分片完成不构成存活证据，也不消耗续期额度", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  beginStalledSeek(harness);
  dispatch(harness.target, "media-seek-request", 90);
  harness.state.currentTime = 90;
  dispatch(harness.target, "seeking");

  // seek 前旧播放头（40s 附近）的分片完成：不能证明目标位置（90s）可加载。
  harness.clock.tick(harness.policy.initialStallMs - 500);
  dispatch(harness.target, "hls-frag-loaded", { frag: { start: 34, duration: 6 } });
  harness.clock.tick(500);
  assert.equal(harness.calls.restart.length, 1, "旧位置分片返回不能推迟恢复");

  // 没有消耗过额度的目标位置分片：后续一次真实慢 seek 仍可全额续期。
  const slow = createHarness(createHlsSeekRecoveryMonitor);
  beginStalledSeek(slow);
  slow.state.currentTime = 90;
  dispatch(slow.target, "seeking");
  slow.clock.tick(slow.policy.initialStallMs - 500);
  dispatch(slow.target, "hls-frag-loaded", { frag: { start: 34, duration: 6 } });
  slow.clock.tick(300);
  dispatch(slow.target, "hls-frag-loaded", { frag: { start: 90, duration: 6 } });
  slow.clock.tick(slow.policy.initialStallMs - 500);
  assert.equal(slow.calls.restart.length, 0, "旧位置分片未占用目标位置分片的续期额度");
});


test("底层 media seeking 可在缺失 seeked 事件时提供停滞证据", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  harness.state.seeking = true;
  dispatch(harness.target, "seeking");
  dispatch(harness.target, "seeked");
  harness.clock.tick(harness.policy.seekSettleMs + harness.policy.stallProbeMs * 2);
  harness.clock.tick(harness.policy.initialStallMs);

  assert.equal(harness.calls.restart.length, 1);
});

test("seek 已完成且没有浏览器卡顿证据时不误恢复", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  dispatch(harness.target, "seeking");
  dispatch(harness.target, "seeked");
  harness.clock.tick(60_000);

  assert.equal(harness.calls.restart.length, 0);
  assert.equal(harness.calls.reload.length, 0);
  assert.equal(harness.calls.errors.length, 0);
});

test("seek 期间正常进展以及暂停不会触发轮询恢复", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();

  const progressing = createHarness(createHlsSeekRecoveryMonitor);
  dispatch(progressing.target, "seeking");
  progressing.clock.tick(progressing.policy.seekSettleMs);
  progressing.state.currentTime += 0.15;
  progressing.clock.tick(progressing.policy.stallProbeMs);
  progressing.state.currentTime += 0.15;
  dispatch(progressing.target, "time-update", { currentTime: progressing.state.currentTime });
  progressing.clock.tick(60_000);
  assert.equal(progressing.calls.restart.length, 0);

  const paused = createHarness(createHlsSeekRecoveryMonitor);
  dispatch(paused.target, "seeking");
  paused.clock.tick(paused.policy.seekSettleMs);
  paused.state.paused = true;
  dispatch(paused.target, "media-pause-request");
  dispatch(paused.target, "pause");
  paused.clock.tick(60_000);
  assert.equal(paused.calls.restart.length, 0);
});

test("非致命 HLS 分片停滞也可作为恢复证据", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  dispatch(harness.target, "seeking");
  dispatch(harness.target, "seeked");
  harness.clock.tick(harness.policy.seekSettleMs);
  dispatch(harness.target, "hls-error", {
    fatal: false,
    details: "bufferStalledError",
  });
  harness.clock.tick(harness.policy.initialStallMs);

  assert.equal(harness.calls.restart.length, 1);
});

test("完整卡死只重启一次、重载一次并上报一次", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  beginStalledSeek(harness);
  harness.clock.tick(harness.policy.initialStallMs);
  assert.equal(harness.calls.restart.length, 1);
  assert.equal(harness.calls.restart[0].time, 40);

  harness.clock.tick(harness.policy.restartGraceMs);
  await flushPromises();
  assert.equal(harness.calls.reload.length, 1);
  assert.equal(harness.calls.reload[0].time, 40);
  assert.equal(harness.calls.reload[0].shouldResume, true);

  harness.clock.tick(harness.policy.reloadGraceMs);
  assert.equal(harness.calls.errors.length, 1);
  assert.equal(harness.calls.errors[0].error.code, "HLS_SEEK_STALL");
  assert.equal(harness.calls.errors[0].session, "source-1");

  harness.clock.tick(60_000);
  dispatch(harness.target, "waiting");
  assert.equal(harness.calls.restart.length, 1);
  assert.equal(harness.calls.reload.length, 1);
  assert.equal(harness.calls.errors.length, 1);
});

test("播放头往返抖动不会被累计成有效进展", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  beginStalledSeek(harness);
  for (const currentTime of [40.1, 40, 40.1, 40, 40.1]) {
    harness.state.currentTime = currentTime;
    dispatch(harness.target, "time-update", { currentTime });
  }
  harness.clock.tick(harness.policy.initialStallMs);

  assert.equal(harness.calls.restart.length, 1);
});

test("第一阶段或重载后的播放进展会终止当前恢复周期", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();

  const afterRestart = createHarness(createHlsSeekRecoveryMonitor);
  beginStalledSeek(afterRestart);
  afterRestart.clock.tick(afterRestart.policy.initialStallMs);
  afterRestart.state.currentTime += 0.25;
  dispatch(afterRestart.target, "time-update", { currentTime: afterRestart.state.currentTime });
  afterRestart.clock.tick(60_000);
  assert.equal(afterRestart.calls.reload.length, 0);
  assert.equal(afterRestart.calls.errors.length, 0);

  beginStalledSeek(afterRestart);
  afterRestart.clock.tick(afterRestart.policy.initialStallMs);
  assert.equal(afterRestart.calls.restart.length, 2, "独立的新 seek 应取得新恢复预算");

  const afterReload = createHarness(createHlsSeekRecoveryMonitor);
  beginStalledSeek(afterReload);
  afterReload.clock.tick(afterReload.policy.initialStallMs + afterReload.policy.restartGraceMs);
  await flushPromises();
  assert.equal(afterReload.calls.reload.length, 1);
  afterReload.state.currentTime += 0.25;
  dispatch(afterReload.target, "time-update", { currentTime: afterReload.state.currentTime });
  afterReload.clock.tick(60_000);
  assert.equal(afterReload.calls.errors.length, 0);
});

test("重复卡顿证据和连续拖动不会刷新已消耗的恢复预算", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  beginStalledSeek(harness);
  harness.clock.tick(4_000);
  dispatch(harness.target, "waiting");
  harness.clock.tick(3_000);
  dispatch(harness.target, "hls-error", { details: "bufferStalledError" });
  harness.clock.tick(1_000);
  assert.equal(harness.calls.restart.length, 1, "重复证据不能延后第一阶段");

  harness.clock.tick(3_000);
  dispatch(harness.target, "seeking");
  dispatch(harness.target, "seeked");
  harness.clock.tick(harness.policy.seekSettleMs);
  dispatch(harness.target, "stalled");
  harness.clock.tick(2_750);
  await flushPromises();

  assert.equal(harness.calls.restart.length, 1);
  assert.equal(harness.calls.reload.length, 1, "继续拖动不能重新获得完整第二阶段宽限期");
});

test("暂停和页面隐藏会挂起计时并在恢复后给予完整宽限期", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();
  const harness = createHarness(createHlsSeekRecoveryMonitor);

  beginStalledSeek(harness);
  harness.clock.tick(4_000);
  harness.state.paused = true;
  dispatch(harness.target, "pause");
  harness.clock.tick(60_000);
  assert.equal(harness.calls.restart.length, 0);

  harness.state.paused = false;
  dispatch(harness.target, "play");
  harness.clock.tick(harness.policy.initialStallMs - 1);
  assert.equal(harness.calls.restart.length, 0);
  harness.clock.tick(1);
  assert.equal(harness.calls.restart.length, 1);

  const hidden = createHarness(createHlsSeekRecoveryMonitor);
  beginStalledSeek(hidden);
  hidden.clock.tick(4_000);
  hidden.monitor.setVisible(false);
  hidden.clock.tick(60_000);
  assert.equal(hidden.calls.restart.length, 0);
  hidden.monitor.setVisible(true);
  hidden.clock.tick(hidden.policy.initialStallMs);
  assert.equal(hidden.calls.restart.length, 1);
});

test("provider 重载产生的 pause 不会取消最终期限，用户暂停仍会挂起", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();

  let finishReload;
  const internalPause = createHarness(createHlsSeekRecoveryMonitor);
  internalPause.monitor.dispose();
  internalPause.calls.reload.length = 0;
  const monitor = createHlsSeekRecoveryMonitor({
    target: internalPause.target,
    readState: () => ({ ...internalPause.state }),
    restartLoad: (payload) => {
      internalPause.calls.restart.push(payload);
      return true;
    },
    reloadSource: (payload) => {
      internalPause.calls.reload.push(payload);
      return new Promise((resolve) => {
        finishReload = resolve;
      });
    },
    onExhausted: (error) => internalPause.calls.errors.push({ error }),
    setTimeoutFn: internalPause.clock.setTimeout.bind(internalPause.clock),
    clearTimeoutFn: internalPause.clock.clearTimeout.bind(internalPause.clock),
    nowFn: () => internalPause.clock.now,
    policy: internalPause.policy,
  });
  monitor.activate("source-1");
  beginStalledSeek({ ...internalPause, monitor });
  internalPause.clock.tick(
    internalPause.policy.initialStallMs + internalPause.policy.restartGraceMs,
  );
  assert.equal(internalPause.calls.reload.length, 1);

  internalPause.state.paused = true;
  dispatch(internalPause.target, "pause");
  finishReload(true);
  await flushPromises();
  internalPause.clock.tick(internalPause.policy.reloadGraceMs);
  assert.equal(internalPause.calls.errors.length, 1, "内部 pause 不能丢失最终期限");

  const userPause = createHarness(createHlsSeekRecoveryMonitor);
  beginStalledSeek(userPause);
  userPause.clock.tick(userPause.policy.initialStallMs + userPause.policy.restartGraceMs);
  await flushPromises();
  assert.equal(userPause.calls.reload.length, 1);
  userPause.state.paused = true;
  dispatch(userPause.target, "media-pause-request");
  dispatch(userPause.target, "pause");
  userPause.clock.tick(60_000);
  assert.equal(userPause.calls.errors.length, 0, "用户暂停必须挂起最终期限");

  userPause.state.paused = false;
  dispatch(userPause.target, "media-play-request");
  dispatch(userPause.target, "play");
  userPause.clock.tick(userPause.policy.reloadGraceMs);
  assert.equal(userPause.calls.errors.length, 1);
});

test("换源、停用和 dispose 会使旧计时器及异步重载结果失效", async () => {
  const { createHlsSeekRecoveryMonitor } = await loadRecoveryModule();

  const inactive = createHarness(createHlsSeekRecoveryMonitor);
  beginStalledSeek(inactive);
  inactive.monitor.deactivate();
  inactive.clock.tick(60_000);
  assert.equal(inactive.calls.restart.length, 0);

  const disposed = createHarness(createHlsSeekRecoveryMonitor);
  beginStalledSeek(disposed);
  disposed.monitor.dispose();
  disposed.clock.tick(60_000);
  assert.equal(disposed.calls.restart.length, 0);

  let finishReload;
  const pending = createHarness(createHlsSeekRecoveryMonitor);
  pending.monitor.dispose();
  pending.calls.reload.length = 0;
  const monitor = createHlsSeekRecoveryMonitor({
    target: pending.target,
    readState: () => ({ ...pending.state }),
    restartLoad: () => true,
    reloadSource: () => new Promise((resolve) => {
      finishReload = resolve;
    }),
    onExhausted: (error) => pending.calls.errors.push({ error }),
    setTimeoutFn: pending.clock.setTimeout.bind(pending.clock),
    clearTimeoutFn: pending.clock.clearTimeout.bind(pending.clock),
    nowFn: () => pending.clock.now,
    policy: pending.policy,
  });
  monitor.activate("old-source");
  beginStalledSeek({ ...pending, monitor });
  pending.clock.tick(pending.policy.initialStallMs + pending.policy.restartGraceMs);
  monitor.activate("new-source");
  finishReload(true);
  await flushPromises();
  pending.clock.tick(60_000);
  assert.equal(pending.calls.errors.length, 0);
});

test("同 URL reload 先清 source，再原样恢复位置与播放意图", async () => {
  const { forceReloadMediaSource } = await loadRecoveryModule();
  const player = new FakePlayer();
  const source = {
    src: "https://cdn.example/video/index.m3u8?token=a%2Bb&expires=123",
    type: "application/x-mpegurl",
  };
  let current = true;
  const reload = forceReloadMediaSource(player, {
    source,
    time: 87.5,
    shouldResume: true,
    isCurrent: () => current,
    resetTimeoutMs: 1_000,
  });

  assert.equal(player.assignments[0], "");
  dispatch(player, "provider-change", null);
  const cleanup = await reload;
  assert.deepEqual(player.assignments[1], source);
  assert.equal(player.currentTime, 87.5);
  assert.equal(player.playCalls, 0);

  dispatch(player, "can-play");
  assert.equal(player.currentTime, 87.5);
  assert.equal(player.playCalls, 1);
  cleanup();

  const pausedPlayer = new FakePlayer();
  let resumeIntended = true;
  const pausedReload = forceReloadMediaSource(pausedPlayer, {
    source,
    time: 99,
    shouldResume: true,
    shouldResumeNow: () => resumeIntended,
    isCurrent: () => true,
    resetTimeoutMs: 1_000,
  });
  dispatch(pausedPlayer, "provider-change", null);
  const pausedCleanup = await pausedReload;
  resumeIntended = false;
  dispatch(pausedPlayer, "can-play");
  assert.equal(pausedPlayer.playCalls, 0, "reload 期间取消播放意图后不能强制播放");
  pausedCleanup();

  const stalePlayer = new FakePlayer();
  current = true;
  const staleReload = forceReloadMediaSource(stalePlayer, {
    source,
    time: 120,
    shouldResume: true,
    isCurrent: () => current,
    resetTimeoutMs: 1_000,
  });
  current = false;
  dispatch(stalePlayer, "provider-change", null);
  assert.equal(await staleReload, null);
  assert.deepEqual(stalePlayer.assignments, [""]);
});
