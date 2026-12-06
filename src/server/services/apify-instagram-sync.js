"use strict";

const DEFAULT_APIFY_API_BASE = "https://api.apify.com/v2";
const DEFAULT_APIFY_ACTOR = "apify~instagram-profile-scraper";
const DEFAULT_WAIT_FOR_FINISH_SECS = 120;
const DEFAULT_POLL_INTERVAL_MS = 3000;
const DEFAULT_TIMEOUT_MS = 180_000;
const DEFAULT_WINDOW_DAYS = 30;
const MAX_TEXT_LENGTH = 8000;
const MAX_MEDIA_ITEMS = 9;
const MAX_MEDIA_URL_LENGTH = 2048;
const MAX_URL_LENGTH = 1024;
const MAX_ALT_LENGTH = 200;
const MAX_HASHTAGS = 30;
const MAX_HASHTAG_LENGTH = 40;
const MAX_INGEST_BATCH = 50;
const IDOL_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const IG_USERNAME_PATTERN = /^[a-z0-9._]{1,64}$/;
const RESERVED_IG_PATHS = Object.freeze(new Set([
  "p",
  "reel",
  "reels",
  "stories",
  "explore",
  "accounts",
  "direct",
  "tv",
  "tags",
  "api",
  "about",
  "legal",
  "developer",
  "challenge",
  "graphql",
]));

function sanitizeText(value) {
  return String(value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
}

function safeHttpUrl(raw, maxLength = MAX_URL_LENGTH) {
  const text = sanitizeText(raw);
  if (!text || text.length > maxLength) {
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
    const normalized = url.toString();
    return normalized.length <= maxLength ? normalized : "";
  } catch {
    return "";
  }
}

function safeDimension(value) {
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 && num <= 20000 ? num : null;
}

function safeNonNegativeInt(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : null;
}

function parseTimestampMs(raw) {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? Math.trunc(raw * 1000) : Math.trunc(raw);
  }
  const text = sanitizeText(raw);
  if (!text) {
    return 0;
  }
  if (/^\d{10,13}$/.test(text)) {
    const num = Number(text);
    return text.length <= 10 ? num * 1000 : num;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * 从 Instagram 用户名（`jjlin` / `@jjlin`）或公开主页 URL 提取合法用户名。
 * 拒绝非主页路径（如 `/p/...`、`/stories/...`）和非 Instagram 域名。
 */
function extractInstagramUsername(raw) {
  const text = sanitizeText(raw);
  if (!text) {
    return "";
  }
  let candidate = text;
  if (/^https?:\/\//i.test(text) || /^(?:www\.|m\.)?instagram\.com\//i.test(text)) {
    let parsed;
    try {
      parsed = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    } catch {
      return "";
    }
    if (parsed.username || parsed.password) {
      return "";
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== "instagram.com" && host !== "www.instagram.com" && host !== "m.instagram.com") {
      return "";
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length !== 1) {
      return "";
    }
    candidate = segments[0];
  } else if (/[/?#\\\s]/.test(text)) {
    return "";
  }
  const normalized = candidate.replace(/^@+/, "").toLowerCase();
  if (
    !IG_USERNAME_PATTERN.test(normalized)
    || normalized.startsWith(".")
    || normalized.endsWith(".")
    || normalized.includes("..")
    || RESERVED_IG_PATHS.has(normalized)
  ) {
    return "";
  }
  return normalized;
}

function normalizeInstagramApifyUrl(raw) {
  const username = extractInstagramUsername(raw);
  if (!username) {
    return "";
  }
  return `https://www.instagram.com/${username}/`;
}

/**
 * 解析环境变量 APIFY_INSTAGRAM_ACCOUNTS：
 * 支持 `idolId:username` 或 `idolId:username:显示名`，多项以英文逗号分隔。
 * 示例：pangbao:jjlin:林俊杰,pangbao:jfj_productions:JFJ
 */
function parseInstagramAccounts(raw) {
  const text = String(raw || "").trim();
  if (!text) {
    return [];
  }
  const out = [];
  const seen = new Set();
  for (const part of text.split(",")) {
    const entry = part.trim();
    if (!entry) {
      continue;
    }
    const segments = entry.split(":");
    if (segments.length < 2) {
      throw new Error(`APIFY_INSTAGRAM_ACCOUNTS 项格式不正确（应为 idolId:username[:显示名]）：${entry}`);
    }
    const idolId = segments[0].trim().toLowerCase();
    const username = segments[1].trim().replace(/^@+/, "").toLowerCase();
    const displayName = sanitizeText(segments.slice(2).join(":")).slice(0, 120);
    if (!IDOL_ID_PATTERN.test(idolId)) {
      throw new Error(`APIFY_INSTAGRAM_ACCOUNTS 中的偶像标识不正确：${idolId}`);
    }
    if (!IG_USERNAME_PATTERN.test(username)) {
      throw new Error(`APIFY_INSTAGRAM_ACCOUNTS 中的 Instagram 用户名不正确：${username}`);
    }
    const dedupeKey = `${idolId}:${username}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    out.push({ idolId, username, displayName });
  }
  return out;
}

function extractHashtags(rawTags, caption) {
  const out = [];
  const seen = new Set();
  const pushTag = (raw) => {
    const tag = sanitizeText(raw).replace(/^#+/, "").slice(0, MAX_HASHTAG_LENGTH);
    if (!tag) {
      return;
    }
    const key = tag.toLowerCase();
    if (seen.has(key) || out.length >= MAX_HASHTAGS) {
      return;
    }
    seen.add(key);
    out.push(tag);
  };

  if (Array.isArray(rawTags)) {
    for (const tag of rawTags) {
      pushTag(tag);
    }
  }
  if (out.length === 0 && caption) {
    for (const match of String(caption).matchAll(/(?:^|[\s\u3000])#([^\s#]{1,40})/g)) {
      pushTag(match[1]);
    }
  }
  return out;
}

function buildMediaItem(entry) {
  if (!entry || typeof entry !== "object") {
    return null;
  }
  const typeRaw = String(entry.type || "").trim().toLowerCase();
  const videoUrl = safeHttpUrl(entry.videoUrl, MAX_MEDIA_URL_LENGTH);
  const imageUrl = safeHttpUrl(entry.displayUrl || entry.url, MAX_MEDIA_URL_LENGTH);
  const width = safeDimension(entry.dimensionsWidth ?? entry.width);
  const height = safeDimension(entry.dimensionsHeight ?? entry.height);
  const alt = sanitizeText(entry.alt).slice(0, MAX_ALT_LENGTH);

  if (videoUrl && (typeRaw === "video" || !imageUrl || Boolean(entry.videoUrl))) {
    const media = {
      type: "video",
      provider: "direct",
      url: videoUrl,
    };
    if (imageUrl) {
      media.thumbUrl = imageUrl;
    }
    if (width) media.width = width;
    if (height) media.height = height;
    if (alt) media.alt = alt;
    return media;
  }
  if (!imageUrl) {
    return null;
  }
  const media = { type: "image", url: imageUrl };
  if (width) media.width = width;
  if (height) media.height = height;
  if (alt) media.alt = alt;
  return media;
}

function extractPostMedia(post) {
  const rawList = [];
  if (Array.isArray(post?.childPosts) && post.childPosts.length > 0) {
    for (const child of post.childPosts) {
      const item = buildMediaItem(child);
      if (item) {
        rawList.push(item);
      }
    }
  } else if (
    String(post?.type || "").toLowerCase() === "sidecar"
    && Array.isArray(post?.images)
    && post.images.length > 0
  ) {
    for (const imageUrl of post.images) {
      const safe = safeHttpUrl(imageUrl, MAX_MEDIA_URL_LENGTH);
      if (safe) {
        rawList.push({ type: "image", url: safe });
      }
    }
  } else {
    const primary = buildMediaItem(post);
    if (primary) {
      rawList.push(primary);
    }
  }

  const deduped = [];
  const seen = new Set();
  for (const item of rawList) {
    if (seen.has(item.url)) {
      continue;
    }
    seen.add(item.url);
    deduped.push(item);
    if (deduped.length >= MAX_MEDIA_ITEMS) {
      break;
    }
  }
  return deduped;
}

function mapApifyProfileToPosts(profile, account, {
  now = Date.now,
  windowDays = DEFAULT_WINDOW_DAYS,
} = {}) {
  const latestPosts = Array.isArray(profile?.latestPosts) ? profile.latestPosts : [];
  const username = sanitizeText(profile?.username || account.username).replace(/^@+/, "");
  const authorHandle = username ? `@${username}` : "";
  const authorName = sanitizeText(account.displayName || profile?.fullName || username).slice(0, 120);
  const authorAvatarUrl = safeHttpUrl(
    profile?.profilePicUrlHD || profile?.profilePicUrl,
    MAX_URL_LENGTH,
  );
  const currentTime = Number(now());
  const cutoffMs = windowDays > 0 ? currentTime - windowDays * 24 * 60 * 60 * 1000 : 0;

  const items = [];
  let filteredOld = 0;
  let skippedInvalid = 0;
  const seenExternalIds = new Set();

  for (const post of latestPosts) {
    if (!post || typeof post !== "object") {
      skippedInvalid += 1;
      continue;
    }
    const externalPostId = sanitizeText(post.id || post.shortCode).slice(0, 160);
    if (!externalPostId) {
      skippedInvalid += 1;
      continue;
    }
    if (seenExternalIds.has(externalPostId)) {
      continue;
    }
    seenExternalIds.add(externalPostId);

    const publishedAt = parseTimestampMs(post.timestamp);
    if (!publishedAt) {
      skippedInvalid += 1;
      continue;
    }
    if (cutoffMs > 0 && publishedAt < cutoffMs) {
      filteredOld += 1;
      continue;
    }

    const caption = sanitizeText(post.caption);
    const altFallback = sanitizeText(post.alt);
    const textContent = (caption || altFallback || `${authorHandle || "Instagram"} 发布了新动态`)
      .slice(0, MAX_TEXT_LENGTH);

    const shortCode = sanitizeText(post.shortCode);
    const originalUrl = safeHttpUrl(
      post.url || (shortCode ? `https://www.instagram.com/p/${shortCode}/` : ""),
      MAX_URL_LENGTH,
    );

    const item = {
      idolId: account.idolId,
      platform: "instagram",
      externalPostId,
      authorHandle,
      authorName,
      authorAvatarUrl,
      textContent,
      media: extractPostMedia(post),
      hashtags: extractHashtags(post.hashtags, caption),
      originalUrl,
      locationLabel: sanitizeText(post.locationName).slice(0, 120),
      likeCount: safeNonNegativeInt(post.likesCount),
      commentCount: safeNonNegativeInt(post.commentsCount),
      // 跨偶像时间轴不继承 IG 主页置顶，避免多年前的旧置顶长期霸占站内顶部。
      isPinned: false,
      publishedAt,
    };
    items.push(item);
  }

  items.sort((a, b) => b.publishedAt - a.publishedAt);
  return {
    items,
    fetched: latestPosts.length,
    filteredOld,
    skippedInvalid,
  };
}

function resolveIngestEndpoint({ host = "127.0.0.1", port = "3000" } = {}) {
  let targetHost = String(host || "127.0.0.1").trim();
  if (!targetHost || targetHost === "0.0.0.0" || targetHost === "::" || targetHost === "[::]") {
    targetHost = "127.0.0.1";
  }
  if (targetHost.includes(":") && !targetHost.startsWith("[")) {
    targetHost = `[${targetHost}]`;
  }
  const targetPort = String(port || "3000").trim() || "3000";
  return `http://${targetHost}:${targetPort}/api/idol-feed/ingest`;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runApifyInstagramProfiles({
  token,
  usernames,
  actor = DEFAULT_APIFY_ACTOR,
  apiBase = DEFAULT_APIFY_API_BASE,
  waitForFinishSecs = DEFAULT_WAIT_FOR_FINISH_SECS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  now = Date.now,
} = {}) {
  const apiToken = String(token || "").trim();
  if (!apiToken) {
    throw new Error("APIFY_TOKEN 未配置");
  }
  const uniqueUsernames = [...new Set(
    (Array.isArray(usernames) ? usernames : [])
      .map((name) => String(name || "").trim().replace(/^@+/, "").toLowerCase())
      .filter(Boolean),
  )];
  if (uniqueUsernames.length === 0) {
    throw new Error("未提供任何 Instagram 用户名");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("当前运行环境缺少 fetch 支持");
  }

  const base = String(apiBase || DEFAULT_APIFY_API_BASE).replace(/\/+$/, "");
  const headers = {
    Authorization: `Bearer ${apiToken}`,
    "Content-Type": "application/json",
  };
  const deadline = Number(now()) + Math.max(10_000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);

  const startRes = await fetchImpl(
    `${base}/acts/${encodeURIComponent(actor)}/runs?waitForFinish=${Math.min(300, Math.max(10, Number(waitForFinishSecs) || DEFAULT_WAIT_FOR_FINISH_SECS))}`,
    {
      method: "POST",
      headers,
      // 显式关闭 includeAboutSection，避免触发额外高价计费项（about-account）。
      body: JSON.stringify({
        usernames: uniqueUsernames,
        includeAboutSection: false,
      }),
    },
  );
  if (!startRes.ok) {
    const body = await startRes.text().catch(() => "");
    throw new Error(`Apify 启动抓取失败（HTTP ${startRes.status}）：${body.slice(0, 200)}`);
  }
  const startPayload = await startRes.json();
  let run = startPayload?.data || {};
  const runId = String(run.id || "");
  if (!runId) {
    throw new Error("Apify 响应缺少运行编号");
  }

  while (run.status === "READY" || run.status === "RUNNING") {
    if (Number(now()) >= deadline) {
      throw new Error(`Apify 抓取超时（run=${runId}, status=${run.status}）`);
    }
    await sleepImpl(pollIntervalMs);
    const pollRes = await fetchImpl(`${base}/actor-runs/${encodeURIComponent(runId)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    if (!pollRes.ok) {
      const body = await pollRes.text().catch(() => "");
      throw new Error(`Apify 查询状态失败（HTTP ${pollRes.status}）：${body.slice(0, 200)}`);
    }
    const pollPayload = await pollRes.json();
    run = pollPayload?.data || run;
  }

  if (run.status !== "SUCCEEDED") {
    throw new Error(`Apify 抓取未成功（run=${runId}, status=${run.status || "UNKNOWN"}）`);
  }
  if (!run.defaultDatasetId) {
    throw new Error(`Apify 运行缺少数据集编号（run=${runId}）`);
  }

  const datasetRes = await fetchImpl(
    `${base}/datasets/${encodeURIComponent(run.defaultDatasetId)}/items?clean=true`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${apiToken}` },
    },
  );
  if (!datasetRes.ok) {
    const body = await datasetRes.text().catch(() => "");
    throw new Error(`Apify 读取结果集失败（HTTP ${datasetRes.status}）：${body.slice(0, 200)}`);
  }
  const profiles = await datasetRes.json();
  if (!Array.isArray(profiles)) {
    throw new Error("Apify 返回的结果集不是数组");
  }

  return {
    run: {
      id: runId,
      status: run.status,
      usageTotalUsd: typeof run.usageTotalUsd === "number" ? run.usageTotalUsd : null,
      chargedEventCounts: run.chargedEventCounts || null,
      defaultDatasetId: run.defaultDatasetId,
    },
    profiles,
  };
}

async function pushPostsToIngest({
  endpoint,
  ingestToken,
  items,
  fetchImpl = globalThis.fetch,
} = {}) {
  const token = String(ingestToken || "").trim();
  if (!token) {
    throw new Error("缺少动态推送密钥（IDOL_FEED_INGEST_TOKEN / PLAYER_TOKEN）");
  }
  const list = Array.isArray(items) ? items : [];
  const totals = {
    batches: 0,
    sent: list.length,
    inserted: 0,
    updated: 0,
    skipped: 0,
    duplicates: 0,
    failed: 0,
    firstError: "",
  };
  if (list.length === 0) {
    return totals;
  }

  for (let offset = 0; offset < list.length; offset += MAX_INGEST_BATCH) {
    const batch = list.slice(offset, offset + MAX_INGEST_BATCH);
    totals.batches += 1;
    // 主站 PLAYER_TOKEN 可能是中文口令，HTTP 头不允许非 Latin-1 字符；
    // 后端 /api/idol-feed/ingest 同步支持 Bearer + decodeURIComponent，统一走 Bearer 编码最稳妥。
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${encodeURIComponent(token)}`,
      },
      body: JSON.stringify({ items: batch }),
    });
    const raw = await res.text();
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`入库接口返回非 JSON（HTTP ${res.status}）：${raw.slice(0, 200)}`);
    }
    if (!res.ok || !data || data.ok !== true) {
      throw new Error(
        `入库接口返回失败（HTTP ${res.status}）：${String(data?.message || raw.slice(0, 200))}`,
      );
    }
    totals.inserted += Number(data.inserted || 0);
    totals.updated += Number(data.updated || 0);
    totals.skipped += Number(data.skipped || 0);
    totals.duplicates += Number(data.duplicates || 0);
    totals.failed += Number(data.failed || 0);
    if (!totals.firstError && data.firstError) {
      totals.firstError = String(data.firstError);
    }
  }
  return totals;
}

async function syncInstagramViaApify({
  apifyToken,
  accounts,
  ingestEndpoint,
  ingestToken,
  actor = DEFAULT_APIFY_ACTOR,
  apiBase = DEFAULT_APIFY_API_BASE,
  windowDays = DEFAULT_WINDOW_DAYS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  dryRun = false,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  now = Date.now,
} = {}) {
  const parsedAccounts = Array.isArray(accounts) ? accounts : parseInstagramAccounts(accounts);
  if (parsedAccounts.length === 0) {
    throw new Error("未配置需要同步的 Instagram 账号（APIFY_INSTAGRAM_ACCOUNTS）");
  }

  const { run, profiles } = await runApifyInstagramProfiles({
    token: apifyToken,
    usernames: parsedAccounts.map((item) => item.username),
    actor,
    apiBase,
    timeoutMs,
    pollIntervalMs,
    fetchImpl,
    sleepImpl,
    now,
  });

  const profileByUsername = new Map();
  for (const profile of profiles) {
    const key = sanitizeText(profile?.username).replace(/^@+/, "").toLowerCase();
    if (key && !profileByUsername.has(key)) {
      profileByUsername.set(key, profile);
    }
  }

  const allItems = [];
  const accountStats = [];
  const missingUsernames = [];
  const failedProfiles = [];
  for (const account of parsedAccounts) {
    const profile = profileByUsername.get(account.username);
    if (!profile) {
      missingUsernames.push(account.username);
      accountStats.push({
        idolId: account.idolId,
        username: account.username,
        status: "missing",
        fetched: 0,
        matched: 0,
        filteredOld: 0,
        skippedInvalid: 0,
      });
      continue;
    }
    if (profile.error) {
      const detail = sanitizeText(profile.errorDescription || profile.error) || "profile_error";
      failedProfiles.push({ username: account.username, error: detail });
      accountStats.push({
        idolId: account.idolId,
        username: account.username,
        status: "error",
        error: detail,
        fetched: 0,
        matched: 0,
        filteredOld: 0,
        skippedInvalid: 0,
      });
      continue;
    }
    const mapped = mapApifyProfileToPosts(profile, account, { now, windowDays });
    allItems.push(...mapped.items);
    accountStats.push({
      idolId: account.idolId,
      username: account.username,
      status: "ok",
      fetched: mapped.fetched,
      matched: mapped.items.length,
      filteredOld: mapped.filteredOld,
      skippedInvalid: mapped.skippedInvalid,
    });
  }

  if (missingUsernames.length + failedProfiles.length === parsedAccounts.length) {
    const reasons = [
      ...missingUsernames.map((name) => `${name}: missing`),
      ...failedProfiles.map((item) => `${item.username}: ${item.error}`),
    ];
    throw new Error(`Apify 未返回任何可用主页数据：${reasons.join("; ")}`);
  }

  const ingest = dryRun
    ? {
      dryRun: true,
      batches: 0,
      sent: allItems.length,
      inserted: 0,
      updated: 0,
      skipped: 0,
      duplicates: 0,
      failed: 0,
      firstError: "",
    }
    : await pushPostsToIngest({
      endpoint: ingestEndpoint,
      ingestToken,
      items: allItems,
      fetchImpl,
    });

  return {
    run,
    accounts: accountStats,
    missingUsernames,
    failedProfiles,
    ingest,
  };
}

module.exports = {
  DEFAULT_APIFY_ACTOR,
  DEFAULT_APIFY_API_BASE,
  DEFAULT_WINDOW_DAYS,
  MAX_INGEST_BATCH,
  extractHashtags,
  extractInstagramUsername,
  extractPostMedia,
  mapApifyProfileToPosts,
  normalizeInstagramApifyUrl,
  parseInstagramAccounts,
  pushPostsToIngest,
  resolveIngestEndpoint,
  runApifyInstagramProfiles,
  syncInstagramViaApify,
};
