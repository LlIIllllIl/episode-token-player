"use strict";

const crypto = require("node:crypto");

const WRITE_LOCK = "episode-player:notification-subscriptions";
const ID_PATTERN = /^[a-f0-9]{64}$/;
const ANNOUNCEMENT_TAG_PATTERN = /^episode-player:announcement:[a-z0-9][a-z0-9._-]{0,63}:[a-f0-9]{8}$/i;
const KNOWN_PUSH_HOSTS = Object.freeze([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
]);

function validationError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

// Never accept arbitrary URLs, IPs, credentials, non-default ports or redirects.
// Apple documents *.push.apple.com; other providers are deliberately exact hosts.
function normalizePushEndpoint(value) {
  if (typeof value !== "string" || value.length > 2048 || /[\s\\]/.test(value)) {
    throw validationError("推送地址不正确");
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw validationError("推送地址不正确");
  }
  const authority = value.match(/^https:\/\/([^/?#]+)/i)?.[1] || "";
  const allowed = KNOWN_PUSH_HOSTS.includes(url.hostname)
    || /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.push\.apple\.com$/.test(url.hostname);
  if (!allowed || !authority || /[%@]/.test(authority) || url.protocol !== "https:"
    || url.port || url.username || url.password || value.includes("#") || url.pathname === "/"
    || url.href.length > 2048) {
    throw validationError("推送地址必须属于允许的 HTTPS 推送服务");
  }
  return url.href;
}

function normalizeKey(value, byteLength, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)
    || value.length > 90) {
    throw validationError(`${label}不正确`);
  }
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== byteLength || bytes.toString("base64url") !== value.replace(/=+$/, "")) {
    throw validationError(`${label}不正确`);
  }
  if (byteLength === 65) {
    try {
      if (bytes[0] !== 4) throw new Error("uncompressed P-256 key required");
      crypto.ECDH.convertKey(bytes, "prime256v1");
    } catch {
      throw validationError(`${label}不正确`);
    }
  }
  return bytes.toString("base64url");
}

function normalizePushSubscription(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw validationError("推送订阅格式不正确");
  }
  const endpoint = normalizePushEndpoint(input.endpoint);
  const expirationTime = input.expirationTime ?? null;
  if (expirationTime !== null
    && (!Number.isSafeInteger(expirationTime) || expirationTime < 1)) {
    throw validationError("推送订阅到期时间不正确");
  }
  return {
    endpoint,
    expirationTime,
    keys: {
      p256dh: normalizeKey(input.keys?.p256dh, 65, "推送公钥"),
      auth: normalizeKey(input.keys?.auth, 16, "推送认证密钥"),
    },
  };
}

function subscriptionId(endpoint) {
  return crypto.createHash("sha256").update(normalizePushEndpoint(endpoint)).digest("hex");
}

function validateDelivery(id, tag) {
  if (typeof id !== "string" || typeof tag !== "string" || !ID_PATTERN.test(id) || !ANNOUNCEMENT_TAG_PATTERN.test(tag)) {
    throw validationError("通知去重标识不正确");
  }
}

function createNotificationStore({ pool, maxSubscriptions = 50, now = Date.now } = {}) {
  if (!pool) throw new Error("notification store requires a MySQL pool");
  if (!Number.isSafeInteger(maxSubscriptions) || maxSubscriptions < 1 || maxSubscriptions > 100) {
    throw new Error("notification maxSubscriptions must be between 1 and 100");
  }

  // Construction does no I/O. The app must explicitly initialize before serving routes.
  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS notification_subscriptions (
        id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        endpoint VARCHAR(2048) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        p256dh VARCHAR(87) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        auth VARCHAR(22) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        expiration_time BIGINT UNSIGNED NULL,
        announcement_tag VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
        created_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY notification_subscriptions_expiry_idx (expiration_time)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  async function withWriteLock(operation) {
    const connection = await pool.getConnection();
    let acquired = false;
    let transaction = false;
    try {
      const [rows] = await connection.execute("SELECT GET_LOCK(?, 5) AS acquired", [WRITE_LOCK]);
      acquired = Number(rows?.[0]?.acquired) === 1;
      if (!acquired) throw validationError("通知订阅写入繁忙，请稍后重试", 503);
      await connection.beginTransaction();
      transaction = true;
      const result = await operation(connection);
      await connection.commit();
      transaction = false;
      return result;
    } catch (error) {
      if (transaction) await connection.rollback().catch(() => {});
      throw error;
    } finally {
      if (acquired) {
        await connection.execute("SELECT RELEASE_LOCK(?) AS released", [WRITE_LOCK]).catch(() => {});
      }
      connection.release();
    }
  }

  async function upsert(input) {
    const subscription = normalizePushSubscription(input);
    const id = subscriptionId(subscription.endpoint);
    const timestamp = Number(now());
    if (subscription.expirationTime !== null && subscription.expirationTime <= timestamp) {
      throw validationError("推送订阅已经过期");
    }
    return withWriteLock(async (connection) => {
      await connection.execute(
        "DELETE FROM notification_subscriptions WHERE expiration_time IS NOT NULL AND expiration_time <= ?",
        [timestamp],
      );
      const [existing] = await connection.execute(
        "SELECT id FROM notification_subscriptions WHERE id = ? LIMIT 1", [id],
      );
      if (!existing.length) {
        const [rows] = await connection.execute("SELECT COUNT(*) AS total FROM notification_subscriptions");
        if (Number(rows[0]?.total || 0) >= maxSubscriptions) {
          throw validationError("通知订阅数量已达上限", 429);
        }
      }
      await connection.execute(
        `INSERT INTO notification_subscriptions
          (id, endpoint, p256dh, auth, expiration_time, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          p256dh = ?, auth = ?, expiration_time = ?, updated_at = ?`,
        [id, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth,
          subscription.expirationTime, timestamp, timestamp,
          subscription.keys.p256dh, subscription.keys.auth, subscription.expirationTime, timestamp],
      );
      return { id };
    });
  }

  // Internal service-only API: never expose endpoints or authentication keys in a route.
  async function list() {
    const [rows] = await pool.execute(
      `SELECT id, endpoint, p256dh, auth, expiration_time AS expirationTime
      FROM notification_subscriptions
      WHERE expiration_time IS NULL OR expiration_time > ?
      ORDER BY id ASC LIMIT ${maxSubscriptions}`,
      [Number(now())],
    );
    return rows.map((row) => ({
      id: String(row.id),
      endpoint: String(row.endpoint),
      expirationTime: row.expirationTime == null ? null : Number(row.expirationTime),
      keys: { p256dh: String(row.p256dh), auth: String(row.auth) },
    }));
  }

  async function remove(endpoint) {
    const id = subscriptionId(endpoint);
    return withWriteLock(async (connection) => {
      const [result] = await connection.execute("DELETE FROM notification_subscriptions WHERE id = ?", [id]);
      return Number(result.affectedRows) > 0;
    });
  }

  // Claim before sending: atomic across processes, persistent across restarts.
  // A crash after this claim may lose one delivery; this is not an exactly-once queue.
  async function claimAnnouncement(id, tag) {
    validateDelivery(id, tag);
    const [result] = await pool.execute(
      `UPDATE notification_subscriptions SET announcement_tag = ?
      WHERE id = ? AND announcement_tag <> ?
        AND (expiration_time IS NULL OR expiration_time > ?)`,
      [tag, id, tag, Number(now())],
    );
    return Number(result.affectedRows) > 0;
  }

  async function releaseAnnouncement(id, tag) {
    validateDelivery(id, tag);
    await pool.execute(
      "UPDATE notification_subscriptions SET announcement_tag = '' WHERE id = ? AND announcement_tag = ?",
      [id, tag],
    );
  }

  return Object.freeze({ initialize, upsert, list, remove, claimAnnouncement, releaseAnnouncement });
}

module.exports = {
  ANNOUNCEMENT_TAG_PATTERN,
  KNOWN_PUSH_HOSTS,
  createNotificationStore,
  normalizePushEndpoint,
  normalizePushSubscription,
  subscriptionId,
};
