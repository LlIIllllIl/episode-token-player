"use strict";

const MAX_IP_LENGTH = 255;
const MAX_METHOD_LENGTH = 16;
const MAX_STATUS_CODE = 65535;
const MAX_DURATION_MS = 4294967295;

function cleanText(value, fallback, maxLength) {
  const text = String(value ?? fallback);
  return text.slice(0, maxLength);
}

function cleanUnsignedInteger(value, label, maxValue) {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 0 || number > maxValue) {
    throw new Error(`${label}不正确`);
  }

  return number;
}

function normalizeAccessLogEntry(entry) {
  if (!entry || typeof entry !== "object") {
    throw new Error("访问日志不能为空");
  }

  const occurredAt = Date.parse(entry.time);
  if (!Number.isSafeInteger(occurredAt) || occurredAt < 0) {
    throw new Error("访问日志时间不正确");
  }

  const params = JSON.stringify(entry.params ?? {});
  if (params === undefined) {
    throw new Error("访问日志参数不正确");
  }

  return {
    occurredAt,
    ip: cleanText(entry.ip, "unknown", MAX_IP_LENGTH),
    method: cleanText(entry.method, "GET", MAX_METHOD_LENGTH),
    path: String(entry.path || "/"),
    params,
    statusCode: cleanUnsignedInteger(entry.statusCode, "访问日志状态码", MAX_STATUS_CODE),
    durationMs: cleanUnsignedInteger(entry.durationMs, "访问日志耗时", MAX_DURATION_MS),
    closedEarly: entry.closedEarly ? 1 : 0,
  };
}

function createAccessLogStore({ pool }) {
  if (!pool) {
    throw new Error("access log store requires a MySQL pool");
  }
  const pendingWrites = new Set();

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS access_logs (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        occurred_at BIGINT UNSIGNED NOT NULL,
        ip VARCHAR(255) NOT NULL,
        method VARCHAR(16) NOT NULL,
        path TEXT NOT NULL,
        params JSON NOT NULL,
        status_code SMALLINT UNSIGNED NOT NULL,
        duration_ms INT UNSIGNED NOT NULL,
        closed_early TINYINT(1) NOT NULL DEFAULT 0,
        PRIMARY KEY (id),
        KEY access_logs_occurred_at_idx (occurred_at),
        KEY access_logs_path_occurred_at_idx (path(191), occurred_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  function append(entry) {
    const normalized = normalizeAccessLogEntry(entry);
    const writePromise = Promise.resolve(pool.execute(
      `INSERT INTO access_logs (
        occurred_at, ip, method, path, params,
        status_code, duration_ms, closed_early
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        normalized.occurredAt,
        normalized.ip,
        normalized.method,
        normalized.path,
        normalized.params,
        normalized.statusCode,
        normalized.durationMs,
        normalized.closedEarly,
      ],
    )).then(() => undefined);

    pendingWrites.add(writePromise);
    void writePromise.then(
      () => pendingWrites.delete(writePromise),
      () => pendingWrites.delete(writePromise),
    );
    return writePromise;
  }

  async function flush() {
    while (pendingWrites.size > 0) {
      await Promise.allSettled([...pendingWrites]);
    }
  }

  return {
    append,
    flush,
    initialize,
  };
}

module.exports = {
  createAccessLogStore,
  normalizeAccessLogEntry,
};
