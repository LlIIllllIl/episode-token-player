// 聊天气泡用的极简 Markdown 渲染。
// 解析阶段只产出纯数据结构，DOM 构建只用 createElement/createTextNode，
// 模型输出永远不进 innerHTML，从结构上杜绝脚本注入。
// 覆盖角色对话实际会输出的子集：标题、粗斜体、行内代码、围栏代码块、
// 有序/无序列表、引用、分隔线、链接（仅 http/https）。

const HR_PATTERN = /^ {0,3}([-*_])\s*(?:\1\s*){2,}$/;
const HEADING_PATTERN = /^ {0,3}(#{1,6})\s+(.*)$/;
const QUOTE_PREFIX = /^ {0,3}>/;
const BULLET_PATTERN = /^ {0,3}[-*+]\s+(.*)$/;
const ORDERED_PATTERN = /^ {0,3}(\d{1,9})[.)、]\s+(.*)$/;
const FENCE_PATTERN = /^ {0,3}```/;

function isSpecialLine(line) {
  return FENCE_PATTERN.test(line)
    || HR_PATTERN.test(line)
    || HEADING_PATTERN.test(line)
    || QUOTE_PREFIX.test(line)
    || BULLET_PATTERN.test(line)
    || ORDERED_PATTERN.test(line);
}

function parseBlocks(lines) {
  const blocks = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "") {
      index += 1;
      continue;
    }

    if (FENCE_PATTERN.test(line)) {
      const codeLines = [];
      index += 1;
      // 流式期间围栏可能尚未闭合：把已到达的行都当代码渲染，等闭合符到了自然收尾。
      while (index < lines.length && !FENCE_PATTERN.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) {
        index += 1;
      }
      blocks.push({ type: "code", lines: codeLines });
      continue;
    }

    if (HR_PATTERN.test(line)) {
      blocks.push({ type: "hr" });
      index += 1;
      continue;
    }

    const heading = line.match(HEADING_PATTERN);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, inline: heading[2] });
      index += 1;
      continue;
    }

    if (QUOTE_PREFIX.test(line)) {
      const quoteLines = [];
      while (index < lines.length && QUOTE_PREFIX.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^ {0,3}> ?/, ""));
        index += 1;
      }
      blocks.push({ type: "quote", lines: quoteLines.filter((quoteLine) => quoteLine.trim() !== "") });
      continue;
    }

    const firstBullet = line.match(BULLET_PATTERN);
    const firstOrdered = line.match(ORDERED_PATTERN);
    if (firstBullet || firstOrdered) {
      const ordered = Boolean(firstOrdered);
      const start = ordered ? Number(firstOrdered[1]) : 1;
      const items = [];
      while (index < lines.length) {
        const item = ordered ? lines[index].match(ORDERED_PATTERN) : lines[index].match(BULLET_PATTERN);
        if (!item) {
          break;
        }
        items.push(item[ordered ? 2 : 1]);
        index += 1;
      }
      blocks.push({ type: "list", ordered, start, items });
      continue;
    }

    const paragraphLines = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() !== "" && !isSpecialLine(lines[index])) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    blocks.push({ type: "paragraph", lines: paragraphLines });
  }

  return blocks;
}

export function parseMarkdown(text) {
  const normalized = String(text || "").replace(/\r\n?/g, "\n");
  return parseBlocks(normalized.split("\n"));
}

function isWordCharacter(character) {
  return /[A-Za-z0-9_]/.test(character);
}

export function parseInline(text) {
  const source = String(text || "");
  const nodes = [];
  let buffer = "";
  let index = 0;

  const flush = () => {
    if (buffer) {
      nodes.push({ type: "text", text: buffer });
      buffer = "";
    }
  };

  while (index < source.length) {
    const rest = source.slice(index);

    if (rest.startsWith("`")) {
      const close = source.indexOf("`", index + 1);
      if (close !== -1) {
        flush();
        nodes.push({ type: "code", text: source.slice(index + 1, close) });
        index = close + 1;
        continue;
      }
    }

    let matchedSpan = false;
    for (const marker of ["**", "__", "~~"]) {
      if (!rest.startsWith(marker)) {
        continue;
      }
      const close = source.indexOf(marker, index + marker.length);
      // 跨度必须非空且不成对出现在同一位置，避免未闭合的 ** 退化成空标记节点。
      if (close > index + marker.length) {
        flush();
        const type = marker === "~~" ? "strikethrough" : "strong";
        nodes.push({ type, children: parseInline(source.slice(index + marker.length, close)) });
        index = close + marker.length;
        matchedSpan = true;
        break;
      }
    }
    if (matchedSpan) {
      continue;
    }

    if (rest.startsWith("[")) {
      const match = rest.match(/^\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/);
      if (match) {
        flush();
        nodes.push({ type: "link", href: match[2], children: parseInline(match[1]) });
        index += match[0].length;
        continue;
      }
    }

    const character = source[index];
    if (character === "*" || character === "_") {
      // 下划线只接受词外边界，避免把 URL 或 snake_case 里的下划线当斜体。
      const intraword = character === "_"
        && index > 0
        && isWordCharacter(source[index - 1])
        && index + 1 < source.length
        && isWordCharacter(source[index + 1]);
      const close = intraword ? -1 : source.indexOf(character, index + 1);
      if (close > index + 1) {
        flush();
        nodes.push({ type: "emphasis", children: parseInline(source.slice(index + 1, close)) });
        index = close + 1;
        continue;
      }
    }

    buffer += character;
    index += 1;
  }

  flush();
  return nodes;
}

function buildInline(nodes, doc) {
  const elements = [];
  for (const node of nodes) {
    if (node.type === "text") {
      elements.push(doc.createTextNode(node.text));
    } else if (node.type === "code") {
      const code = doc.createElement("code");
      code.textContent = node.text;
      elements.push(code);
    } else if (node.type === "strong" || node.type === "emphasis" || node.type === "strikethrough") {
      const tag = node.type === "strong" ? "strong" : node.type === "emphasis" ? "em" : "del";
      const element = doc.createElement(tag);
      element.append(...buildInline(node.children, doc));
      elements.push(element);
    } else if (node.type === "link") {
      const anchor = doc.createElement("a");
      anchor.href = node.href;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer nofollow";
      anchor.append(...buildInline(node.children, doc));
      elements.push(anchor);
    }
  }
  return elements;
}

function appendLinesWithBreaks(element, lines, doc) {
  lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) {
      element.append(doc.createElement("br"));
    }
    element.append(...buildInline(parseInline(line), doc));
  });
}

function buildBlocks(blocks, doc) {
  const elements = [];
  for (const block of blocks) {
    if (block.type === "paragraph") {
      const paragraph = doc.createElement("p");
      appendLinesWithBreaks(paragraph, block.lines, doc);
      elements.push(paragraph);
    } else if (block.type === "heading") {
      const heading = doc.createElement("p");
      heading.className = "md-heading";
      const strong = doc.createElement("strong");
      strong.append(...buildInline(parseInline(block.inline), doc));
      heading.append(strong);
      elements.push(heading);
    } else if (block.type === "code") {
      const pre = doc.createElement("pre");
      pre.className = "md-code";
      const code = doc.createElement("code");
      code.textContent = block.lines.join("\n");
      pre.append(code);
      elements.push(pre);
    } else if (block.type === "list") {
      const list = doc.createElement(block.ordered ? "ol" : "ul");
      if (block.ordered && block.start !== 1) {
        list.start = block.start;
      }
      block.items.forEach((item) => {
        const listItem = doc.createElement("li");
        listItem.append(...buildInline(parseInline(item), doc));
        list.append(listItem);
      });
      elements.push(list);
    } else if (block.type === "quote") {
      const quote = doc.createElement("blockquote");
      quote.className = "md-quote";
      const paragraph = doc.createElement("p");
      appendLinesWithBreaks(paragraph, block.lines, doc);
      quote.append(paragraph);
      elements.push(quote);
    } else if (block.type === "hr") {
      const rule = doc.createElement("hr");
      rule.className = "md-hr";
      elements.push(rule);
    }
  }
  return elements;
}

export function renderMarkdownInto(element, text) {
  const doc = element.ownerDocument;
  element.replaceChildren(...buildBlocks(parseMarkdown(text), doc));
  return element;
}
