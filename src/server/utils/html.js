"use strict";

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function decodeHtml(input) {
  return String(input || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, num) => String.fromCharCode(parseInt(num, 10)));
}

function stripTags(input) {
  return decodeHtml(String(input || "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function stripOuterBookTitleMarks(input) {
  const text = String(input || "").trim();
  if (text.startsWith("《") && text.endsWith("》")) {
    return text.slice(1, -1).trim();
  }
  return text;
}

const DRAMA_NAME_SEO_MARKER_PATTERN = /(?:(?:高清)?完整版在线观看|免费在线观看|免费播放)/;
const PLAIN_DRAMA_NAME_SEO_PATTERN = /^(.*?)(?:(?:电影|电视剧|动漫片|动画片|综艺片|纪录片)\s*)?(?:(?:高清)?完整版在线观看|免费在线观看|免费播放)(?:\s*[-–—|_].*)?$/;

function splitLeadingBookTitle(text) {
  if (!text.startsWith("《")) {
    return null;
  }

  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "《") {
      depth += 1;
    } else if (text[index] === "》") {
      depth -= 1;
      if (depth === 0) {
        return {
          title: text.slice(1, index).trim(),
          suffix: text.slice(index + 1).trim(),
        };
      }
    }
  }

  return null;
}

function normalizeDramaName(input) {
  const text = stripTags(input);
  const leadingBookTitle = splitLeadingBookTitle(text);

  if (leadingBookTitle
    && (!leadingBookTitle.suffix || DRAMA_NAME_SEO_MARKER_PATTERN.test(leadingBookTitle.suffix))) {
    return leadingBookTitle.title;
  }

  const plainSeoTitle = text.match(PLAIN_DRAMA_NAME_SEO_PATTERN)?.[1]
    ?.replace(/\s*[-–—|_·]+\s*$/, "")
    .trim();
  if (plainSeoTitle) {
    return stripOuterBookTitleMarks(plainSeoTitle);
  }

  return stripOuterBookTitleMarks(text);
}

function getAttr(html, name) {
  const pattern = new RegExp(`${name}\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))`, "i");
  const match = String(html || "").match(pattern);
  return decodeHtml(match ? match[1] || match[2] || match[3] || "" : "");
}

function absoluteUrl(rawUrl, base) {
  return new URL(decodeHtml(rawUrl), base).toString();
}

function assertSameOriginPath(rawUrl, origin, allowedPathPattern) {
  let parsed;

  try {
    parsed = new URL(rawUrl, origin);
  } catch {
    throw validationError("URL 格式不正确");
  }

  if (parsed.origin !== origin || !allowedPathPattern.test(parsed.pathname)) {
    throw validationError("只允许解析 tskscn.com 的搜索结果链接");
  }

  return parsed.toString();
}

module.exports = {
  absoluteUrl,
  assertSameOriginPath,
  decodeHtml,
  getAttr,
  normalizeDramaName,
  stripOuterBookTitleMarks,
  stripTags,
};
