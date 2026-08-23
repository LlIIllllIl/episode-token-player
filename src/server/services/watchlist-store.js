"use strict";

const crypto = require("node:crypto");
const { normalizeDramaName } = require("../utils/html");

const WATCHLIST_KEY_PATTERN = /^[a-f0-9]{64}$/;
const SCHEMA_LOCK_NAME = "episode-player:watchlist-schema";
const WRITE_LOCK_NAME = "episode-player:watchlist";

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
  let parsed;
  let allowedOrigin;

  try {
    parsed = new URL(raw);
    allowedOrigin = new URL(searchOrigin).origin;
  } catch {
    throw validationError("详情地址不正确");
  }

  if (
    !new Set(["http:", "https:"]).has(parsed.protocol)
    || parsed.origin !== allowedOrigin
    || parsed.username
    || parsed.password
  ) {
    throw validationError("详情地址不属于允许的片库");
  }

  parsed.hash = "";
  return parsed.toString();
}

function normalizeCoverUrl(value) {
  const raw = cleanOptionalString(value, "封面地址", 2048);
  if (!raw) {
    return "";
  }

  try {
    const parsed = new URL(raw);
    if (!new Set(["http:", "https:"]).has(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error("unsupported protocol");
    }
    return parsed.toString();
  } catch {
    throw validationError("封面地址不正确");
  }
}

function normalizeWatchlistItem(input, searchOrigin) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const detailUrl = normalizeDetailUrl(source.detailUrl, searchOrigin);
  return {
    id: crypto.createHash("sha256").update(detailUrl).digest("hex"),
    detailUrl,
    dramaName: cleanRequiredString(normalizeDramaName(source.dramaName), "剧名", 160),
    cover: normalizeCoverUrl(source.cover),
    remark: cleanOptionalString(source.remark, "备注", 200),
    meta: cleanOptionalString(source.meta, "简介信息", 240),
    actors: cleanOptionalString(source.actors, "主演信息", 500),
  };
}

function mapRow(row) {
  const rawDramaName = String(row.dramaName);
  return {
    id: String(row.id),
    detailUrl: String(row.detailUrl),
    dramaName: normalizeDramaName(rawDramaName) || rawDramaName,
    cover: String(row.cover || ""),
    remark: String(row.remark || ""),
    meta: String(row.meta || ""),
    actors: String(row.actors || ""),
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
  };
}

function createWatchlistStore({ pool, searchOrigin, now = Date.now }) {
  if (!pool) {
    throw new Error("watchlist store requires a MySQL pool");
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

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS watchlist_items (
        id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        detail_url TEXT NOT NULL,
        drama_name VARCHAR(160) NOT NULL,
        cover_url TEXT NOT NULL,
        remark VARCHAR(200) NOT NULL DEFAULT '',
        meta VARCHAR(240) NOT NULL DEFAULT '',
        actors VARCHAR(500) NOT NULL DEFAULT '',
        created_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY watchlist_items_updated_at_idx (updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await withNamedLock(
      SCHEMA_LOCK_NAME,
      "待看清单表结构迁移繁忙，请稍后重试",
      async () => {},
    );
  }

  async function list() {
    const [rows] = await pool.execute(
      `SELECT
        id,
        detail_url AS detailUrl,
        drama_name AS dramaName,
        cover_url AS cover,
        remark,
        meta,
        actors,
        created_at AS createdAt,
        updated_at AS updatedAt
      FROM watchlist_items
      ORDER BY updated_at DESC, id ASC`,
    );
    return rows.map(mapRow);
  }

  async function upsert(input) {
    const item = normalizeWatchlistItem(input, searchOrigin);
    const updatedAt = Number(now());

    return withNamedLock(
      WRITE_LOCK_NAME,
      "待看清单写入繁忙，请稍后重试",
      async (connection) => {
        let transactionStarted = false;
        try {
          await connection.beginTransaction();
          transactionStarted = true;
          await connection.execute(
            `INSERT INTO watchlist_items (
              id, detail_url, drama_name, cover_url, remark, meta, actors, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              detail_url = ?,
              drama_name = ?,
              cover_url = ?,
              remark = ?,
              meta = ?,
              actors = ?,
              updated_at = ?`,
            [
              item.id,
              item.detailUrl,
              item.dramaName,
              item.cover,
              item.remark,
              item.meta,
              item.actors,
              updatedAt,
              updatedAt,
              item.detailUrl,
              item.dramaName,
              item.cover,
              item.remark,
              item.meta,
              item.actors,
              updatedAt,
            ],
          );
          const [createdRows] = await connection.execute(
            "SELECT created_at AS createdAt FROM watchlist_items WHERE id = ?",
            [item.id],
          );
          const createdAt = Number(createdRows?.[0]?.createdAt || updatedAt);
          await connection.commit();
          return { ...item, createdAt, updatedAt };
        } catch (error) {
          if (transactionStarted) {
            try {
              await connection.rollback();
            } catch (rollbackError) {
              console.error(`待看清单事务回滚失败：${rollbackError.message}`);
            }
          }
          throw error;
        }
      },
    );
  }

  async function remove(id) {
    const key = String(id || "").trim().toLowerCase();
    if (!WATCHLIST_KEY_PATTERN.test(key)) {
      throw validationError("待看条目编号不正确");
    }

    return withNamedLock(
      WRITE_LOCK_NAME,
      "待看清单写入繁忙，请稍后重试",
      async (connection) => {
        const [result] = await connection.execute(
          "DELETE FROM watchlist_items WHERE id = ?",
          [key],
        );
        return Number(result.affectedRows || 0) > 0;
      },
    );
  }

  async function clear() {
    return withNamedLock(
      WRITE_LOCK_NAME,
      "待看清单写入繁忙，请稍后重试",
      async (connection) => {
        const [result] = await connection.execute("DELETE FROM watchlist_items");
        return Number(result.affectedRows || 0);
      },
    );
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
  createWatchlistStore,
  normalizeWatchlistItem,
};
