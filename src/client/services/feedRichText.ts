/**
 * 信息流安全富文本解析器：只产生纯数据结构，不依赖 DOM，也不把内容当 HTML 解析。
 * 所有链接统一经 safeExternalUrl 白名单校验（仅 http/https、无账号凭据）。
 */
import { safeExternalUrl } from "../utils/url";

export type FeedRichInline =
  | { type: "text"; value: string }
  | { type: "link"; href: string; label: string }
  | { type: "strong"; children: FeedRichInline[] }
  | { type: "em"; children: FeedRichInline[] }
  | { type: "code"; value: string }
  | { type: "tag"; value: string }
  | { type: "mention"; value: string };

export type FeedRichBlock =
  | { type: "paragraph"; lines: string[] }
  | { type: "quote"; lines: string[] }
  | { type: "list"; ordered: boolean; start: number; items: string[] }
  | { type: "hr" };

const HR_PATTERN = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE_PATTERN = /^ {0,3}>\s?/;
const BULLET_PATTERN = /^ {0,3}[-*+]\s+(.*)$/;
const ORDERED_PATTERN = /^ {0,3}(\d{1,9})(?:[.)]\s+|、\s*)(.*)$/;

const MD_LINK_PATTERN = /\[([^\]\n]{1,200})\]\(([^)\s]{1,2048})\)/y;
// 只吃 ASCII URL 字符，遇到中文标点 / 汉字立即停止，避免把句读吞进链接。
const BARE_URL_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/iy;
const CODE_PATTERN = /`([^`\n]{1,400})`/y;
const STRONG_PATTERN = /\*\*([^*\n]{1,500})\*\*/y;
const EM_PATTERN = /\*([^*\n]{1,500})\*/y;
const TAG_PATTERN = /#([^\s#，。！？；：、,.!?;:()（）\[\]【】「」《》"'`]{1,24})#?/y;
const MENTION_PATTERN = /@([A-Za-z0-9_一-龥][A-Za-z0-9_\-一-龥]{0,29})/y;

const TRAILING_PUNCTUATION = new Set([
  "。", "，", "、", "！", "？", "；", "：", "…", "·",
  ".", ",", "!", "?", ";", ":", "\"", "'", "”", "’", "】", "」", "》",
]);

function countChar(value: string, char: string): number {
  let count = 0;
  for (const current of value) {
    if (current === char) {
      count += 1;
    }
  }
  return count;
}

/** 剥离裸链末尾的中英文标点与未配对的收尾括号，保留句读字符给正文。 */
function trimBareUrl(raw: string): string {
  let url = raw;
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (TRAILING_PUNCTUATION.has(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ")" || last === "）") {
      const opens = countChar(url, "(") + countChar(url, "（");
      const closes = countChar(url, ")") + countChar(url, "）");
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
      break;
    }
    if (last === "]") {
      if (countChar(url, "]") > countChar(url, "[")) {
        url = url.slice(0, -1);
        continue;
      }
      break;
    }
    if (last === "}") {
      if (countChar(url, "}") > countChar(url, "{")) {
        url = url.slice(0, -1);
        continue;
      }
      break;
    }
    break;
  }
  return url;
}

interface InlineMatch {
  node: FeedRichInline;
  /** 实际消费的字符数；裸链会短于正则匹配长度，尾部标点留回正文。 */
  length: number;
}

interface InlineMatcher {
  pattern: RegExp;
  build: (match: RegExpExecArray, source: string, index: number, depth: number) => InlineMatch | null;
}

function buildMarkdownLink(match: RegExpExecArray): InlineMatch | null {
  const href = safeExternalUrl(match[2]);
  if (!href) {
    return null;
  }
  const label = String(match[1] || "").trim() || href;
  return { node: { type: "link", href, label }, length: match[0].length };
}

function buildBareUrl(match: RegExpExecArray): InlineMatch | null {
  const trimmed = trimBareUrl(match[0]);
  const href = safeExternalUrl(trimmed);
  if (!href) {
    return null;
  }
  return { node: { type: "link", href, label: href }, length: trimmed.length };
}

const INLINE_MATCHERS: InlineMatcher[] = [
  { pattern: MD_LINK_PATTERN, build: (match) => buildMarkdownLink(match) },
  { pattern: BARE_URL_PATTERN, build: (match) => buildBareUrl(match) },
  {
    pattern: CODE_PATTERN,
    build: (match) => ({ node: { type: "code", value: match[1] }, length: match[0].length }),
  },
  {
    pattern: STRONG_PATTERN,
    build: (match, _source, _index, depth) => ({
      node: { type: "strong", children: parseInlineInternal(match[1], depth + 1) },
      length: match[0].length,
    }),
  },
  {
    pattern: EM_PATTERN,
    build: (match, _source, _index, depth) => ({
      node: { type: "em", children: parseInlineInternal(match[1], depth + 1) },
      length: match[0].length,
    }),
  },
  {
    pattern: TAG_PATTERN,
    build: (match) => ({ node: { type: "tag", value: match[1] }, length: match[0].length }),
  },
  {
    pattern: MENTION_PATTERN,
    build: (match, source, index) => {
      // 邮箱 foo@bar.com 中的 @ 不当作提及：前一个字符属于邮箱本地部分时跳过。
      const previous = index > 0 ? source[index - 1] : "";
      if (previous && /[A-Za-z0-9._%+-]/.test(previous)) {
        return null;
      }
      return { node: { type: "mention", value: match[1] }, length: match[0].length };
    },
  },
];

function parseInlineInternal(source: string, depth: number): FeedRichInline[] {
  const text = String(source || "");
  if (!text) {
    return [];
  }
  if (depth > 3) {
    return [{ type: "text", value: text }];
  }

  const nodes: FeedRichInline[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer) {
      nodes.push({ type: "text", value: buffer });
      buffer = "";
    }
  };

  let index = 0;
  while (index < text.length) {
    let consumed = 0;
    for (const matcher of INLINE_MATCHERS) {
      matcher.pattern.lastIndex = index;
      const match = matcher.pattern.exec(text);
      if (!match || match.index !== index) {
        continue;
      }
      const result = matcher.build(match, text, index, depth);
      if (!result || result.length <= 0) {
        continue;
      }
      flush();
      nodes.push(result.node);
      consumed = result.length;
      break;
    }
    if (consumed > 0) {
      index += consumed;
    } else {
      buffer += text[index];
      index += 1;
    }
  }
  flush();
  return nodes;
}

/** 行内解析：链接 / 加粗 / 斜体 / 行内代码 / #话题 / @提及。 */
export function parseFeedInline(source: string): FeedRichInline[] {
  return parseInlineInternal(source, 0);
}

function isSpecialLine(line: string): boolean {
  return HR_PATTERN.test(line)
    || QUOTE_PATTERN.test(line)
    || BULLET_PATTERN.test(line)
    || ORDERED_PATTERN.test(line);
}

/** 块级解析：空行分段、引用、无序/有序列表、分隔线。 */
export function parseFeedRichText(source: string): FeedRichBlock[] {
  const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: FeedRichBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "") {
      index += 1;
      continue;
    }

    if (HR_PATTERN.test(line)) {
      blocks.push({ type: "hr" });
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

    const bullet = line.match(BULLET_PATTERN);
    const ordered = bullet ? null : line.match(ORDERED_PATTERN);
    if (bullet || ordered) {
      const orderedList = Boolean(ordered);
      const start = ordered ? Number(ordered[1]) || 1 : 1;
      const items: string[] = [];
      while (index < lines.length) {
        const item = orderedList
          ? lines[index].match(ORDERED_PATTERN)
          : lines[index].match(BULLET_PATTERN);
        if (!item) {
          break;
        }
        items.push(orderedList ? item[2] : item[1]);
        index += 1;
      }
      blocks.push({ type: "list", ordered: orderedList, start, items });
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

/**
 * 纯文本摘要：供外层是 <button>、不能嵌套 <a> 的卡片使用。
 * 折叠 Markdown 链接、去掉轻量标记与块级前缀，保留话题与提及文字。
 */
export function plainFeedSummary(source: string): string {
  return String(source || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1")
    .replace(/^ {0,3}#{1,6}\s+/gm, "")
    .replace(/^ {0,3}>\s?/gm, "")
    .replace(/^ {0,3}(?:[-*+]\s+|\d{1,9}(?:[.)]\s+|、\s*))/gm, "")
    .replace(/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/gm, " ")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .trim();
}
