"use strict";

/**
 * 在 Node 测试中直接加载自包含的 TypeScript 模块。
 * 优先使用 Node 内置的 type stripping；旧运行时退回项目自带的 TypeScript 编译器。
 * 仅适用于没有相对 import 的纯模块，避免 data URL 解析不到依赖。
 */

const fs = require("node:fs");
const path = require("node:path");

let stripTypeScriptTypes = null;
try {
  ({ stripTypeScriptTypes } = require("node:module"));
} catch {
  stripTypeScriptTypes = null;
}

const cache = new Map();

function transpileWithTypescript(source, filename) {
  const ts = require("typescript");
  const result = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
      verbatimModuleSyntax: false,
      sourceMap: false,
    },
  });
  return result.outputText;
}

function toJavaScript(source, filename) {
  if (typeof stripTypeScriptTypes === "function") {
    try {
      return stripTypeScriptTypes(source, { mode: "strip" });
    } catch {
      // 含 enum / namespace 等 strip 模式无法处理的语法时走完整转译。
    }
  }
  return transpileWithTypescript(source, filename);
}

async function importTs(relativePath) {
  const absolutePath = path.resolve(__dirname, "../..", relativePath);
  if (!cache.has(absolutePath)) {
    const source = fs.readFileSync(absolutePath, "utf8");
    const javascript = toJavaScript(source, absolutePath);
    const dataUrl = `data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`;
    cache.set(absolutePath, import(dataUrl));
  }
  return cache.get(absolutePath);
}

module.exports = { importTs };
