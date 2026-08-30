"use strict";

const SOURCE_ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const WRITE_LOCK_NAME = "episode-player:vod-api-sources";

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function cleanString(value, label, maxLength, required = true) {
  const text = String(value || "").trim();
  if (required && !text) {
    throw validationError(`${label}不能为空`);
  }
  if (text.length > maxLength) {
    throw validationError(`${label}过长`);
  }
  return text;
}

function normalizeBoolean(value, fallback, label) {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value === "boolean") {
    return value;
  }
  if (value === 0 || value === 1) {
    return Boolean(value);
  }
  throw validationError(`${label}必须是布尔值`);
}

function normalizeInteger(value, fallback, label, minimum, maximum) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw validationError(`${label}必须是 ${minimum} 至 ${maximum} 的整数`);
  }
  return number;
}

function normalizeBaseUrl(value) {
  const raw = cleanString(value, "采集 API 地址", 2048);
  try {
    const url = new URL(raw);
    if (
      !new Set(["http:", "https:"]).has(url.protocol)
      || !url.hostname
      || url.username
      || url.password
      || url.search
      || url.hash
    ) {
      throw new Error("invalid URL");
    }
    return url.toString();
  } catch {
    throw validationError("采集 API 地址不正确");
  }
}

function normalizePublicSearchOrigin(value, enabled) {
  const raw = cleanString(value, "公开搜索站点", 2048, enabled);
  if (!raw) {
    return "";
  }
  try {
    const url = new URL(raw);
    if (
      !new Set(["http:", "https:"]).has(url.protocol)
      || !url.hostname
      || url.username
      || url.password
      || url.pathname !== "/"
      || url.search
      || url.hash
    ) {
      throw new Error("invalid origin");
    }
    return url.origin;
  } catch {
    throw validationError("公开搜索站点必须是有效的 http/https 源地址");
  }
}

function normalizeVodApiSource(input) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const sourceId = cleanString(source.sourceId, "来源 ID", 32).toLowerCase();
  if (!SOURCE_ID_PATTERN.test(sourceId)) {
    throw validationError("来源 ID 只能包含小写字母、数字、下划线和短横线，且必须以字母开头");
  }

  const transportMode = String(source.transportMode || "direct").trim().toLowerCase();
  if (!new Set(["direct", "proxy"]).has(transportMode)) {
    throw validationError("请求模式只支持 direct 或 proxy");
  }

  const publicSearchEnabled = normalizeBoolean(source.publicSearchEnabled, false, "公开搜索开关");
  const hedgeEnabled = transportMode === "proxy"
    && normalizeBoolean(source.hedgeEnabled, true, "竞速开关");

  return {
    sourceId,
    name: cleanString(source.name, "来源名称", 120),
    apiBaseUrl: normalizeBaseUrl(source.apiBaseUrl),
    enabled: normalizeBoolean(source.enabled, true, "启用开关"),
    priority: normalizeInteger(source.priority, 100, "优先级", 0, 10000),
    transportMode,
    hedgeEnabled,
    hedgeDelayMs: normalizeInteger(source.hedgeDelayMs, 300, "竞速延迟", 0, 60000),
    hedgeMaxProxies: normalizeInteger(source.hedgeMaxProxies, 5, "竞速出口数", 1, 10),
    publicSearchEnabled,
    publicSearchOrigin: normalizePublicSearchOrigin(source.publicSearchOrigin, publicSearchEnabled),
  };
}

function mapRow(row) {
  return {
    sourceId: String(row.sourceId),
    name: String(row.name),
    apiBaseUrl: String(row.apiBaseUrl),
    enabled: Number(row.enabled) === 1,
    priority: Number(row.priority),
    transportMode: String(row.transportMode),
    hedgeEnabled: Number(row.hedgeEnabled) === 1,
    hedgeDelayMs: Number(row.hedgeDelayMs),
    hedgeMaxProxies: Number(row.hedgeMaxProxies),
    publicSearchEnabled: Number(row.publicSearchEnabled) === 1,
    publicSearchOrigin: String(row.publicSearchOrigin || ""),
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
  };
}

function createVodApiStore({ pool, defaultSource = null, now = Date.now }) {
  if (!pool) {
    throw new Error("VOD API store requires a MySQL pool");
  }

  async function withNamedLock(operation) {
    const connection = await pool.getConnection();
    let acquired = false;
    try {
      const [rows] = await connection.execute("SELECT GET_LOCK(?, 5) AS acquired", [WRITE_LOCK_NAME]);
      acquired = Number(rows?.[0]?.acquired) === 1;
      if (!acquired) {
        const error = new Error("片源配置写入繁忙，请稍后重试");
        error.statusCode = 503;
        throw error;
      }
      return await operation(connection);
    } finally {
      if (acquired) {
        try {
          await connection.execute("SELECT RELEASE_LOCK(?) AS released", [WRITE_LOCK_NAME]);
        } catch {
          // 连接断开时 MySQL 会自动释放命名锁。
        }
      }
      connection.release();
    }
  }

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS vod_api_sources (
        source_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        name VARCHAR(120) NOT NULL,
        api_base_url TEXT NOT NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        priority INT UNSIGNED NOT NULL DEFAULT 100,
        transport_mode VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        hedge_enabled TINYINT(1) NOT NULL DEFAULT 1,
        hedge_delay_ms INT UNSIGNED NOT NULL DEFAULT 300,
        hedge_max_proxies INT UNSIGNED NOT NULL DEFAULT 5,
        public_search_enabled TINYINT(1) NOT NULL DEFAULT 0,
        public_search_origin TEXT NOT NULL,
        created_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (source_id),
        KEY vod_api_sources_order_idx (enabled, priority, source_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS vod_api_registry_meta (
        id TINYINT UNSIGNED NOT NULL,
        seeded_at BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const seededAt = Number(now());
    const [result] = await pool.execute(
      "INSERT IGNORE INTO vod_api_registry_meta (id, seeded_at) VALUES (1, ?)",
      [seededAt],
    );
    if (Number(result?.affectedRows) === 1 && defaultSource) {
      await upsert(defaultSource);
    }
  }

  async function list() {
    const [rows] = await pool.execute(`SELECT
      source_id AS sourceId,
      name,
      api_base_url AS apiBaseUrl,
      enabled,
      priority,
      transport_mode AS transportMode,
      hedge_enabled AS hedgeEnabled,
      hedge_delay_ms AS hedgeDelayMs,
      hedge_max_proxies AS hedgeMaxProxies,
      public_search_enabled AS publicSearchEnabled,
      public_search_origin AS publicSearchOrigin,
      created_at AS createdAt,
      updated_at AS updatedAt
    FROM vod_api_sources
    ORDER BY priority ASC, source_id ASC`);
    return rows.map(mapRow);
  }

  async function upsert(input) {
    const item = normalizeVodApiSource(input);
    const updatedAt = Number(now());

    return withNamedLock(async (connection) => {
      let transactionStarted = false;
      try {
        await connection.beginTransaction();
        transactionStarted = true;
        await connection.execute(
          `INSERT INTO vod_api_sources (
            source_id, name, api_base_url, enabled, priority, transport_mode,
            hedge_enabled, hedge_delay_ms, hedge_max_proxies,
            public_search_enabled, public_search_origin, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            name = ?, api_base_url = ?, enabled = ?, priority = ?, transport_mode = ?,
            hedge_enabled = ?, hedge_delay_ms = ?, hedge_max_proxies = ?,
            public_search_enabled = ?, public_search_origin = ?, updated_at = ?`,
          [
            item.sourceId, item.name, item.apiBaseUrl, Number(item.enabled), item.priority,
            item.transportMode, Number(item.hedgeEnabled), item.hedgeDelayMs,
            item.hedgeMaxProxies, Number(item.publicSearchEnabled), item.publicSearchOrigin,
            updatedAt, updatedAt,
            item.name, item.apiBaseUrl, Number(item.enabled), item.priority,
            item.transportMode, Number(item.hedgeEnabled), item.hedgeDelayMs,
            item.hedgeMaxProxies, Number(item.publicSearchEnabled), item.publicSearchOrigin,
            updatedAt,
          ],
        );
        const [rows] = await connection.execute(
          "SELECT created_at AS createdAt FROM vod_api_sources WHERE source_id = ?",
          [item.sourceId],
        );
        const createdAt = Number(rows?.[0]?.createdAt || updatedAt);
        await connection.commit();
        return { ...item, createdAt, updatedAt };
      } catch (error) {
        if (transactionStarted) {
          try {
            await connection.rollback();
          } catch (rollbackError) {
            console.error(`片源配置事务回滚失败：${rollbackError.message}`);
          }
        }
        throw error;
      }
    });
  }

  async function remove(rawSourceId) {
    const sourceId = String(rawSourceId || "").trim().toLowerCase();
    if (!SOURCE_ID_PATTERN.test(sourceId)) {
      throw validationError("来源 ID 格式不正确");
    }
    return withNamedLock(async (connection) => {
      const [result] = await connection.execute(
        "DELETE FROM vod_api_sources WHERE source_id = ?",
        [sourceId],
      );
      return Number(result?.affectedRows) > 0;
    });
  }

  return {
    initialize,
    list,
    remove,
    upsert,
  };
}

module.exports = {
  createVodApiStore,
  normalizeVodApiSource,
};
