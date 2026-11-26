// 统一解析 Playwright：脚本不再绑定某台机器的 npx 缓存路径。
//
// 解析顺序：
//   1. PLAYWRIGHT_MODULE 环境变量（绝对路径，或能 require 的模块名）
//   2. 常规 require("playwright")
//
// 都没找到时给出可执行的修复提示，而不是抛出难以理解的 MODULE_NOT_FOUND。
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export function loadPlaywright() {
  const override = process.env.PLAYWRIGHT_MODULE;
  const candidates = override ? [override, "playwright"] : ["playwright"];

  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch (error) {
      if (error?.code !== "MODULE_NOT_FOUND") {
        throw error;
      }
    }
  }

  throw new Error(
    [
      "找不到 Playwright。任选一种方式提供：",
      "  npm install -D playwright && npx playwright install chromium",
      "  PLAYWRIGHT_MODULE=/absolute/path/to/node_modules/playwright node scripts/verify-xxx.mjs",
    ].join("\n"),
  );
}
