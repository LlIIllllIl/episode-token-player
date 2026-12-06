"use strict";

const crypto = require("node:crypto");

const IDOL_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const BIRTHDAY_PATTERN = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const PLATFORMS = Object.freeze(["instagram", "x", "weibo", "youtube", "bilibili"]);
const ERA_IDS = Object.freeze(["starlight", "romanova", "sanctuary", "editorial"]);

const SEED_IDOLS = Object.freeze([
  {
    id: "sulong",
    name: "汪苏泷",
    englishName: "Silence Wang",
    stageTitle: "罗曼城 · 十万伏特主理人",
    fandomName: "小泷包",
    mascotName: "素龙",
    mascotAvatarUrl: "/assets/img/decor/sulong-mascot-v3.webp",
    aiPersonaId: "sulong",
    birthday: "09-17",
    nextEventLabel: "罗曼城 · 十万伏特巡演",
    nextEventDate: "09-17",
    theme: {
      accentColor: "#F05A97",
      accentSoft: "#FFD8E9",
      eraId: "romanova",
      eraName: "十万伏特 · 罗曼城",
      badgeText: "0917",
    },
    socialAccounts: {
      instagram: { handle: "@silencewang.0917", url: "https://www.instagram.com/silencewang.0917/" },
      x: {
        handle: "@SilenceWang",
        url: "https://x.com/search?q=%E6%B1%AA%E8%8B%8F%E6%B3%B7",
      },
      weibo: { handle: "@汪苏泷", url: "https://weibo.com/u/1751675285" },
    },
    supportSlogans: ["汪苏泷 十万伏特", "欢迎来到罗曼城", "0917 罗曼城不打烊"],
    favoriteTreat: { id: "leaf", label: "嫩叶" },
    sortOrder: 10,
    enabled: true,
  },
  {
    id: "pangbao",
    name: "林俊杰",
    englishName: "JJ Lin",
    stageTitle: "圣所 · JJ20 星海引路人",
    fandomName: "JM",
    mascotName: "胖宝",
    mascotAvatarUrl: "/assets/img/decor/pangbao-mascot-v4.webp",
    aiPersonaId: "pangbao",
    birthday: "03-27",
    nextEventLabel: "圣所 · JJ20 世界巡演",
    nextEventDate: "03-27",
    theme: {
      accentColor: "#A682F5",
      accentSoft: "#E9DCF6",
      eraId: "sanctuary",
      eraName: "圣所 · JJ20",
      badgeText: "0327",
    },
    socialAccounts: {
      instagram: { handle: "@jjlin", url: "https://www.instagram.com/jjlin/" },
      x: { handle: "@JJ_Lin", url: "https://x.com/JJ_Lin" },
      weibo: { handle: "@林俊杰", url: "https://weibo.com/u/1195354434" },
    },
    supportSlogans: ["林俊杰 JJ20 圣所", "圣所星海 · 一千年以后", "0917 × 0327 双担永恒"],
    favoriteTreat: { id: "coffee", label: "Miracle 咖啡" },
    sortOrder: 20,
    enabled: true,
  },
]);

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanOptionalString(value, label, maxLength) {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw validationError(`${label}格式不正确`);
  }
  const text = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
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

function normalizeUrl(value, label, maxLength, { allowLocalPath = false } = {}) {
  const raw = cleanOptionalString(value, label, maxLength);
  if (!raw) {
    return "";
  }
  if (allowLocalPath && raw.startsWith("/") && !raw.startsWith("//")) {
    return raw;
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

function normalizeTheme(input) {
  if (!isPlainObject(input)) {
    throw validationError("应援主题配置不能为空");
  }
  const accentColor = String(input.accentColor || "").trim();
  if (!COLOR_PATTERN.test(accentColor)) {
    throw validationError("应援主题色必须是 #RRGGBB 格式");
  }
  const accentSoftRaw = String(input.accentSoft || "").trim();
  const accentSoft = accentSoftRaw
    ? (COLOR_PATTERN.test(accentSoftRaw) ? accentSoftRaw : "")
    : accentColor;
  const eraId = String(input.eraId || "starlight").trim();
  if (!ERA_IDS.includes(eraId)) {
    throw validationError("应援 Era 主题不正确");
  }
  return {
    accentColor,
    accentSoft,
    eraId,
    eraName: cleanOptionalString(input.eraName, "Era 主题名", 120) || "星光主题",
    badgeText: cleanOptionalString(input.badgeText, "偶像徽标文字", 16),
  };
}

function normalizeSocialAccounts(input) {
  if (input === undefined || input === null) {
    return {};
  }
  if (!isPlainObject(input)) {
    throw validationError("社交账号配置格式不正确");
  }
  const normalized = {};
  for (const platform of PLATFORMS) {
    const account = input[platform];
    if (account === undefined || account === null) {
      continue;
    }
    if (!isPlainObject(account)) {
      throw validationError("社交账号配置格式不正确");
    }
    const handle = cleanOptionalString(account.handle, "社交账号", 120);
    const url = normalizeUrl(account.url, "社交账号链接", 1024);
    if (handle || url) {
      normalized[platform] = { handle, url };
    }
  }
  return normalized;
}

function normalizeSlogans(input) {
  if (input === undefined || input === null) {
    return [];
  }
  if (!Array.isArray(input)) {
    throw validationError("应援口号格式不正确");
  }
  if (input.length > 12) {
    throw validationError("应援口号最多 12 条");
  }
  return input
    .map((item) => cleanOptionalString(item, "应援口号", 80))
    .filter(Boolean);
}

function normalizeFavoriteTreat(input) {
  if (input === undefined || input === null) {
    return { id: "star", label: "星光糖" };
  }
  if (!isPlainObject(input)) {
    throw validationError("投喂物配置格式不正确");
  }
  return {
    id: cleanRequiredString(input.id, "投喂物标识", 32),
    label: cleanRequiredString(input.label, "投喂物名称", 60),
  };
}

function normalizeIdolInput(input, { now = Date.now, generateId = defaultGenerateId } = {}) {
  if (!isPlainObject(input)) {
    throw validationError("偶像配置格式不正确");
  }

  const name = cleanRequiredString(input.name, "偶像姓名", 80);
  let id = "";
  if (input.id !== undefined && input.id !== null && String(input.id).trim() !== "") {
    id = String(input.id).trim().toLowerCase();
    if (!IDOL_ID_PATTERN.test(id)) {
      throw validationError("偶像标识只能使用小写字母、数字、下划线和连字符");
    }
  } else {
    id = generateId(name);
  }

  const birthday = cleanOptionalString(input.birthday, "生日", 5);
  if (birthday && !BIRTHDAY_PATTERN.test(birthday)) {
    throw validationError("生日必须是 MM-DD 格式");
  }

  const aiPersonaIdRaw = input.aiPersonaId;
  let aiPersonaId = null;
  if (aiPersonaIdRaw !== undefined && aiPersonaIdRaw !== null && String(aiPersonaIdRaw).trim() !== "") {
    const candidate = String(aiPersonaIdRaw).trim().toLowerCase();
    if (!/^[a-z0-9_-]{1,32}$/.test(candidate)) {
      throw validationError("AI 角色标识格式不正确");
    }
    aiPersonaId = candidate;
  }

  const sortOrder = input.sortOrder === undefined
    ? 100
    : Number(input.sortOrder);
  if (!Number.isSafeInteger(sortOrder) || sortOrder < -100000 || sortOrder > 100000) {
    throw validationError("排序值必须是整数");
  }

  return {
    id,
    name,
    englishName: cleanOptionalString(input.englishName, "英文名", 120),
    stageTitle: cleanOptionalString(input.stageTitle, "应援主题", 120),
    fandomName: cleanOptionalString(input.fandomName, "粉丝名", 60),
    mascotName: cleanOptionalString(input.mascotName, "吉祥物名", 60),
    mascotAvatarUrl: normalizeUrl(input.mascotAvatarUrl, "吉祥物头像", 500, { allowLocalPath: true }),
    aiPersonaId,
    birthday,
    nextEventLabel: cleanOptionalString(input.nextEventLabel, "下次活动名称", 120),
    nextEventDate: cleanOptionalString(input.nextEventDate, "下次活动日期", 32),
    theme: normalizeTheme(input.theme),
    socialAccounts: normalizeSocialAccounts(input.socialAccounts),
    supportSlogans: normalizeSlogans(input.supportSlogans),
    favoriteTreat: normalizeFavoriteTreat(input.favoriteTreat),
    sortOrder,
    enabled: input.enabled === undefined ? true : Boolean(input.enabled),
    updatedAt: Number(now()),
  };
}

function defaultGenerateId(name) {
  const slug = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${slug || "idol"}-${suffix}`;
}

function parseJson(value, fallback) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (typeof value === "object") {
    return value;
  }
  try {
    const parsed = JSON.parse(String(value));
    return parsed === null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function mapRow(row) {
  return {
    id: String(row.id),
    name: String(row.name || ""),
    englishName: String(row.englishName || ""),
    stageTitle: String(row.stageTitle || ""),
    fandomName: String(row.fandomName || ""),
    mascotName: String(row.mascotName || ""),
    mascotAvatarUrl: String(row.mascotAvatarUrl || ""),
    aiPersonaId: row.aiPersonaId ? String(row.aiPersonaId) : null,
    birthday: String(row.birthday || ""),
    nextEventLabel: String(row.nextEventLabel || ""),
    nextEventDate: String(row.nextEventDate || ""),
    theme: parseJson(row.themeJson, {
      accentColor: "#E8C988",
      accentSoft: "#F7E9C8",
      eraId: "starlight",
      eraName: "星光双星夜场",
      badgeText: "",
    }),
    socialAccounts: parseJson(row.socialAccountsJson, {}),
    supportSlogans: parseJson(row.supportSlogansJson, []),
    favoriteTreat: parseJson(row.favoriteTreatJson, { id: "star", label: "星光糖" }),
    sortOrder: Number(row.sortOrder ?? 100),
    enabled: Number(row.enabled) !== 0 && row.enabled !== false,
    createdAt: Number(row.createdAt || 0),
    updatedAt: Number(row.updatedAt || 0),
  };
}

const SELECT_COLUMNS = `
  id,
  name,
  english_name AS englishName,
  stage_title AS stageTitle,
  fandom_name AS fandomName,
  mascot_name AS mascotName,
  mascot_avatar_url AS mascotAvatarUrl,
  ai_persona_id AS aiPersonaId,
  birthday,
  next_event_label AS nextEventLabel,
  next_event_date AS nextEventDate,
  theme_json AS themeJson,
  social_accounts_json AS socialAccountsJson,
  support_slogans_json AS supportSlogansJson,
  favorite_treat_json AS favoriteTreatJson,
  sort_order AS sortOrder,
  enabled,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

function createIdolStore({ pool, now = Date.now, generateId = defaultGenerateId } = {}) {
  if (!pool) {
    throw new Error("idol store requires a MySQL pool");
  }

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS idols (
        id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        name VARCHAR(80) NOT NULL,
        english_name VARCHAR(120) NOT NULL DEFAULT '',
        stage_title VARCHAR(120) NOT NULL DEFAULT '',
        fandom_name VARCHAR(60) NOT NULL DEFAULT '',
        mascot_name VARCHAR(60) NOT NULL DEFAULT '',
        mascot_avatar_url VARCHAR(500) NOT NULL DEFAULT '',
        ai_persona_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
        birthday CHAR(5) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
        next_event_label VARCHAR(120) NOT NULL DEFAULT '',
        next_event_date VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
        theme_json JSON NOT NULL,
        social_accounts_json JSON NOT NULL,
        support_slogans_json JSON NOT NULL,
        favorite_treat_json JSON NOT NULL,
        sort_order INT NOT NULL DEFAULT 100,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        created_at BIGINT UNSIGNED NOT NULL,
        updated_at BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY idols_enabled_sort_idx (enabled, sort_order, id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [rows] = await pool.execute("SELECT COUNT(*) AS count FROM idols");
    if (Number(rows?.[0]?.count || 0) > 0) {
      return;
    }
    const timestamp = Number(now());
    for (const seed of SEED_IDOLS) {
      await insertRow(pool, { ...seed, createdAt: timestamp, updatedAt: timestamp });
    }
  }

  async function insertRow(executor, item) {
    await executor.execute(
      `INSERT INTO idols (
        id, name, english_name, stage_title, fandom_name, mascot_name, mascot_avatar_url,
        ai_persona_id, birthday, next_event_label, next_event_date, theme_json,
        social_accounts_json, support_slogans_json, favorite_treat_json,
        sort_order, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        english_name = VALUES(english_name),
        stage_title = VALUES(stage_title),
        fandom_name = VALUES(fandom_name),
        mascot_name = VALUES(mascot_name),
        mascot_avatar_url = VALUES(mascot_avatar_url),
        ai_persona_id = VALUES(ai_persona_id),
        birthday = VALUES(birthday),
        next_event_label = VALUES(next_event_label),
        next_event_date = VALUES(next_event_date),
        theme_json = VALUES(theme_json),
        social_accounts_json = VALUES(social_accounts_json),
        support_slogans_json = VALUES(support_slogans_json),
        favorite_treat_json = VALUES(favorite_treat_json),
        sort_order = VALUES(sort_order),
        enabled = VALUES(enabled),
        updated_at = VALUES(updated_at)`,
      [
        item.id,
        item.name,
        item.englishName || "",
        item.stageTitle || "",
        item.fandomName || "",
        item.mascotName || "",
        item.mascotAvatarUrl || "",
        item.aiPersonaId || null,
        item.birthday || "",
        item.nextEventLabel || "",
        item.nextEventDate || "",
        JSON.stringify(item.theme),
        JSON.stringify(item.socialAccounts || {}),
        JSON.stringify(item.supportSlogans || []),
        JSON.stringify(item.favoriteTreat),
        Number(item.sortOrder || 100),
        item.enabled === false ? 0 : 1,
        Number(item.createdAt ?? item.updatedAt),
        Number(item.updatedAt),
      ],
    );
  }

  async function getById(id) {
    const key = String(id || "").trim().toLowerCase();
    if (!IDOL_ID_PATTERN.test(key)) {
      return null;
    }
    const [rows] = await pool.execute(
      `SELECT ${SELECT_COLUMNS} FROM idols WHERE id = ? LIMIT 1`,
      [key],
    );
    return rows?.[0] ? mapRow(rows[0]) : null;
  }

  async function list({ includeDisabled = false } = {}) {
    const [rows] = await pool.execute(
      `SELECT ${SELECT_COLUMNS}
      FROM idols
      ${includeDisabled ? "" : "WHERE enabled = 1"}
      ORDER BY sort_order ASC, id ASC`,
    );
    return (rows || []).map(mapRow);
  }

  async function countEnabled() {
    const [rows] = await pool.execute("SELECT COUNT(*) AS count FROM idols WHERE enabled = 1");
    return Number(rows?.[0]?.count || 0);
  }

  async function upsert(input) {
    const normalized = normalizeIdolInput(input, { now, generateId });
    const existing = await getById(normalized.id);

    if (existing?.enabled && normalized.enabled === false) {
      const enabledCount = await countEnabled();
      if (enabledCount <= 1) {
        throw validationError("至少需要保留一个启用的偶像");
      }
    }

    const createdAt = existing?.createdAt || normalized.updatedAt;
    await insertRow(pool, { ...normalized, createdAt });
    const saved = await getById(normalized.id);
    if (!saved) {
      throw new Error("偶像配置写入后未能读取");
    }
    return saved;
  }

  async function remove(id) {
    const key = String(id || "").trim().toLowerCase();
    if (!IDOL_ID_PATTERN.test(key)) {
      throw validationError("偶像标识无效");
    }
    const existing = await getById(key);
    if (!existing) {
      return false;
    }
    if (existing.enabled) {
      const enabledCount = await countEnabled();
      if (enabledCount <= 1) {
        throw validationError("不能删除最后一个启用的偶像");
      }
    }
    const [result] = await pool.execute("DELETE FROM idols WHERE id = ?", [key]);
    return Number(result?.affectedRows || 0) > 0;
  }

  return {
    initialize,
    getById,
    list,
    remove,
    upsert,
  };
}

module.exports = {
  SEED_IDOLS,
  createIdolStore,
  normalizeIdolInput,
};
