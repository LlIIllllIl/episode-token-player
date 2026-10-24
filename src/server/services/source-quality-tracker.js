"use strict";

const { createHash } = require("node:crypto");
const {
  normalizeCatalogDetailUrl,
  parseInternalVodDetailRoute,
} = require("../utils/detail-url");

const SOURCE_ID_PATTERN = /^[a-z0-9_-]{1,128}$/;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const MINIMUM_SAMPLES = 5;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const UNAVAILABLE = Symbol("source quality unavailable");

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function normalizeDetailScope(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) {
    throw validationError("片源反馈详情地址不正确");
  }
  const detailUrl = normalizeCatalogDetailUrl(value);
  const route = parseInternalVodDetailRoute(detailUrl);
  if (route && Number.isSafeInteger(route.vodId)) {
    // This is the catalog/provider ID, not detail.sources[].sourceId.
    return { detailUrl, catalogId: `vod:${route.providerId}` };
  }
  throw validationError("片源反馈详情地址不属于允许的片库");
}

function normalizeSourceMetric(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw validationError("片源反馈必须是对象");
  }
  const scope = normalizeDetailScope(input.detailUrl);
  if (typeof input.sourceId !== "string" || !SOURCE_ID_PATTERN.test(input.sourceId)) {
    throw validationError("片源反馈线路 ID 不正确");
  }
  if (input.outcome !== "success" && input.outcome !== "failure") {
    throw validationError("片源反馈结果只支持 success 或 failure");
  }
  if (typeof input.sessionId !== "string" || !SESSION_ID_PATTERN.test(input.sessionId)) {
    throw validationError("片源反馈会话 ID 必须是 16 至 128 位字母、数字、下划线或短横线");
  }
  return {
    ...scope,
    sourceId: input.sourceId,
    outcome: input.outcome,
    sessionId: input.sessionId,
  };
}

function nonnegativeCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0;
}

function sourceHealth(row) {
  const totalSuccess = nonnegativeCount(row?.totalSuccess);
  const totalFailure = nonnegativeCount(row?.totalFailure);
  const samples = totalSuccess + totalFailure;
  // Unknown and undersampled lines keep their original priority. Only demote;
  // never use a small number of successes to promote a line over the default.
  return samples >= MINIMUM_SAMPLES ? totalSuccess / samples : 1;
}

function rankSourcesByHealth(sources, rows) {
  const health = new Map(rows.map((row) => [row.sourceId, sourceHealth(row)]));
  return sources
    .map((source, index) => ({ source, index, score: health.get(source.sourceId) ?? 1 }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ source }) => source);
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function createSourceQualityTracker({
  pool,
  getDetail,
  now = Date.now,
  logger = console,
  readTimeoutMs = 200,
  writeTimeoutMs = 2000,
  maxPendingOperations = 2,
} = {}) {
  if (typeof getDetail !== "function") {
    throw new Error("Source quality tracker requires an unwrapped getDetail function");
  }
  if (
    !Number.isFinite(readTimeoutMs) || readTimeoutMs <= 0
    || !Number.isFinite(writeTimeoutMs) || writeTimeoutMs <= 0
    || !Number.isSafeInteger(maxPendingOperations) || maxPendingOperations < 1
  ) {
    throw new Error("Source quality tracker limits must be positive");
  }

  let pendingOperations = 0;
  let nextCleanupAt = 0;
  let nextWarningAt = 0;

  function warnUnavailable() {
    const at = Number(now());
    if (at < nextWarningAt) return;
    nextWarningAt = at + 60000;
    try {
      logger?.warn?.("片源质量统计暂不可用，已保留原有播放行为");
    } catch {
      // Diagnostic hooks must not interrupt playback either.
    }
  }

  async function bestEffort(operation, timeoutMs) {
    if (!pool || pendingOperations >= maxPendingOperations) return UNAVAILABLE;
    pendingOperations += 1;
    let timer;
    const task = Promise.resolve()
      .then(operation)
      .catch((error) => {
        if (error?.statusCode === 400) throw error;
        warnUnavailable();
        return UNAVAILABLE;
      })
      .finally(() => {
        // A timed-out database call can still be running. Keep its slot until
        // it actually settles rather than building up an unbounded pool queue.
        pendingOperations -= 1;
      });
    try {
      return await Promise.race([
        task,
        new Promise((resolve) => {
          timer = setTimeout(() => {
            warnUnavailable();
            resolve(UNAVAILABLE);
          }, timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function cleanupSessions(at) {
    if (at < nextCleanupAt) return;
    nextCleanupAt = at + 60000;
    try {
      // Durable deduplication survives restarts, but does not retain every
      // playback forever. No in-memory session or all-provider metrics map.
      await pool.execute(
        "DELETE FROM source_quality_sessions WHERE expires_at <= ? ORDER BY expires_at LIMIT 1000",
        [at],
      );
    } catch {
      warnUnavailable();
    }
  }

  async function initialize() {
    const result = await bestEffort(async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS source_quality_metrics (
          catalog_id VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
          source_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
          total_success BIGINT UNSIGNED NOT NULL DEFAULT 0,
          total_failure BIGINT UNSIGNED NOT NULL DEFAULT 0,
          last_failure_at BIGINT UNSIGNED NULL,
          updated_at BIGINT UNSIGNED NOT NULL,
          PRIMARY KEY (catalog_id, source_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS source_quality_sessions (
          session_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
          catalog_id VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
          source_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
          detail_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
          success_reported TINYINT(1) NOT NULL DEFAULT 0,
          failure_reported TINYINT(1) NOT NULL DEFAULT 0,
          expires_at BIGINT UNSIGNED NOT NULL,
          PRIMARY KEY (session_id),
          KEY source_quality_sessions_expiry_idx (expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await cleanupSessions(Number(now()));
      return true;
    }, writeTimeoutMs);
    return result !== UNAVAILABLE;
  }

  async function writeMetric(metric, at) {
    const sessionId = hash(metric.sessionId);
    const detailId = hash(metric.detailUrl);
    const success = Number(metric.outcome === "success");
    const failure = Number(metric.outcome === "failure");
    const connection = await pool.getConnection();
    let transactionStarted = false;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      await connection.execute(`INSERT IGNORE INTO source_quality_sessions (
        session_id, catalog_id, source_id, detail_id, expires_at
      ) VALUES (?, ?, ?, ?, ?)`, [
        sessionId, metric.catalogId, metric.sourceId, detailId, at + SESSION_TTL_MS,
      ]);
      const [sessions] = await connection.execute(`SELECT
        catalog_id AS catalogId, source_id AS sourceId, detail_id AS detailId,
        success_reported AS successReported, failure_reported AS failureReported
        FROM source_quality_sessions WHERE session_id = ? FOR UPDATE`, [sessionId]);
      const session = sessions[0];
      if (!session) throw new Error("Source quality session could not be reserved");
      if (
        session.catalogId !== metric.catalogId
        || session.sourceId !== metric.sourceId
        || session.detailId !== detailId
      ) {
        throw validationError("片源反馈会话与原影片或线路不匹配");
      }
      const duplicate = Number(success ? session.successReported : session.failureReported) === 1;
      if (!duplicate) {
        await connection.execute(`INSERT INTO source_quality_metrics (
          catalog_id, source_id, total_success, total_failure, last_failure_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          total_success = total_success + ?, total_failure = total_failure + ?,
          last_failure_at = IF(?, GREATEST(COALESCE(last_failure_at, 0), ?), last_failure_at),
          updated_at = GREATEST(updated_at, ?)`, [
          metric.catalogId, metric.sourceId, success, failure, failure ? at : null, at,
          success, failure, failure, at, at,
        ]);
        await connection.execute(`UPDATE source_quality_sessions SET
          success_reported = GREATEST(success_reported, ?),
          failure_reported = GREATEST(failure_reported, ?)
          WHERE session_id = ?`, [success, failure, sessionId]);
      }
      await connection.commit();
      return { accepted: !duplicate, duplicate };
    } catch (error) {
      if (transactionStarted) {
        try {
          await connection.rollback();
        } catch {
          warnUnavailable();
        }
      }
      throw error;
    } finally {
      connection.release();
    }
  }

  async function record(input) {
    // Validate before any I/O. Never accept a provider/catalogId supplied by
    // the client: scope is derived exclusively from the canonical detail URL.
    const metric = normalizeSourceMetric(input);
    const result = await bestEffort(async () => {
      const detail = await getDetail(metric.detailUrl);
      if (
        !detail?.sources?.some((source) => source.sourceId === metric.sourceId)
        || normalizeDetailScope(detail.detailUrl).detailUrl !== metric.detailUrl
      ) {
        throw validationError("片源反馈线路不属于该影片");
      }
      const at = Number(now());
      await cleanupSessions(at);
      return writeMetric(metric, at);
    }, writeTimeoutMs);
    return result === UNAVAILABLE
      ? { accepted: false, duplicate: false, reason: "unavailable" }
      : result;
  }

  async function prioritizeDetail(detail, requestedSourceId = "") {
    if (String(requestedSourceId ?? "") || !Array.isArray(detail?.sources) || detail.sources.length < 2) {
      return detail;
    }
    let scope;
    try {
      scope = normalizeDetailScope(detail.detailUrl);
    } catch {
      return detail;
    }
    const sourceIds = [...new Set(detail.sources.map((source) => source.sourceId))]
      .filter((sourceId) => typeof sourceId === "string" && SOURCE_ID_PATTERN.test(sourceId));
    if (sourceIds.length === 0) return detail;
    const rows = await bestEffort(async () => {
      const [metrics] = await pool.execute(`SELECT
        source_id AS sourceId, total_success AS totalSuccess,
        total_failure AS totalFailure, last_failure_at AS lastFailureAt
        FROM source_quality_metrics WHERE catalog_id = ?
        AND source_id IN (${sourceIds.map(() => "?").join(", ")})`, [scope.catalogId, ...sourceIds]);
      return metrics;
    }, readTimeoutMs);
    if (rows === UNAVAILABLE || !Array.isArray(rows)) return detail;
    // Detail objects belong to the upstream TTL cache. Never mutate them or
    // their sources; an explicit import must still see the original order.
    return { ...detail, sources: rankSourcesByHealth(detail.sources, rows) };
  }

  function wrapCatalogService(catalogService) {
    return {
      ...catalogService,
      async getDetail(...args) {
        return prioritizeDetail(await catalogService.getDetail(...args));
      },
      async importSource(detailUrl, requestedSourceId = "", dramaName = "") {
        if (String(requestedSourceId ?? "")) {
          return catalogService.importSource(detailUrl, requestedSourceId, dramaName);
        }
        // Importing only parses a playlist, not media. Start with the existing
        // default and only re-import when health actually changes that choice.
        const imported = await catalogService.importSource(detailUrl, requestedSourceId, dramaName);
        const ranked = await prioritizeDetail(imported);
        const preferredSourceId = ranked?.sources?.[0]?.sourceId;
        if (!preferredSourceId || preferredSourceId === imported.sourceId) return ranked;
        try {
          const selected = await catalogService.importSource(detailUrl, preferredSourceId, dramaName);
          // Reorder the actual returned summaries, not possibly stale cached
          // objects from the first import (the catalog can refresh in between).
          const order = new Map(ranked.sources.map((source, index) => [source.sourceId, index]));
          return {
            ...selected,
            sources: [...selected.sources].sort((left, right) =>
              (order.get(left.sourceId) ?? order.size) - (order.get(right.sourceId) ?? order.size)),
          };
        } catch {
          // A health preference must not replace an already usable import
          // with an error if the refreshed catalog no longer serves that line.
          return imported;
        }
      },
    };
  }

  return { initialize, record, prioritizeDetail, wrapCatalogService };
}

module.exports = {
  createSourceQualityTracker,
  normalizeSourceMetric,
  rankSourcesByHealth,
};
