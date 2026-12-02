// 纯 DOM 安全 Markdown 渲染器：解析只产生数据结构，DOM 只经
// createElement/createTextNode 构建。模型输出永远不会被当作 HTML 字符串注入。
const FENCE_PATTERN = /^ {0,3}```/;
const HR_PATTERN = /^ {0,3}([-*_])\s*(?:\1\s*){2,}$/;
const HEADING_PATTERN = /^ {0,3}(#{1,6})\s+(.*)$/;
const QUOTE_PATTERN = /^ {0,3}>\s?/;
const BULLET_PATTERN = /^ {0,3}[-*+]\s+(.*)$/;
const ORDERED_PATTERN = /^ {0,3}(\d{1,9})[.)、]\s+(.*)$/;

export type MarkdownBlock =
  | { type: "paragraph"; lines: string[] }
  | { type: "heading"; level: number; inline: string }
  | { type: "code"; lines: string[] }
  | { type: "quote"; lines: string[] }
  | { type: "list"; ordered: boolean; start: number; items: string[] }
  | { type: "hr" };

function isSpecialLine(line: string): boolean {
  return FENCE_PATTERN.test(line)
    || HR_PATTERN.test(line)
    || HEADING_PATTERN.test(line)
    || QUOTE_PATTERN.test(line)
    || BULLET_PATTERN.test(line)
    || ORDERED_PATTERN.test(line);
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "") {
      index += 1;
      continue;
    }

    if (FENCE_PATTERN.test(line)) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !FENCE_PATTERN.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      // 流式输出时围栏可能尚未闭合：已到达的行先按代码渲染。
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

    if (QUOTE_PATTERN.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && QUOTE_PATTERN.test(lines[index])) {
        quoteLines.push(lines[index].replace(QUOTE_PATTERN, ""));
        index += 1;
      }
      blocks.push({ type: "quote", lines: quoteLines });
      continue;
    }

    const firstBullet = line.match(BULLET_PATTERN);
    const firstOrdered = line.match(ORDERED_PATTERN);
    if (firstBullet || firstOrdered) {
      const ordered = Boolean(firstOrdered);
      const start = ordered ? Number(firstOrdered?.[1] || 1) : 1;
      const items: string[] = [];
      while (index < lines.length) {
        const item = ordered
          ? lines[index].match(ORDERED_PATTERN)
          : lines[index].match(BULLET_PATTERN);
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

function safeHref(raw: string): string | null {
  const value = String(raw || "").trim();
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) {
    return null;
  }
  try {
    const url = new URL(value, globalThis.location?.href || "https://starlight.local/");
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|\*[^*\n]+\*)/g;

export function renderInline(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const source = String(text || "");
  let cursor = 0;

  for (const match of source.matchAll(INLINE_PATTERN)) {
    const token = match[0];
    const start = match.index ?? 0;
    if (start > cursor) {
      fragment.append(document.createTextNode(source.slice(cursor, start)));
    }
    cursor = start + token.length;

    if (token.startsWith("**") && token.endsWith("**")) {
      const strong = document.createElement("strong");
      strong.append(document.createTextNode(token.slice(2, -2)));
      fragment.append(strong);
      continue;
    }
    if (token.startsWith("`") && token.endsWith("`")) {
      const code = document.createElement("code");
      code.append(document.createTextNode(token.slice(1, -1)));
      fragment.append(code);
      continue;
    }
    if (token.startsWith("[") && token.includes("](")) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      const href = linkMatch ? safeHref(linkMatch[2]) : null;
      if (linkMatch && href) {
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer nofollow";
        anchor.textContent = linkMatch[1];
        fragment.append(anchor);
      } else {
        fragment.append(document.createTextNode(token));
      }
      continue;
    }
    if (token.startsWith("*") && token.endsWith("*")) {
      const em = document.createElement("em");
      em.append(document.createTextNode(token.slice(1, -1)));
      fragment.append(em);
      continue;
    }
    fragment.append(document.createTextNode(token));
  }

  if (cursor < source.length) {
    fragment.append(document.createTextNode(source.slice(cursor)));
  }
  return fragment;
}

export function renderMarkdown(source: string): DocumentFragment {
  const root = document.createDocumentFragment();
  for (const block of parseMarkdown(source)) {
    switch (block.type) {
      case "paragraph": {
        const paragraph = document.createElement("p");
        block.lines.forEach((line, lineIndex) => {
          if (lineIndex > 0) {
            paragraph.append(document.createElement("br"));
          }
          paragraph.append(renderInline(line));
        });
        root.append(paragraph);
        break;
      }
      case "heading": {
        const level = Math.min(6, Math.max(1, block.level));
        const heading = document.createElement(`h${level}`);
        heading.append(renderInline(block.inline));
        root.append(heading);
        break;
      }
      case "code": {
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = block.lines.join("\n");
        pre.append(code);
        root.append(pre);
        break;
      }
      case "quote": {
        const quote = document.createElement("blockquote");
        block.lines.forEach((line, lineIndex) => {
          if (lineIndex > 0) {
            quote.append(document.createElement("br"));
          }
          quote.append(renderInline(line));
        });
        root.append(quote);
        break;
      }
      case "list": {
        if (block.ordered) {
          const orderedList = document.createElement("ol");
          if (block.start !== 1) {
            orderedList.start = block.start;
          }
          for (const item of block.items) {
            const li = document.createElement("li");
            li.append(renderInline(item));
            orderedList.append(li);
          }
          root.append(orderedList);
          break;
        }
        const list = document.createElement("ul");
        for (const item of block.items) {
          const li = document.createElement("li");
          li.append(renderInline(item));
          list.append(li);
        }
        root.append(list);
        break;
      }
      case "hr": {
        root.append(document.createElement("hr"));
        break;
      }
    }
  }
  return root;
}

export function renderMarkdownInto(element: HTMLElement, source: string): void {
  element.replaceChildren(renderMarkdown(source));
}
