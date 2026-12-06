"use strict";

const crypto = require("node:crypto");
const { isDecorativeIconUrl, validateFeedUrl } = require("./idol-feed-sync");
const { normalizeInstagramApifyUrl } = require("./apify-instagram-sync");

const PLATFORMS = Object.freeze(["instagram", "x", "weibo", "youtube", "bilibili"]);
const MEDIA_TYPES = Object.freeze(["image", "video_cover", "video"]);
const VIDEO_PROVIDERS = Object.freeze(["youtube", "bilibili", "direct"]);
const SOURCE_KINDS = Object.freeze(["manual", "webhook", "rss"]);
const FORMATS = Object.freeze(["rss", "atom", "json", "apify"]);
const ID_PATTERN = /^[a-f0-9]{64}$/;
const SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const IDOL_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const MAX_TEXT_LENGTH = 10000;
const MAX_MEDIA_ITEMS = 9;
const MAX_INGEST_ITEMS = 50;

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function notFoundError(message) {
  const error = new Error(message);
  error.statusCode = 404;
  return error;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeText(value) {
  return String(value || "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
}

function cleanOptionalString(value, label, maxLength) {
  if (value === undefined || value === null) {
    return "";
  }
  const text = sanitizeText(value);
  if (text.length > maxLength) {
    throw validationError(`${label}过长`);
  }
  return text;
}

function cleanRequiredString(value, label, maxLength) {
  const text = cleanOptionalString(value, label, maxLength);
  if (!text) {
    throw validationError(`${label}不能为空`);
  }
  return text;
}

function normalizePlatform(value) {
  const platform = String(value || "").trim().toLowerCase();
  if (!PLATFORMS.includes(platform)) {
    throw validationError("动态平台只能是 instagram、x、weibo、youtube 或 bilibili");
  }
  return platform;
}

function normalizeHttpUrl(value, label, maxLength, { allowEmpty = true } = {}) {
  const raw = cleanOptionalString(value, label, maxLength);
  if (!raw) {
    if (allowEmpty) {
      return "";
    }
    throw validationError(`${label}不能为空`);
  }
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("protocol");
    }
    if (url.username || url.password) {
      throw new Error("credentials");
    }
    return url.toString();
  } catch {
    throw validationError(`${label}必须是有效的 http/https 地址`);
  }
}

function normalizeEmbedUrl(value) {
  const raw = cleanOptionalString(value, "视频嵌入地址", 2048);
  if (!raw) {
    return "";
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw validationError("视频嵌入地址不在白名单内");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw validationError("视频嵌入地址不在白名单内");
  }
  const host = url.hostname.toLowerCase();
  if (
    (host === "www.youtube-nocookie.com" || host === "www.youtube.com")
    && /^\/embed\/[A-Za-z0-9_-]+$/.test(url.pathname)
  ) {
    return url.toString();
  }
  if (host === "player.bilibili.com" && url.pathname === "/player.html") {
    return url.toString();
  }
  throw validationError("视频嵌入地址不在白名单内");
}

function normalizeMedia(input) {
  if (input === undefined || input === null) {
    return [];
  }
  if (!Array.isArray(input)) {
    throw validationError("动态图片列表格式不正确");
  }
  if (input.length > MAX_MEDIA_ITEMS) {
    throw validationError(`单条动态最多 ${MAX_MEDIA_ITEMS} 项媒体`);
  }
  const out = [];
  const seen = new Set();
  for (const item of input) {
    if (!isPlainObject(item)) {
      throw validationError("动态图片格式不正确");
    }
    const type = String(item.type || "image").trim();
    if (!MEDIA_TYPES.includes(type)) {
      throw validationError("动态媒体类型不正确");
    }
    const url = normalizeHttpUrl(item.url, "动态媒体地址", 2048, { allowEmpty: false });
    if (seen.has(url)) {
      continue;
    }
    seen.add(url);
    const media = { type, url };
    if (item.thumbUrl) {
      media.thumbUrl = normalizeHttpUrl(item.thumbUrl, "动态缩略图地址", 2048);
    }
    if (type === "video") {
      const provider = cleanOptionalString(item.provider, "视频平台", 20).toLowerCase();
      if (provider) {
        if (!VIDEO_PROVIDERS.includes(provider)) {
          throw validationError("视频平台只能是 youtube、bilibili 或 direct");
        }
        media.provider = provider;
      }
      const videoId = cleanOptionalString(item.videoId, "视频编号", 64);
      if (videoId) {
        media.videoId = videoId;
      }
      const embedUrl = normalizeEmbedUrl(item.embedUrl);
      if (embedUrl) {
        media.embedUrl = embedUrl;
      }
    }
    for (const key of ["width", "height"]) {
      if (item[key] !== undefined && item[key] !== null) {
        const value = Number(item[key]);
        if (!Number.isSafeInteger(value) || value <= 0 || value > 20000) {
          throw validationError("动态图片尺寸不正确");
        }
        media[key] = value;
      }
    }
    if (item.alt) {
      media.alt = cleanOptionalString(item.alt, "图片替代文字", 200);
    }
    out.push(media);
  }
  return out;
}

function normalizeHashtags(input) {
  if (input === undefined || input === null) {
    return [];
  }
  if (!Array.isArray(input)) {
    throw validationError("话题标签格式不正确");
  }
  if (input.length > 30) {
    throw validationError("话题标签最多 30 个");
  }
  const seen = new Set();
  const out = [];
  for (const item of input) {
    const tag = sanitizeText(item).replace(/^#/, "").slice(0, 40);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

function optionalCount(value, label) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) {
    throw validationError(`${label}必须是非负整数`);
  }
  return number;
}

function computePostId(idolId, platform, externalPostId) {
  return crypto
    .createHash("sha256")
    .update(`${idolId}:${platform}:${externalPostId}`)
    .digest("hex");
}

function normalizePostInput(input, { now = Date.now, defaultSourceKind = "manual" } = {}) {
  if (!isPlainObject(input)) {
    throw validationError("动态内容格式不正确");
  }
  const idolId = String(input.idolId || "").trim().toLowerCase();
  if (!IDOL_ID_PATTERN.test(idolId)) {
    throw validationError("动态所属偶像标识不正确");
  }
  const platform = normalizePlatform(input.platform);
  const textContent = sanitizeText(input.textContent);
  if (!textContent) {
    throw validationError("动态正文不能为空");
  }
  if (textContent.length > MAX_TEXT_LENGTH) {
    throw validationError("动态正文过长");
  }
  const media = normalizeMedia(input.media);
  const hashtags = normalizeHashtags(input.hashtags);
  const originalUrl = normalizeHttpUrl(input.originalUrl, "原帖地址", 1024);
  const locationLabel = cleanOptionalString(input.locationLabel, "地点", 120);
  const authorHandle = cleanOptionalString(input.authorHandle, "作者账号", 120);
  const authorName = cleanOptionalString(input.authorName, "作者昵称", 120);
  const authorAvatarUrl = normalizeHttpUrl(input.authorAvatarUrl, "作者头像地址", 1024);

  let externalPostId = cleanOptionalString(input.externalPostId, "动态外部编号", 160);
  if (!externalPostId) {
    // 手动录入没有外部编号时，用正文+时间生成稳定编号，重复提交天然幂等。
    externalPostId = `manual:${crypto
      .createHash("sha256")
      .update(`${textContent}\n${input.publishedAt ?? ""}`)
      .digest("hex")
      .slice(0, 40)}`;
  }

  const publishedAt = input.publishedAt === undefined || input.publishedAt === null
    ? Number(now())
    : Number(input.publishedAt);
  if (!Number.isSafeInteger(publishedAt) || publishedAt < 0) {
    throw validationError("发布时间不正确");
  }

  const sourceKindRaw = String(input.sourceKind || defaultSourceKind).trim();
  if (!SOURCE_KINDS.includes(sourceKindRaw)) {
    throw validationError("动态来源类型不正确");
  }

  const sourceIdRaw = String(input.sourceId || "").trim().toLowerCase();
  if (sourceIdRaw && !SOURCE_ID_PATTERN.test(sourceIdRaw)) {
    throw validationError("动态所属订阅源标识不正确");
  }

  return {
    id: computePostId(idolId, platform, externalPostId),
    idolId,
    platform,
    externalPostId,
    authorHandle,
    authorName,
    authorAvatarUrl,
    textContent,
    media,
    hashtags,
    originalUrl,
    locationLabel,
    likeCount: optionalCount(input.likeCount, "点赞数"),
    commentCount: optionalCount(input.commentCount, "评论数"),
    repostCount: optionalCount(input.repostCount, "转发数"),
    isPinned: Boolean(input.isPinned),
    sourceKind: sourceKindRaw,
    sourceId: sourceIdRaw || null,
    publishedAt,
    fetchedAt: input.fetchedAt === undefined || input.fetchedAt === null
      ? Number(now())
      : Number(input.fetchedAt),
  };
}

function parseJson(value, fallback) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (typeof value === "object") {
    return value;
  }
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
}

// 历史脏数据兜底：早期解析器会把 Markdown 链接尾巴 `](https://...)` 当成话题，
// 这里在读取时静默过滤，无需手动删库即可从界面消失。
function mapStoredHashtags(value) {
  const list = parseJson(value, []);
  if (!Array.isArray(list)) {
    return [];
  }
  return list.filter((tag) => (
    typeof tag === "string"
    && tag
    && !tag.includes("://")
    && !/^[\]()]/.test(tag)
  ));
}

// 过滤历史库里曾误抓的微博小图标/表情链接（如摄像机图标 timeline_card_small_video_default.png），
// 避免在重新同步修复之前把小图标放大当主图展示。
function mapStoredMedia(value) {
  const list = parseJson(value, []);
  if (!Array.isArray(list)) {
    return [];
  }
  return list.filter((item) => {
    if (!item || typeof item !== "object") {
      return false;
    }
    if (item.type !== "video" && isDecorativeIconUrl(item.url)) {
      return false;
    }
    return true;
  });
}

function mapPostRow(row) {
  return {
    id: String(row.id),
    idolId: String(row.idolId || ""),
    platform: String(row.platform || ""),
    externalPostId: String(row.externalPostId || ""),
    authorHandle: String(row.authorHandle || ""),
    authorName: String(row.authorName || ""),
    authorAvatarUrl: String(row.authorAvatarUrl || ""),
    textContent: String(row.textContent || ""),
    media: mapStoredMedia(row.mediaJson),
    hashtags: mapStoredHashtags(row.hashtagsJson),
    originalUrl: String(row.originalUrl || ""),
    locationLabel: String(row.locationLabel || ""),
    likeCount: row.likeCount === null || row.likeCount === undefined ? null : Number(row.likeCount),
    commentCount: row.commentCount === null || row.commentCount === undefined ? null : Number(row.commentCount),
    repostCount: row.repostCount === null || row.repostCount === undefined ? null : Number(row.repostCount),
    isPinned: Number(row.isPinned) === 1 || row.isPinned === true,
    sourceKind: String(row.sourceKind || "manual"),
    sourceId: row.sourceId ? String(row.sourceId) : null,
    sourceName: String(row.sourceName || ""),
    publishedAt: Number(row.publishedAt || 0),
    fetchedAt: Number(row.fetchedAt || 0),
    createdAt: Number(row.createdAt || 0),
    updatedAt: Number(row.updatedAt || 0),
  };
}

function mapSourceRow(row) {
  return {
    id: String(row.id),
    idolId: String(row.idolId || ""),
    platform: String(row.platform || ""),
    name: String(row.name || ""),
    feedUrl: String(row.feedUrl || ""),
    format: String(row.format || "rss"),
    enabled: Number(row.enabled) === 1 || row.enabled === true,
    lastSyncedAt: row.lastSyncedAt === null || row.lastSyncedAt === undefined
      ? null
      : Number(row.lastSyncedAt),
    lastStatus: String(row.lastStatus || "idle"),
    lastError: String(row.lastError || ""),
    createdAt: Number(row.createdAt || 0),
    updatedAt: Number(row.updatedAt || 0),
  };
}

const POST_COLUMNS = `
  id,
  idol_id AS idolId,
  platform,
  external_post_id AS externalPostId,
  author_handle AS authorHandle,
  author_name AS authorName,
  author_avatar_url AS authorAvatarUrl,
  text_content AS textContent,
  media_json AS mediaJson,
  hashtags_json AS hashtagsJson,
  original_url AS originalUrl,
  location_label AS locationLabel,
  like_count AS likeCount,
  comment_count AS commentCount,
  repost_count AS repostCount,
  is_pinned AS isPinned,
  source_kind AS sourceKind,
  source_id AS sourceId,
  published_at AS publishedAt,
  fetched_at AS fetchedAt,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

const SOURCE_COLUMNS = `
  id,
  idol_id AS idolId,
  platform,
  name,
  feed_url AS feedUrl,
  format,
  enabled,
  last_synced_at AS lastSyncedAt,
  last_status AS lastStatus,
  last_error AS lastError,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

function encodeCursor(item) {
  if (!item) {
    return null;
  }
  const payload = JSON.stringify({
    p: item.isPinned ? 1 : 0,
    t: item.publishedAt,
    id: item.id,
  });
  return Buffer.from(payload, "utf8").toString("base64url");
}

function decodeCursor(raw) {
  if (!raw) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(String(raw), "base64url").toString("utf8"));
    if (
      !Number.isInteger(data?.p) || (data.p !== 0 && data.p !== 1)
      || !Number.isSafeInteger(data?.t) || data.t < 0
      || typeof data?.id !== "string" || !ID_PATTERN.test(data.id)
    ) {
      throw new Error("invalid");
    }
    return { pinned: data.p, publishedAt: data.t, id: data.id };
  } catch {
    throw validationError("分页游标不正确");
  }
}

function escapeLike(value) {
  return String(value || "").replace(/[\\%_]/g, (match) => `\\${match}`);
}

function createIdolFeedStore({
  pool,
  now = Date.now,
  generateSourceId,
  allowedPrivateHosts = [],
} = {}) {
  if (!pool) {
    throw new Error("idol feed store requires a MySQL pool");
  }

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS idol_feed_posts (
        id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        idol_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        platform ENUM('instagram', 'x', 'weibo', 'youtube', 'bilibili') NOT NULL,
        external_post_id VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        author_handle VARCHAR(120) NOT NULL DEFAULT '',
        author_name VARCHAR(120) NOT NULL DEFAULT '',
        author_avatar_url VARCHAR(1024) NOT NULL DEFAULT '',
        text_content TEXT NOT NULL,
        media_json JSON NOT NULL,
        hashtags_json JSON NOT NULL,
        original_url VARCHAR(1024) NOT NULL DEFAULT '',
        location_label VARCHAR(120) NOT NULL DEFAULT '',
        like_count INT UNSIGNED DEFAULT NULL,
        comment_count INT UNSIGNED DEFAULT NULL,
        repost_count INT UNSIGNED DEFAULT NULL,
        is_pinned TINYINT(1) NOT NULL DEFAULT 0,
        source_kind ENUM('manual', 'webhook', 'rss') NOT NULL DEFAULT 'manual',
        -- 记录动态由哪个订阅源首次写入，删除订阅源时据此级联清理内容。
        source_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
        published_at BIGINT UNSIGNED NOT NULL,
        fetched_at BIGINT UNSIGNED NOT NULL,
        created_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY idol_feed_dedup_uq (idol_id, platform, external_post_id),
        KEY idol_feed_timeline_idx (is_pinned, published_at, id),
        KEY idol_feed_idol_platform_idx (idol_id, platform, published_at),
        KEY idol_feed_source_idx (source_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS idol_feed_sources (
        id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        idol_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        platform ENUM('instagram', 'x', 'weibo', 'youtube', 'bilibili') NOT NULL,
        name VARCHAR(120) NOT NULL,
        feed_url VARCHAR(1024) NOT NULL,
        format ENUM('rss', 'atom', 'json', 'apify') NOT NULL DEFAULT 'rss',
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        last_synced_at BIGINT UNSIGNED DEFAULT NULL,
        last_status VARCHAR(32) NOT NULL DEFAULT 'idle',
        last_error VARCHAR(300) NOT NULL DEFAULT '',
        created_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY idol_feed_sources_idol_idx (idol_id, platform, enabled)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 存量 MySQL 表的 platform ENUM 不含新平台时自动升级；查不到列信息时安全跳过。
    try {
      const [rows] = await pool.query(
        `SELECT
          TABLE_NAME AS tableName,
          COLUMN_TYPE AS columnType
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('idol_feed_posts', 'idol_feed_sources')
          AND COLUMN_NAME = 'platform'`,
      );
      const columnTypes = new Map(
        (Array.isArray(rows) ? rows : []).map((row) => [
          String(row.tableName || "").toLowerCase(),
          String(row.columnType || "").toLowerCase(),
        ]),
      );
      for (const table of ["idol_feed_posts", "idol_feed_sources"]) {
        const columnType = columnTypes.get(table);
        if (!columnType) {
          continue;
        }
        if (columnType.includes("youtube") && columnType.includes("bilibili")) {
          continue;
        }
        await pool.query(
          `ALTER TABLE ${table}
          MODIFY COLUMN platform ENUM('instagram', 'x', 'weibo', 'youtube', 'bilibili') NOT NULL`,
        );
      }
    } catch (error) {
      // 迁移是尽力而为：权限不足或元数据不可读时保留旧 ENUM，不阻断启动。
      console.warn(`动态平台 ENUM 自动迁移跳过：${error?.message || error || "未知错误"}`);
    }

    // 存量表补 source_id：老数据保持 NULL，订阅源下次同步时会把命中的旧动态认领回该源。
    try {
      const [rows] = await pool.query(
        `SELECT COLUMN_NAME AS columnName
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'idol_feed_posts'
          AND COLUMN_NAME = 'source_id'`,
      );
      if (Array.isArray(rows) && rows.length === 0) {
        await pool.query(
          `ALTER TABLE idol_feed_posts
          ADD COLUMN source_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL AFTER source_kind,
          ADD KEY idol_feed_source_idx (source_id)`,
        );
      }
    } catch (error) {
      // 权限不足时保留旧表结构，删除订阅源只会清理新写入的动态。
      console.warn(`动态订阅源归属列自动迁移跳过：${error?.message || error || "未知错误"}`);
    }

    // 存量订阅源表 format ENUM 缺少 apify 时自动升级，使线上添加 Instagram Apify 源零手工迁移。
    try {
      const [rows] = await pool.query(
        `SELECT COLUMN_TYPE AS columnType
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'idol_feed_sources'
          AND COLUMN_NAME = 'format'`,
      );
      const columnType = String(rows?.[0]?.columnType || "").toLowerCase();
      if (columnType && !columnType.includes("apify")) {
        await pool.query(
          `ALTER TABLE idol_feed_sources
          MODIFY COLUMN format ENUM('rss', 'atom', 'json', 'apify') NOT NULL DEFAULT 'rss'`,
        );
      }
    } catch (error) {
      console.warn(`动态订阅源格式 ENUM 自动迁移跳过：${error?.message || error || "未知错误"}`);
    }
  }

  async function getPost(id) {
    const key = String(id || "").trim().toLowerCase();
    if (!ID_PATTERN.test(key)) {
      return null;
    }
    const [rows] = await pool.execute(
      `SELECT ${POST_COLUMNS} FROM idol_feed_posts WHERE id = ? LIMIT 1`,
      [key],
    );
    return rows?.[0] ? mapPostRow(rows[0]) : null;
  }

  async function list({
    idolId = "all",
    platform = "all",
    q = "",
    cursor = null,
    limit = 20,
  } = {}) {
    const safeLimit = Math.min(50, Math.max(1, Number.isSafeInteger(Number(limit)) ? Number(limit) : 20));
    const where = [];
    const params = [];
    if (idolId && idolId !== "all") {
      if (!IDOL_ID_PATTERN.test(String(idolId))) {
        throw validationError("偶像筛选条件不正确");
      }
      where.push("idol_id = ?");
      params.push(String(idolId));
    }
    if (platform && platform !== "all") {
      where.push("platform = ?");
      params.push(normalizePlatform(platform));
    }
    const keyword = String(q || "").trim().slice(0, 100);
    if (keyword) {
      const like = `%${escapeLike(keyword)}%`;
      where.push("(text_content LIKE ? ESCAPE '\\\\' OR author_name LIKE ? ESCAPE '\\\\' OR hashtags_json LIKE ? ESCAPE '\\\\' OR source_id IN (SELECT id FROM idol_feed_sources WHERE name LIKE ? ESCAPE '\\\\'))");
      params.push(like, like, like, like);
    }
    const cursorData = decodeCursor(cursor);
    if (cursorData) {
      where.push(`(
        is_pinned < ?
        OR (is_pinned = ? AND published_at < ?)
        OR (is_pinned = ? AND published_at = ? AND id > ?)
      )`);
      params.push(
        cursorData.pinned,
        cursorData.pinned,
        cursorData.publishedAt,
        cursorData.pinned,
        cursorData.publishedAt,
        cursorData.id,
      );
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    // 多取一条用于精准判断是否还有下一页，避免刚好整页时多发一次空请求。
    const [rows] = await pool.execute(
      `SELECT ${POST_COLUMNS}
      FROM idol_feed_posts
      ${whereSql}
      ORDER BY is_pinned DESC, published_at DESC, id ASC
      LIMIT ${safeLimit + 1}`,
      params,
    );
    const hasMore = (rows || []).length > safeLimit;
    const items = (rows || []).slice(0, safeLimit).map(mapPostRow);
    // 动态展示名以订阅源配置名称为准：一次批量补齐本页命中的订阅源名称，
    // 避免前端为每张卡片单独查源，也避免改名后展示名滞后。
    const sourceIds = [...new Set(items.map((item) => item.sourceId).filter(Boolean))];
    if (sourceIds.length > 0) {
      const placeholders = sourceIds.map(() => "?").join(", ");
      const [sourceRows] = await pool.execute(
        `SELECT id, name FROM idol_feed_sources WHERE id IN (${placeholders})`,
        sourceIds,
      );
      const sourceNameById = new Map(
        (sourceRows || []).map((row) => [String(row.id), String(row.name || "")]),
      );
      for (const item of items) {
        item.sourceName = item.sourceId ? sourceNameById.get(item.sourceId) || "" : "";
      }
    }

    // totalStored 表示整个动态库的存量，不受当前筛选影响；
    // 前端据此区分“动态库为空”与“筛选结果为空”。
    const [countRows] = await pool.execute(
      "SELECT COUNT(*) AS count FROM idol_feed_posts",
    );
    return {
      items,
      nextCursor: hasMore && items.length > 0 ? encodeCursor(items[items.length - 1]) : null,
      totalStored: Number(countRows?.[0]?.count || 0),
    };
  }

  async function ingest(items, {
    sourceKind = "rss",
    sourceId = "",
    fetchedAt = now(),
    skipExisting = false,
  } = {}) {
    if (!Array.isArray(items)) {
      throw validationError("批量动态必须是数组");
    }
    if (items.length > MAX_INGEST_ITEMS) {
      throw validationError(`单次最多写入 ${MAX_INGEST_ITEMS} 条动态`);
    }
    const normalizedSourceId = String(sourceId || "").trim().toLowerCase();
    if (normalizedSourceId && !SOURCE_ID_PATTERN.test(normalizedSourceId)) {
      throw validationError("动态所属订阅源标识不正确");
    }
    const insertColumnsSql = `id, idol_id, platform, external_post_id, author_handle, author_name,
            author_avatar_url, text_content, media_json, hashtags_json, original_url,
            location_label, like_count, comment_count, repost_count, is_pinned,
            source_kind, source_id, published_at, fetched_at, created_at, updated_at`;
    const insertValuesSql = "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
    // skipExisting 用于订阅源同步：INSERT IGNORE 命中主键/唯一键时返回 affectedRows = 0，
    // 在 mysql2 默认 CLIENT_FOUND_ROWS 下也不会把重复动态误算为新增。
    const insertSql = skipExisting
      ? `INSERT IGNORE INTO idol_feed_posts (
            ${insertColumnsSql}
          ) VALUES ${insertValuesSql}`
      : `INSERT INTO idol_feed_posts (
            ${insertColumnsSql}
          ) VALUES ${insertValuesSql}
          ON DUPLICATE KEY UPDATE
            author_handle = VALUES(author_handle),
            author_name = VALUES(author_name),
            author_avatar_url = VALUES(author_avatar_url),
            text_content = VALUES(text_content),
            media_json = VALUES(media_json),
            hashtags_json = VALUES(hashtags_json),
            original_url = VALUES(original_url),
            location_label = VALUES(location_label),
            like_count = VALUES(like_count),
            comment_count = VALUES(comment_count),
            repost_count = VALUES(repost_count),
            is_pinned = VALUES(is_pinned),
            source_kind = VALUES(source_kind),
            source_id = COALESCE(source_id, VALUES(source_id)),
            published_at = VALUES(published_at),
            fetched_at = VALUES(fetched_at),
            updated_at = VALUES(updated_at)`;
    let inserted = 0;
    let updated = 0;
    let duplicates = 0;
    let failed = 0;
    let firstError = "";
    for (const raw of items) {
      try {
        const normalized = normalizePostInput(raw, {
          now,
          defaultSourceKind: sourceKind,
        });
        normalized.sourceKind = sourceKind;
        normalized.sourceId = normalizedSourceId || normalized.sourceId;
        normalized.fetchedAt = Number(fetchedAt);
        normalized.updatedAt = Number(now());
        const [result] = await pool.execute(
          insertSql,
          [
            normalized.id,
            normalized.idolId,
            normalized.platform,
            normalized.externalPostId,
            normalized.authorHandle,
            normalized.authorName,
            normalized.authorAvatarUrl,
            normalized.textContent,
            JSON.stringify(normalized.media),
            JSON.stringify(normalized.hashtags),
            normalized.originalUrl,
            normalized.locationLabel,
            normalized.likeCount,
            normalized.commentCount,
            normalized.repostCount,
            normalized.isPinned ? 1 : 0,
            normalized.sourceKind,
            normalized.sourceId || null,
            normalized.publishedAt,
            normalized.fetchedAt,
            normalized.updatedAt,
            normalized.updatedAt,
          ],
        );
        const affected = Number(result?.affectedRows ?? 1);
        if (affected === 2) {
          updated += 1;
        } else if (affected === 0) {
          duplicates += 1;
          // 迁移前入库的旧动态没有归属，命中后认领给当前订阅源，保证删除订阅源能级联清理。
          if (normalized.sourceId) {
            try {
              await pool.execute(
                "UPDATE idol_feed_posts SET source_id = ? WHERE id = ? AND source_id IS NULL AND source_kind = 'rss'",
                [normalized.sourceId, normalized.id],
              );
            } catch {
              // 认领失败只影响历史数据清理，不阻断本次同步。
            }
          }
          // 修复历史上因未解析 <video> 而只存下微博小图标或空媒体的 RSS 视频动态。
          if (
            normalized.sourceKind === "rss"
            && normalized.media.some((item) => item.type === "video")
          ) {
            try {
              const [repairResult] = await pool.execute(
                `UPDATE idol_feed_posts
                SET text_content = ?, media_json = ?, updated_at = ?
                WHERE id = ?
                  AND source_kind = 'rss'
                  AND (
                    media_json = JSON_ARRAY()
                    OR CAST(media_json AS CHAR) LIKE '%timeline_card_small_%'
                    OR CAST(media_json AS CHAR) LIKE '%face.t.sinajs.cn%'
                    OR CAST(media_json AS CHAR) LIKE '%/emoticon/%'
                  )`,
                [
                  normalized.textContent,
                  JSON.stringify(normalized.media),
                  normalized.updatedAt,
                  normalized.id,
                ],
              );
              if (Number(repairResult?.affectedRows || 0) > 0) {
                updated += 1;
                duplicates = Math.max(0, duplicates - 1);
              }
            } catch {
              // 历史视频媒体修复失败不阻断本次同步。
            }
          }
        } else {
          inserted += 1;
        }
      } catch (error) {
        failed += 1;
        if (!firstError) {
          firstError = String(error?.message || error || "动态入库失败").slice(0, 300);
          console.warn(`动态批量入库失败：${firstError}`);
        }
      }
    }
    return {
      inserted,
      updated,
      // skipped 保持“未写入条目总数”的旧语义，duplicates / failed 供调用方细分。
      skipped: duplicates + failed,
      duplicates,
      failed,
      ...(firstError ? { firstError } : {}),
    };
  }

  async function removePost(id) {
    const key = String(id || "").trim().toLowerCase();
    if (!ID_PATTERN.test(key)) {
      throw validationError("动态编号不正确");
    }
    const [result] = await pool.execute("DELETE FROM idol_feed_posts WHERE id = ?", [key]);
    return Number(result?.affectedRows || 0) > 0;
  }

  async function getSource(id) {
    const key = String(id || "").trim().toLowerCase();
    if (!SOURCE_ID_PATTERN.test(key)) {
      return null;
    }
    const [rows] = await pool.execute(
      `SELECT ${SOURCE_COLUMNS} FROM idol_feed_sources WHERE id = ? LIMIT 1`,
      [key],
    );
    return rows?.[0] ? mapSourceRow(rows[0]) : null;
  }

  async function listSources() {
    const [rows] = await pool.execute(
      `SELECT ${SOURCE_COLUMNS} FROM idol_feed_sources ORDER BY created_at ASC, id ASC`,
    );
    return (rows || []).map(mapSourceRow);
  }

  function defaultSourceId() {
    // 订阅源主键使用不可预测的随机值，避免由业务字段推导后被外部枚举或覆盖。
    return crypto.randomBytes(16).toString("hex");
  }

  async function findSourceByTuple(idolId, platform, feedUrl) {
    const [rows] = await pool.execute(
      `SELECT ${SOURCE_COLUMNS} FROM idol_feed_sources
      WHERE idol_id = ? AND platform = ? AND feed_url = ? LIMIT 1`,
      [idolId, platform, feedUrl],
    );
    return rows?.[0] ? mapSourceRow(rows[0]) : null;
  }

  async function upsertSource(input) {
    if (!isPlainObject(input)) {
      throw validationError("订阅源配置格式不正确");
    }
    const idolId = String(input.idolId || "").trim().toLowerCase();
    if (!IDOL_ID_PATTERN.test(idolId)) {
      throw validationError("订阅源所属偶像标识不正确");
    }
    const platform = normalizePlatform(input.platform);
    const name = cleanRequiredString(input.name, "订阅源名称", 120);
    const format = String(input.format || "rss").trim().toLowerCase();
    if (!FORMATS.includes(format)) {
      throw validationError("订阅源格式只能是 rss、atom、json 或 apify");
    }
    let feedUrl = "";
    if (format === "apify") {
      if (platform !== "instagram") {
        throw validationError("Apify 采集格式目前仅支持 Instagram 订阅源");
      }
      feedUrl = normalizeInstagramApifyUrl(input.feedUrl);
      if (!feedUrl) {
        throw validationError("请填写有效的 Instagram 用户名或公开主页链接（如 silencewang.0917）");
      }
    } else {
      // 默认仍拦截全部内网地址；只有显式白名单内的主机允许保存。
      const url = validateFeedUrl(input.feedUrl, { allowedPrivateHosts });
      feedUrl = url.toString();
    }
    const explicitId = String(input.id || "").trim().toLowerCase();
    if (explicitId && !SOURCE_ID_PATTERN.test(explicitId)) {
      throw validationError("订阅源标识格式不正确");
    }
    const existing = explicitId ? await getSource(explicitId) : null;
    if (explicitId && !existing) {
      throw notFoundError("订阅源不存在，无法编辑");
    }
    if (existing) {
      // 偶像与平台决定动态归属，编辑时禁止改动，避免历史内容被错误迁移。
      if (existing.idolId !== idolId) {
        throw validationError("切换偶像请删除订阅源后重建");
      }
      if (existing.platform !== platform) {
        throw validationError("切换平台请删除订阅源后重建");
      }
    }
    const conflicting = await findSourceByTuple(idolId, platform, feedUrl);
    if (conflicting && conflicting.id !== explicitId) {
      throw validationError(
        existing
          ? "该订阅地址已被其他订阅源使用"
          : "该偶像与平台下已存在相同订阅地址",
      );
    }
    let id = explicitId;
    if (!id) {
      let attempts = 0;
      do {
        id = (generateSourceId || defaultSourceId)({ idolId, platform, feedUrl });
        attempts += 1;
        if (attempts > 5) {
          throw new Error("订阅源标识生成冲突");
        }
        if (!SOURCE_ID_PATTERN.test(id)) {
          throw new Error("订阅源标识生成失败");
        }
      } while (await getSource(id));
    }
    const enabled = input.enabled === undefined
      ? (existing ? existing.enabled : true)
      : Boolean(input.enabled);
    const timestamp = Number(now());
    const createdAt = existing?.createdAt || timestamp;

    await pool.execute(
      `INSERT INTO idol_feed_sources (
        id, idol_id, platform, name, feed_url, format, enabled,
        last_synced_at, last_status, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        idol_id = VALUES(idol_id),
        platform = VALUES(platform),
        name = VALUES(name),
        feed_url = VALUES(feed_url),
        format = VALUES(format),
        enabled = VALUES(enabled),
        updated_at = VALUES(updated_at)`,
      [
        id,
        idolId,
        platform,
        name,
        feedUrl,
        format,
        enabled ? 1 : 0,
        existing?.lastSyncedAt ?? null,
        existing?.lastStatus || "idle",
        existing?.lastError || "",
        createdAt,
        timestamp,
      ],
    );
    const saved = await getSource(id);
    if (!saved) {
      throw new Error("订阅源写入后未能读取");
    }
    return saved;
  }

  async function removeSource(id) {
    const key = String(id || "").trim().toLowerCase();
    if (!SOURCE_ID_PATTERN.test(key)) {
      throw validationError("订阅源标识无效");
    }
    const existing = await getSource(key);
    if (!existing) {
      return { removed: false, removedPosts: 0 };
    }
    // 删除订阅源时级联清理由它写入的动态；事务保证不会出现“源删了、内容还在”的半完成状态。
    const connection = typeof pool.getConnection === "function" ? await pool.getConnection() : null;
    const executor = connection || pool;
    try {
      if (connection) {
        await connection.beginTransaction();
      }
      const [postResult] = await executor.execute(
        "DELETE FROM idol_feed_posts WHERE source_id = ?",
        [key],
      );
      const [sourceResult] = await executor.execute(
        "DELETE FROM idol_feed_sources WHERE id = ?",
        [key],
      );
      if (connection) {
        await connection.commit();
      }
      return {
        removed: Number(sourceResult?.affectedRows || 0) > 0,
        removedPosts: Number(postResult?.affectedRows || 0),
      };
    } catch (error) {
      if (connection) {
        try {
          await connection.rollback();
        } catch {
          // 回滚失败时保留原始错误，避免掩盖根因。
        }
      }
      throw error;
    } finally {
      if (connection) {
        connection.release?.();
      }
    }
  }

  async function updateSourceStatus(id, { lastSyncedAt, lastStatus, lastError } = {}) {
    const key = String(id || "").trim().toLowerCase();
    if (!SOURCE_ID_PATTERN.test(key)) {
      return false;
    }
    const [result] = await pool.execute(
      `UPDATE idol_feed_sources
      SET last_synced_at = ?, last_status = ?, last_error = ?, updated_at = ?
      WHERE id = ?`,
      [
        lastSyncedAt ?? null,
        String(lastStatus || "idle").slice(0, 32),
        String(lastError || "").slice(0, 300),
        Number(now()),
        key,
      ],
    );
    return Number(result?.affectedRows || 0) > 0;
  }

  return {
    initialize,
    ingest,
    list,
    listSources,
    getPost,
    getSource,
    removePost,
    removeSource,
    updateSourceStatus,
    upsertSource,
  };
}

module.exports = {
  MAX_INGEST_ITEMS,
  computePostId,
  createIdolFeedStore,
  decodeCursor,
  encodeCursor,
  normalizePostInput,
};
