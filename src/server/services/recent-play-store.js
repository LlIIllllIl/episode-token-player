"use strict";

const crypto = require("node:crypto");
const { normalizeDramaName } = require("../utils/html");
const { normalizeCatalogDetailUrl } = require("../utils/detail-url");

const DEFAULT_MAX_ITEMS = 10;
// 单集最多接受 7 天，避免异常媒体元数据或超大数字进入数据库。
const MAX_PLAYBACK_SECONDS = 7 * 24 * 60 * 60;
const PROGRESS_COLUMN_NAMES = ["progress_seconds", "duration_seconds"];
const RECENT_KEY_PATTERN = /^[a-f0-9]{64}$/;
const ACTIVE_STATUS = "active";
const DELETED_STATUS = "deleted";
const SCHEMA_LOCK_NAME = "episode-player:recent-plays-schema";
const WRITE_LOCK_NAME = "episode-player:recent-plays";
const STATUS_INDEX_NAME = "recent_plays_status_updated_at_idx";
const DRAMA_NAME_INDEX_NAME = "recent_plays_drama_name_uq";

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function cleanRequiredString(value, label, maxLength) {
  const text = String(value || "").trim();
  if (!text) {
    throw validationError(`${label}不能为空`);
  }
  if (text.length > maxLength) {
    throw validationError(`${label}过长`);
  }
  return text;
}

function cleanOptionalString(value, label, maxLength) {
  const text = String(value || "").trim();
  if (text.length > maxLength) {
    throw validationError(`${label}过长`);
  }
  return text;
}

function normalizeDetailUrl(value) {
  const raw = cleanRequiredString(value, "详情地址", 2048);
  const normalized = normalizeCatalogDetailUrl(raw);
  if (!normalized) {
    throw validationError("详情地址不属于允许的片库");
  }
  return normalized;
}

// 封面只是展示增强：非法 URL 静默降级为空串，绝不能阻断播放进度保存。
function normalizeCover(value) {
  if (typeof value !== "string") {
    return "";
  }
  const text = value.trim();
  if (!text || text.length > 2048) {
    return "";
  }
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return "";
    }
    if (url.username || url.password) {
      return "";
    }
    return url.toString();
  } catch {
    return "";
  }
}

function parsePlaybackSeconds(value) {
  // 兼容旧客户端未发送字段，以及数据库返回的数值字符串。
  if (value == null || (typeof value === "string" && !value.trim())) {
    return 0;
  }
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_PLAYBACK_SECONDS ? seconds : null;
}

function cleanPlaybackSeconds(value, label) {
  const seconds = parsePlaybackSeconds(value);
  if (seconds === null) {
    throw validationError(`${label}必须是 0 至 ${MAX_PLAYBACK_SECONDS} 之间的有限秒数`);
  }
  return seconds;
}

function normalizeRecentPlay(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw validationError("最近播放记录必须为对象");
  }
  const detailUrl = normalizeDetailUrl(input.detailUrl);
  const episodeIndex = Number(input.episodeIndex);
  const rawEpisodeNumber = Number(input.episodeNumber);

  if (!Number.isSafeInteger(episodeIndex) || episodeIndex < 0 || episodeIndex > 100000) {
    throw validationError("集数索引不正确");
  }

  const episodeNumber = Number.isSafeInteger(rawEpisodeNumber) && rawEpisodeNumber > 0
    ? rawEpisodeNumber
    : episodeIndex + 1;

  const progressSeconds = cleanPlaybackSeconds(input.progressSeconds, "播放进度");
  const durationSeconds = cleanPlaybackSeconds(input.durationSeconds, "视频时长");

  return {
    id: crypto.createHash("sha256").update(detailUrl).digest("hex"),
    detailUrl,
    dramaName: cleanRequiredString(normalizeDramaName(input.dramaName), "剧名", 160),
    sourceId: cleanOptionalString(input.sourceId, "播放源", 120),
    episodeIndex,
    episodeNumber,
    episodeTitle: cleanOptionalString(input.episodeTitle, "集标题", 200) || `第 ${episodeNumber} 集`,
    cover: normalizeCover(input.cover),
    progressSeconds: durationSeconds > 0 ? Math.min(progressSeconds, durationSeconds) : progressSeconds,
    durationSeconds,
  };
}

function mapRow(row) {
  const rawDramaName = String(row.dramaName);
  const progressSeconds = parsePlaybackSeconds(row.progressSeconds) ?? 0;
  const durationSeconds = parsePlaybackSeconds(row.durationSeconds) ?? 0;
  return {
    id: String(row.id),
    detailUrl: String(row.detailUrl),
    dramaName: normalizeDramaName(rawDramaName) || rawDramaName,
    sourceId: String(row.sourceId || ""),
    episodeIndex: Number(row.episodeIndex),
    episodeNumber: Number(row.episodeNumber),
    episodeTitle: String(row.episodeTitle || ""),
    cover: normalizeCover(row.cover),
    progressSeconds: durationSeconds > 0 ? Math.min(progressSeconds, durationSeconds) : progressSeconds,
    durationSeconds,
    updatedAt: Number(row.updatedAt),
  };
}

function createRecentPlayStore({ pool, maxItems = DEFAULT_MAX_ITEMS, now = Date.now }) {
  if (!pool) {
    throw new Error("recent play store requires a MySQL pool");
  }

  const limit = Number(maxItems);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("recent play maxItems must be between 1 and 100");
  }

  async function withNamedLock(lockName, busyMessage, operation) {
    const connection = await pool.getConnection();
    let acquired = false;

    try {
      const [rows] = await connection.execute("SELECT GET_LOCK(?, 5) AS acquired", [lockName]);
      acquired = Number(rows?.[0]?.acquired) === 1;
      if (!acquired) {
        const error = new Error(busyMessage);
        error.statusCode = 503;
        throw error;
      }
      return await operation(connection);
    } finally {
      if (acquired) {
        try {
          await connection.execute("SELECT RELEASE_LOCK(?) AS released", [lockName]);
        } catch {
          // 连接中断时 MySQL 会自动释放命名锁。
        }
      }
      connection.release();
    }
  }

  async function ensureSoftDeleteSchema(connection, { progressOnly = false } = {}) {
    const [columns] = await connection.execute(
      `SELECT
        COLUMN_NAME AS columnName,
        DATA_TYPE AS dataType,
        COLUMN_TYPE AS columnType,
        CHARACTER_MAXIMUM_LENGTH AS maxLength,
        IS_NULLABLE AS isNullable,
        COLUMN_DEFAULT AS columnDefault,
        EXTRA AS extra
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'recent_plays'`,
    );
    const columnMap = new Map(columns.map((column) => [String(column.columnName).toLowerCase(), column]));
    const columnDefinitions = [
      ...PROGRESS_COLUMN_NAMES.map((name) => ({
        name,
        definition: "DOUBLE NOT NULL DEFAULT 0",
        compatible: (column) => String(column.dataType).toLowerCase() === "double"
          && String(column.columnType).toLowerCase() === "double"
          && String(column.isNullable).toUpperCase() === "NO"
          // MySQL 用 NULL 表示没有 DEFAULT；Number(null) === 0 不能用于此处。
          && column.columnDefault != null
          && String(column.columnDefault).trim() !== ""
          && Number(column.columnDefault) === 0,
      })),
      {
        name: "cover",
        definition: "VARCHAR(2048) NOT NULL DEFAULT '' AFTER episode_title",
        compatible: (column) => String(column.dataType).toLowerCase() === "varchar"
          && Number(column.maxLength) === 2048
          && String(column.isNullable).toUpperCase() === "NO"
          && String(column.columnDefault ?? "") === "",
      },
      {
        name: "status",
        definition: "VARCHAR(16) NOT NULL DEFAULT 'active' AFTER updated_at",
        compatible: (column) => String(column.dataType).toLowerCase() === "varchar"
          && Number(column.maxLength) === 16
          && String(column.isNullable).toUpperCase() === "NO"
          && String(column.columnDefault) === ACTIVE_STATUS,
      },
      {
        name: "deleted_at",
        definition: "BIGINT UNSIGNED NULL DEFAULT NULL AFTER status",
        compatible: (column) => String(column.columnType).toLowerCase() === "bigint unsigned"
          && String(column.isNullable).toUpperCase() === "YES"
          && column.columnDefault === null,
      },
    ];
    const incompatible = [];
    for (const { name, compatible } of columnDefinitions) {
      const column = columnMap.get(name);
      if (column && (!compatible(column) || String(column.extra || "") !== "")) {
        incompatible.push(`recent_plays.${name} 字段结构不兼容`);
      }
    }

    const missingIndexes = new Set();
    for (const [name, expectedColumns, nonUnique] of [
      [STATUS_INDEX_NAME, ["status", "updated_at"], 1],
      [DRAMA_NAME_INDEX_NAME, ["drama_name"], 0],
    ]) {
      const [indexRows] = await connection.execute(
        `SELECT
          INDEX_NAME AS indexName,
          SEQ_IN_INDEX AS seqInIndex,
          COLUMN_NAME AS columnName,
          NON_UNIQUE AS nonUnique,
          SUB_PART AS subPart,
          INDEX_TYPE AS indexType
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'recent_plays'
          AND INDEX_NAME = ?
        ORDER BY SEQ_IN_INDEX`,
        [name],
      );
      if (indexRows.length === 0) {
        missingIndexes.add(name);
      } else if (indexRows.length !== expectedColumns.length || !indexRows.every((row, index) => (
        Number(row.seqInIndex) === index + 1
        && String(row.columnName).toLowerCase() === expectedColumns[index]
        && Number(row.nonUnique) === nonUnique
        && row.subPart == null
        && String(row.indexType).toUpperCase() === "BTREE"
      ))) {
        incompatible.push(`${name} 索引结构不兼容`);
      }
    }

    // MySQL DDL 会隐式提交，必须先校验全部已有字段和同名索引，再执行任何 DDL/DML。
    if (incompatible.length > 0) {
      throw new Error(`${incompatible.join("；")}，请先人工迁移`);
    }
    if (columnMap.size === 0) {
      await createTable(connection);
      return;
    }
    for (const { name, definition } of columnDefinitions) {
      if (!columnMap.has(name) && (!progressOnly || PROGRESS_COLUMN_NAMES.includes(name))) {
        await connection.execute(`ALTER TABLE recent_plays ADD COLUMN ${name} ${definition}`);
      }
    }
    // 独立进度迁移只补列，不触发完整初始化中的剧名规范化、去重和唯一索引升级。
    if (progressOnly) {
      return;
    }
    if (missingIndexes.has(STATUS_INDEX_NAME)) {
      await connection.execute(
        `ALTER TABLE recent_plays
        ADD INDEX ${STATUS_INDEX_NAME} (status, updated_at)`,
      );
    }
    if (!missingIndexes.has(DRAMA_NAME_INDEX_NAME)) {
      return;
    }

    const [rows] = await connection.execute(
      `SELECT id, drama_name AS dramaName
      FROM recent_plays`,
    );
    for (const row of rows) {
      const rawDramaName = String(row.dramaName);
      const dramaName = normalizeDramaName(rawDramaName) || rawDramaName.trim();
      if (dramaName !== rawDramaName) {
        await connection.execute(
          "UPDATE recent_plays SET drama_name = ? WHERE id = ? AND drama_name = ?",
          [dramaName, String(row.id), rawDramaName],
        );
      }
    }

    // 最近播放按更新时间保留最新进度；状态也随保留行一起继承。
    await connection.execute(
      `DELETE stale
      FROM recent_plays AS stale
      INNER JOIN recent_plays AS keeper
        ON stale.drama_name = keeper.drama_name
        AND (
          stale.updated_at < keeper.updated_at
          OR (stale.updated_at = keeper.updated_at AND stale.id > keeper.id)
        )`,
    );
    await connection.execute(
      `ALTER TABLE recent_plays
      ADD UNIQUE INDEX ${DRAMA_NAME_INDEX_NAME} (drama_name)`,
    );
  }

  async function createTable(connection) {
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS recent_plays (
        id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        detail_url TEXT NOT NULL,
        drama_name VARCHAR(160) NOT NULL,
        source_id VARCHAR(120) NOT NULL DEFAULT '',
        episode_index INT UNSIGNED NOT NULL,
        episode_number INT UNSIGNED NOT NULL,
        episode_title VARCHAR(200) NOT NULL,
        cover VARCHAR(2048) NOT NULL DEFAULT '',
        progress_seconds DOUBLE NOT NULL DEFAULT 0,
        duration_seconds DOUBLE NOT NULL DEFAULT 0,
        updated_at BIGINT UNSIGNED NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'active',
        deleted_at BIGINT UNSIGNED NULL DEFAULT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY recent_plays_drama_name_uq (drama_name),
        KEY recent_plays_updated_at_idx (updated_at),
        KEY recent_plays_status_updated_at_idx (status, updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  function initialize() {
    return withNamedLock(
      SCHEMA_LOCK_NAME,
      "最近播放表结构迁移繁忙，请稍后重试",
      ensureSoftDeleteSchema,
    );
  }

  function migratePlaybackProgress() {
    return withNamedLock(
      SCHEMA_LOCK_NAME,
      "最近播放表结构迁移繁忙，请稍后重试",
      (connection) => ensureSoftDeleteSchema(connection, { progressOnly: true }),
    );
  }

  async function list() {
    const [rows] = await pool.execute(
      `SELECT
        id,
        detail_url AS detailUrl,
        drama_name AS dramaName,
        source_id AS sourceId,
        episode_index AS episodeIndex,
        episode_number AS episodeNumber,
        episode_title AS episodeTitle,
        cover,
        progress_seconds AS progressSeconds,
        duration_seconds AS durationSeconds,
        updated_at AS updatedAt
      FROM recent_plays
      WHERE status = ?
      ORDER BY updated_at DESC, id DESC
      LIMIT ${limit}`,
      [ACTIVE_STATUS],
    );

    return rows.filter((row) => normalizeCatalogDetailUrl(row.detailUrl)).map(mapRow);
  }

  function withWriteLock(operation) {
    return withNamedLock(WRITE_LOCK_NAME, "最近播放写入繁忙，请稍后重试", operation);
  }

  async function upsert(input) {
    const item = normalizeRecentPlay(input);
    const updatedAt = Number(now());
    return withWriteLock(async (connection) => {
      let transactionStarted = false;
      try {
        await connection.beginTransaction();
        transactionStarted = true;
        await connection.execute(
          `INSERT INTO recent_plays (
            id, detail_url, drama_name, source_id, episode_index,
            episode_number, episode_title, cover, progress_seconds, duration_seconds,
            updated_at, status, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
          ON DUPLICATE KEY UPDATE
            detail_url = ?,
            drama_name = ?,
            source_id = ?,
            episode_index = ?,
            episode_number = ?,
            episode_title = ?,
            cover = IF(VALUES(cover) <> '', VALUES(cover), cover),
            progress_seconds = ?,
            duration_seconds = ?,
            updated_at = ?,
            status = ?,
            deleted_at = NULL`,
          [
            item.id,
            item.detailUrl,
            item.dramaName,
            item.sourceId,
            item.episodeIndex,
            item.episodeNumber,
            item.episodeTitle,
            item.cover,
            item.progressSeconds,
            item.durationSeconds,
            updatedAt,
            ACTIVE_STATUS,
            item.detailUrl,
            item.dramaName,
            item.sourceId,
            item.episodeIndex,
            item.episodeNumber,
            item.episodeTitle,
            item.progressSeconds,
            item.durationSeconds,
            updatedAt,
            ACTIVE_STATUS,
          ],
        );
        const [storedRows] = await connection.execute(
          `SELECT id, cover
          FROM recent_plays
          WHERE drama_name = ?
          LIMIT 1`,
          [item.dramaName],
        );
        const stored = storedRows?.[0] || null;
        const id = String(stored?.id || item.id);
        const cover = item.cover || normalizeCover(stored?.cover);
        await connection.execute(
          `UPDATE recent_plays
          SET status = ?, deleted_at = ?
          WHERE status = ?
            AND id NOT IN (
            SELECT id FROM (
              SELECT id
              FROM recent_plays
              WHERE status = ?
              ORDER BY updated_at DESC, id ASC
              LIMIT ${limit}
            ) AS retained_recent_plays
          )`,
          [DELETED_STATUS, updatedAt, ACTIVE_STATUS, ACTIVE_STATUS],
        );
        await connection.commit();
        return { ...item, id, cover, updatedAt };
      } catch (error) {
        if (transactionStarted) {
          try {
            await connection.rollback();
          } catch (rollbackError) {
            console.error(`最近播放事务回滚失败：${rollbackError.message}`);
          }
        }
        throw error;
      }
    });
  }

  async function updateCover(id, cover) {
    const key = String(id || "").trim().toLowerCase();
    const normalized = normalizeCover(cover);
    if (!RECENT_KEY_PATTERN.test(key) || !normalized) {
      return false;
    }
    const [result] = await pool.execute(
      `UPDATE recent_plays
      SET cover = ?
      WHERE id = ? AND status = ?`,
      [normalized, key, ACTIVE_STATUS],
    );
    return Number(result?.affectedRows || 0) > 0;
  }

  async function remove(id) {
    const key = String(id || "").trim().toLowerCase();
    if (!RECENT_KEY_PATTERN.test(key)) {
      throw validationError("最近播放记录编号不正确");
    }

    const deletedAt = Number(now());
    return withWriteLock(async (connection) => {
      const [result] = await connection.execute(
        `UPDATE recent_plays
        SET status = ?, deleted_at = ?
        WHERE id = ? AND status = ?`,
        [DELETED_STATUS, deletedAt, key, ACTIVE_STATUS],
      );
      return result.affectedRows > 0;
    });
  }

  async function clear() {
    const deletedAt = Number(now());
    return withWriteLock(async (connection) => {
      const [result] = await connection.execute(
        `UPDATE recent_plays
        SET status = ?, deleted_at = ?
        WHERE status = ?`,
        [DELETED_STATUS, deletedAt, ACTIVE_STATUS],
      );
      return Number(result.affectedRows || 0);
    });
  }

  return {
    clear,
    initialize,
    list,
    migratePlaybackProgress,
    remove,
    updateCover,
    upsert,
  };
}

module.exports = {
  MAX_PLAYBACK_SECONDS,
  createRecentPlayStore,
  normalizeRecentPlay,
};
