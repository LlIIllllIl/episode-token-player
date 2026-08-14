"use strict";

const ANNOUNCEMENT_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const PUBLICATION_LOCK_NAME = "episode-player:update-announcement";
const MAX_ITEMS = 8;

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

function normalizeItems(value) {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) {
    throw validationError(`公告要点必须是最多 ${MAX_ITEMS} 项的数组`);
  }

  return value.map((item) => cleanRequiredString(item, "公告要点", 200));
}

function normalizeAnnouncement(input, { defaultPublishedAt = Date.now() } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw validationError("公告内容格式不正确");
  }

  const id = cleanRequiredString(input.id, "公告编号", 64);
  if (!ANNOUNCEMENT_ID_PATTERN.test(id)) {
    throw validationError("公告编号只能包含字母、数字、点、短横线和下划线");
  }

  const publishedAt = Number(input.publishedAt ?? defaultPublishedAt);
  if (!Number.isSafeInteger(publishedAt) || publishedAt < 1) {
    throw validationError("公告发布时间不正确");
  }

  return {
    id,
    label: cleanRequiredString(input.label, "公告标签", 80),
    title: cleanRequiredString(input.title, "公告标题", 120),
    summary: cleanRequiredString(input.summary, "公告摘要", 500),
    items: normalizeItems(input.items),
    publishedAt,
  };
}

function parseItems(value) {
  if (Array.isArray(value)) {
    return value;
  }

  const text = Buffer.isBuffer(value) ? value.toString("utf8") : String(value || "");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("公告要点 JSON 格式不正确");
  }
}

function mapRow(row) {
  return normalizeAnnouncement({
    id: row.id,
    label: row.label,
    title: row.title,
    summary: row.summary,
    items: parseItems(row.items),
    publishedAt: Number(row.publishedAt),
  });
}

function createAnnouncementStore({ pool, now = Date.now }) {
  if (!pool) {
    throw new Error("announcement store requires a MySQL pool");
  }

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS update_announcements (
        id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        label VARCHAR(80) NOT NULL,
        title VARCHAR(120) NOT NULL,
        summary VARCHAR(500) NOT NULL,
        items JSON NOT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 0,
        published_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY update_announcements_current_idx (is_active, published_at, id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  async function getCurrent() {
    const [rows] = await pool.execute(
      `SELECT
        id,
        label,
        title,
        summary,
        items,
        published_at AS publishedAt
      FROM update_announcements
      WHERE is_active = 1 AND published_at <= ?
      ORDER BY published_at DESC, id DESC
      LIMIT 1`,
      [Number(now())],
    );

    return rows.length > 0 ? mapRow(rows[0]) : null;
  }

  async function publish(input) {
    const timestamp = Number(now());
    const announcement = normalizeAnnouncement(input, { defaultPublishedAt: timestamp });
    if (announcement.publishedAt > timestamp) {
      throw validationError("暂不支持发布未来生效的公告");
    }
    const connection = await pool.getConnection();
    let acquired = false;
    let transactionStarted = false;

    try {
      const [lockRows] = await connection.execute("SELECT GET_LOCK(?, 5) AS acquired", [
        PUBLICATION_LOCK_NAME,
      ]);
      acquired = Number(lockRows?.[0]?.acquired) === 1;
      if (!acquired) {
        const error = new Error("公告发布繁忙，请稍后重试");
        error.statusCode = 503;
        throw error;
      }

      await connection.beginTransaction();
      transactionStarted = true;
      await connection.execute(
        `INSERT INTO update_announcements (
          id, label, title, summary, items, is_active, published_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
        ON DUPLICATE KEY UPDATE
          label = ?,
          title = ?,
          summary = ?,
          items = ?,
          is_active = 1,
          published_at = ?,
          updated_at = ?`,
        [
          announcement.id,
          announcement.label,
          announcement.title,
          announcement.summary,
          JSON.stringify(announcement.items),
          announcement.publishedAt,
          timestamp,
          announcement.label,
          announcement.title,
          announcement.summary,
          JSON.stringify(announcement.items),
          announcement.publishedAt,
          timestamp,
        ],
      );
      await connection.execute(
        "UPDATE update_announcements SET is_active = 0, updated_at = ? WHERE id <> ? AND is_active = 1",
        [timestamp, announcement.id],
      );
      await connection.commit();
      return announcement;
    } catch (error) {
      if (transactionStarted) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          console.error(`公告事务回滚失败：${rollbackError.message}`);
        }
      }
      throw error;
    } finally {
      if (acquired) {
        try {
          await connection.execute("SELECT RELEASE_LOCK(?) AS released", [PUBLICATION_LOCK_NAME]);
        } catch {
          // 连接中断时 MySQL 会自动释放命名锁。
        }
      }
      connection.release();
    }
  }

  return {
    getCurrent,
    initialize,
    publish,
  };
}

module.exports = {
  createAnnouncementStore,
  normalizeAnnouncement,
};
