"use strict";

function createHttpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function readJsonBody(req, { maxBytes = 8192 } = {}) {
  return new Promise((resolve, reject) => {
    const declaredLength = Number(req.headers["content-length"] || 0);

    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      req.resume();
      reject(createHttpError(413, "请求内容过大"));
      return;
    }

    let raw = "";
    let size = 0;
    let tooLarge = false;

    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > maxBytes) {
        tooLarge = true;
        raw = "";
        return;
      }

      if (!tooLarge) {
        raw += chunk;
      }
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(createHttpError(413, "请求内容过大"));
        return;
      }

      if (!raw.trim()) {
        reject(createHttpError(400, "请求内容不能为空"));
        return;
      }

      try {
        const data = JSON.parse(raw);
        if (!data || Array.isArray(data) || typeof data !== "object") {
          throw new Error("invalid object");
        }
        resolve(data);
      } catch {
        reject(createHttpError(400, "请求内容不是有效的 JSON 对象"));
      }
    });
    req.on("error", reject);
  });
}

module.exports = {
  readJsonBody,
};
