"use strict";

const crypto = require("node:crypto");
const { normalizeDramaName } = require("../utils/html");
const { normalizeCatalogDetailUrl } = require("../utils/detail-url");

const DEFAULT_MAX_ITEMS = 10;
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

function normalizeDetailUrl(value, searchOrigin) {
  const raw = cleanRequiredString(value, "详情地址", 2048);
  const normalized = normalizeCatalogDetailUrl(raw, searchOrigin);
  if (!normalized) {
    throw validationError("详情地址不属于允许的片库");
  }
  return normalized;
}

function normalizeRecentPlay(input, searchOrigin) {
  const detailUrl = normalizeDetailUrl(input.detailUrl, searchOrigin);
  const episodeIndex = Number(input.episodeIndex);
  const rawEpisodeNumber = Number(input.episodeNumber);

  if (!Number.isSafeInteger(episodeIndex) || episodeIndex < 0 || episodeIndex > 100000) {
    throw validationError("集数索引不正确");
  }

  const episodeNumber = Number.isSafeInteger(rawEpisodeNumber) && rawEpisodeNumber > 0
    ? rawEpisodeNumber
    : episodeIndex + 1;

  return {
    id: crypto.createHash("sha256").update(detailUrl).digest("hex"),
    detailUrl,
    dramaName: cleanRequiredString(normalizeDramaName(input.dramaName), "剧名", 160),
    sourceId: cleanOptionalString(input.sourceId, "播放源", 120),
    episodeIndex,
    episodeNumber,
    episodeTitle: cleanOptionalString(input.episodeTitle, "集标题", 200) || `第 ${episodeNumber} 集`,
  };
}

function mapRow(row) {
  const rawDramaName = String(row.dramaName);
  return {
    id: String(row.id),
    detailUrl: String(row.detailUrl),
    dramaName: normalizeDramaName(rawDramaName) || rawDramaName,
    sourceId: String(row.sourceId || ""),
    episodeIndex: Number(row.episodeIndex),
    episodeNumber: Number(row.episodeNumber),
    episodeTitle: String(row.episodeTitle || ""),
    updatedAt: Number(row.updatedAt),
  };
}

function createRecentPlayStore({ pool, searchOrigin, maxItems = DEFAULT_MAX_ITEMS, now = Date.now }) {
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

  async function ensureSoftDeleteSchema(connection) {
    const [columns] = await connection.execute(
      `SELECT
        COLUMN_NAME AS columnName,
        DATA_TYPE AS dataType,
        COLUMN_TYPE AS columnType,
        CHARACTER_MAXIMUM_LENGTH AS maxLength,
        IS_NULLABLE AS isNullable,
        COLUMN_DEFAULT AS columnDefault
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'recent_plays'
        AND COLUMN_NAME IN ('status', 'deleted_at')`,
    );
    const columnMap = new Map(columns.map((column) => [String(column.columnName), column]));
    const statusColumn = columnMap.get("status");
    const deletedAtColumn = columnMap.get("deleted_at");

    if (statusColumn) {
      const compatible = String(statusColumn.dataType).toLowerCase() === "varchar"
        && Number(statusColumn.maxLength) === 16
        && String(statusColumn.isNullable).toUpperCase() === "NO"
        && String(statusColumn.columnDefault) === ACTIVE_STATUS;
      if (!compatible) {
        throw new Error("recent_plays.status 字段结构不兼容，请先人工迁移");
      }
    } else {
      await connection.execute(
        "ALTER TABLE recent_plays ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'active' AFTER updated_at",
      );
    }

    if (deletedAtColumn) {
      const compatible = String(deletedAtColumn.columnType).toLowerCase() === "bigint unsigned"
        && String(deletedAtColumn.isNullable).toUpperCase() === "YES";
      if (!compatible) {
        throw new Error("recent_plays.deleted_at 字段结构不兼容，请先人工迁移");
      }
    } else {
      await connection.execute(
        "ALTER TABLE recent_plays ADD COLUMN deleted_at BIGINT UNSIGNED NULL DEFAULT NULL AFTER status",
      );
    }

    const [indexRows] = await connection.execute(
      `SELECT
        INDEX_NAME AS indexName,
        SEQ_IN_INDEX AS seqInIndex,
        COLUMN_NAME AS columnName,
        NON_UNIQUE AS nonUnique
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'recent_plays'
        AND INDEX_NAME = ?
      ORDER BY SEQ_IN_INDEX`,
      [STATUS_INDEX_NAME],
    );

    if (indexRows.length === 0) {
      await connection.execute(
        `ALTER TABLE recent_plays
        ADD INDEX ${STATUS_INDEX_NAME} (status, updated_at)`,
      );
    } else {
      const expectedColumns = ["status", "updated_at"];
      const compatible = indexRows.length === expectedColumns.length
        && indexRows.every((row, index) => (
          Number(row.seqInIndex) === index + 1
          && String(row.columnName) === expectedColumns[index]
          && Number(row.nonUnique) === 1
        ));
      if (!compatible) {
        throw new Error(`${STATUS_INDEX_NAME} 索引结构不兼容，请先人工迁移`);
      }
    }

    const [dramaNameIndexRows] = await connection.execute(
      `SELECT
        INDEX_NAME AS indexName,
        SEQ_IN_INDEX AS seqInIndex,
        COLUMN_NAME AS columnName,
        NON_UNIQUE AS nonUnique
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'recent_plays'
        AND INDEX_NAME = ?
      ORDER BY SEQ_IN_INDEX`,
      [DRAMA_NAME_INDEX_NAME],
    );

    if (dramaNameIndexRows.length > 0) {
      const compatible = dramaNameIndexRows.length === 1
        && Number(dramaNameIndexRows[0].seqInIndex) === 1
        && String(dramaNameIndexRows[0].columnName) === "drama_name"
        && Number(dramaNameIndexRows[0].nonUnique) === 0;
      if (!compatible) {
        throw new Error(`${DRAMA_NAME_INDEX_NAME} 索引结构不兼容，请先人工迁移`);
      }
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

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS recent_plays (
        id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        detail_url TEXT NOT NULL,
        drama_name VARCHAR(160) NOT NULL,
        source_id VARCHAR(120) NOT NULL DEFAULT '',
        episode_index INT UNSIGNED NOT NULL,
        episode_number INT UNSIGNED NOT NULL,
        episode_title VARCHAR(200) NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'active',
        deleted_at BIGINT UNSIGNED NULL DEFAULT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY recent_plays_drama_name_uq (drama_name),
        KEY recent_plays_updated_at_idx (updated_at),
        KEY recent_plays_status_updated_at_idx (status, updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await withNamedLock(
      SCHEMA_LOCK_NAME,
      "最近播放表结构迁移繁忙，请稍后重试",
      ensureSoftDeleteSchema,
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
        updated_at AS updatedAt
      FROM recent_plays
      WHERE status = ?
      ORDER BY updated_at DESC, id ASC
      LIMIT ${limit}`,
      [ACTIVE_STATUS],
    );
    return rows.map(mapRow);
  }

  function withWriteLock(operation) {
    return withNamedLock(WRITE_LOCK_NAME, "最近播放写入繁忙，请稍后重试", operation);
  }

  async function upsert(input) {
    const item = normalizeRecentPlay(input, searchOrigin);
    const updatedAt = Number(now());
    return withWriteLock(async (connection) => {
      let transactionStarted = false;
      try {
        await connection.beginTransaction();
        transactionStarted = true;
        await connection.execute(
          `INSERT INTO recent_plays (
            id, detail_url, drama_name, source_id, episode_index,
            episode_number, episode_title, updated_at, status, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
          ON DUPLICATE KEY UPDATE
            detail_url = ?,
            drama_name = ?,
            source_id = ?,
            episode_index = ?,
            episode_number = ?,
            episode_title = ?,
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
            updatedAt,
            ACTIVE_STATUS,
            item.detailUrl,
            item.dramaName,
            item.sourceId,
            item.episodeIndex,
            item.episodeNumber,
            item.episodeTitle,
            updatedAt,
            ACTIVE_STATUS,
          ],
        );
        const [storedRows] = await connection.execute(
          `SELECT id
          FROM recent_plays
          WHERE drama_name = ?
          LIMIT 1`,
          [item.dramaName],
        );
        const id = String(storedRows?.[0]?.id || item.id);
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
        return { ...item, id, updatedAt };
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
    remove,
    upsert,
  };
}

module.exports = {
  createRecentPlayStore,
  normalizeRecentPlay,
};
