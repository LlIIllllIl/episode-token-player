"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

const SCENE_PATH = path.join(__dirname, "../public/assets/js/features/scene-effects.js");

test("背景粒子在播放中暂停 rAF，并在暂停或换源后恢复", async () => {
  const source = await fs.readFile(SCENE_PATH, "utf8");

  // 遮挡判定是唯一的暂停条件来源；新增条件时只改这里，避免各处理器漏同步。
  assert.match(source, /function isCovered\(\) \{\s*return isChatOpen \|\| isPlaying;\s*\}/);
  assert.match(source, /let isPlaying = false;/);

  // rAF 续帧与首次进入都必须过同一道判定。
  assert.match(source, /if \(isCovered\(\)\) \{\s*animationFrame = 0;/);
  assert.match(source, /if \(!reducedMotion\.matches && !document\.hidden && !isCovered\(\)\) \{\s*animationFrame = window\.requestAnimationFrame\(renderScene\)/);

  // 被遮挡时要清掉最后一帧，否则恢复瞬间会闪出旧粒子。
  assert.match(source, /if \(isCovered\(\)\) \{\s*animationFrame = 0;[\s\S]*?context\.clearRect\(0, 0, width, height\);\s*return;/);

  // 三处「取消旧帧 + 条件重启」收敛到 restartAnimation。
  assert.match(source, /function restartAnimation\(\) \{[\s\S]*?window\.cancelAnimationFrame\(animationFrame\)/);
  for (const handler of [
    "handleVisibilityChange",
    "handleChatVisibility",
    "handleMotionPreferenceChange",
    "handlePlaybackActive",
    "handlePlaybackIdle",
  ]) {
    assert.match(
      source,
      new RegExp(`function ${handler}\\([^)]*\\) \\{[\\s\\S]*?restartAnimation\\(\\);\\s*\\}`),
      `${handler} 必须走统一的 restartAnimation`,
    );
  }

  // 挂起时必须在 restartAnimation 里清画布：待处理帧已被取消，renderScene
  // 不会再执行，那里的 clearRect 到不了，最后一帧会冻在画布上。
  assert.match(
    source,
    /function restartAnimation\(\) \{[\s\S]*?if \(isCovered\(\)\) \{\s*context\.clearRect\(0, 0, width, height\);\s*return;\s*\}/,
    "restartAnimation 挂起分支必须清画布并提前返回",
  );
  // 上面已提前返回，reducedMotion 分支无需再判 isCovered，但仍要画一帧静态粒子。
  assert.match(source, /if \(reducedMotion\.matches\) \{\s*renderScene\(\);/);

  assert.match(source, /handlePlaybackActive[\s\S]*?isPlaying = true/);
  assert.match(source, /handlePlaybackIdle[\s\S]*?isPlaying = false/);

  // play 与 playing 都要收：autoplay 场景下 play 可能早于真正出画。
  for (const type of ["play", "playing", "pause", "ended", "emptied"]) {
    assert.match(
      source,
      new RegExp(`playerElement\\.addEventListener\\("${type}", handlePlayback(Active|Idle)\\)`),
      `播放器事件 ${type} 未绑定`,
    );
  }
});
