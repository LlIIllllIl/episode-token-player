"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

// 最小假 DOM：只实现渲染器用到的 append/replaceChildren/textContent/className。
function createFakeDocument() {
  function createNode(tag) {
    return {
      tag,
      children: [],
      className: "",
      attrs: {},
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      set textContent(value) {
        this.children = [{ text: String(value) }];
      },
      get textContent() {
        return this.children.map((child) => child.text ?? child.textContent).join("");
      },
    };
  }

  return {
    createElement: createNode,
    createTextNode: (text) => ({ text: String(text) }),
  };
}

async function loadModule() {
  return import("../public/assets/js/features/mascot-markdown.js");
}

test("块级解析覆盖标题、列表、引用、代码块与分隔线", async () => {
  const { parseMarkdown } = await loadModule();

  const blocks = parseMarkdown([
    "# 标题",
    "",
    "第一段第一行",
    "第一段第二行",
    "",
    "- 甲项",
    "- 乙项",
    "",
    "1. 第一步",
    "2. 第二步",
    "",
    "> 引用一行",
    "",
    "```",
    "const a = 1;",
    "```",
    "",
    "---",
  ].join("\n"));

  assert.deepEqual(blocks.map((block) => block.type), [
    "heading",
    "paragraph",
    "list",
    "list",
    "quote",
    "code",
    "hr",
  ]);
  assert.equal(blocks[0].level, 1);
  assert.deepEqual(blocks[2].items, ["甲项", "乙项"]);
  assert.equal(blocks[2].ordered, false);
  assert.equal(blocks[3].ordered, true);
  assert.equal(blocks[3].start, 1);
  assert.deepEqual(blocks[5].lines, ["const a = 1;"]);
});

test("有序列表起始编号被保留", async () => {
  const { parseMarkdown } = await loadModule();
  const [block] = parseMarkdown("3. 第三\n4. 第四");
  assert.equal(block.ordered, true);
  assert.equal(block.start, 3);
});

test("流式期间未闭合的围栏代码块按代码渲染", async () => {
  const { parseMarkdown } = await loadModule();
  const blocks = parseMarkdown("开头\n```js\nconsole.log(1);");
  assert.equal(blocks[1].type, "code");
  assert.deepEqual(blocks[1].lines, ["console.log(1);"]);
});

test("行内解析支持粗体、斜体、行内代码、删除线与链接", async () => {
  const { parseInline } = await loadModule();

  const nodes = parseInline("a **粗** b *斜* c `码` d ~~删~~ [链接](https://example.com/x)");
  assert.deepEqual(nodes.filter((node) => node.type !== "text").map((node) => node.type), [
    "strong",
    "emphasis",
    "code",
    "strikethrough",
    "link",
  ]);
  assert.equal(nodes.at(-1).href, "https://example.com/x");
});

test("未闭合的标记与词内下划线按原文保留", async () => {
  const { parseInline } = await loadModule();

  const unclosed = parseInline("半个 ** 星号和 _ 下划线");
  assert.equal(unclosed.length, 1);
  assert.equal(unclosed[0].type, "text");

  const snake = parseInline("snake_case_name 保持原样");
  assert.equal(snake.every((node) => node.type === "text"), true);
});

test("非 http(s) 链接不生成 link 节点", async () => {
  const { parseInline } = await loadModule();
  const nodes = parseInline("[点我](javascript:alert(1))");
  assert.equal(nodes.some((node) => node.type === "link"), false);
});

test("渲染只产出安全节点且代码走 textContent", async () => {
  const { renderMarkdownInto } = await loadModule();
  const fakeDoc = createFakeDocument();
  const bubble = { ownerDocument: fakeDoc, ...createFakeDocument().createElement("div") };
  bubble.ownerDocument = fakeDoc;

  renderMarkdownInto(bubble, [
    "看这段：`<img src=x onerror=alert(1)>`",
    "",
    "[安全](https://example.com) 与 [危险](javascript:alert(1))",
    "",
    "```",
    "<script>bad()</script>",
    "```",
  ].join("\n"));

  const tags = [];
  const walk = (node) => {
    if (node.tag) {
      tags.push(node.tag);
      node.children.forEach(walk);
    }
  };
  bubble.children.forEach(walk);

  assert.equal(tags.includes("script"), false);
  assert.equal(tags.filter((tag) => tag === "a").length, 1);
  const codeBlocks = bubble.children.filter((child) => child.tag === "pre");
  assert.equal(codeBlocks.length, 1);
  // 代码块内容通过 textContent 赋值，不可能变成元素节点。
  assert.deepEqual(codeBlocks[0].children[0].children, [{ text: "<script>bad()</script>" }]);
  const anchors = [];
  const collectAnchors = (node) => {
    if (node.tag === "a") {
      anchors.push(node);
    }
    node.children?.forEach(collectAnchors);
  };
  bubble.children.forEach(collectAnchors);
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].href, "https://example.com");
});

test("空输入渲染为空内容", async () => {
  const { renderMarkdownInto } = await loadModule();
  const fakeDoc = createFakeDocument();
  const bubble = createFakeDocument().createElement("div");
  bubble.ownerDocument = fakeDoc;

  renderMarkdownInto(bubble, "");
  assert.deepEqual(bubble.children, []);
});
