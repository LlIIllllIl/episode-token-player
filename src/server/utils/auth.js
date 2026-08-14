"use strict";

const crypto = require("crypto");

function safeCompare(a, b) {
  // 先哈希到等长摘要再比较：直接比较会在长度不等时提前返回，泄露口令长度。
  const left = crypto.createHash("sha256").update(String(a)).digest();
  const right = crypto.createHash("sha256").update(String(b)).digest();

  return crypto.timingSafeEqual(left, right);
}

function getBearerToken(req) {
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer ")) {
    return "";
  }
  const raw = auth.slice("Bearer ".length).trim();
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

module.exports = {
  getBearerToken,
  safeCompare,
};
