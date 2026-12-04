"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const CACHE_MAGIC = Buffer.from("ETMC");
const CACHE_VERSION = 1;
const HEADER_PREFIX_BYTES = 9; // 4B magic + 1B version + 4B uint32BE metaLen
const MAX_META_BYTES = 16 * 1024;
const TOUCH_INTERVAL_MS = 60 * 1000;
const CACHE_FILE_EXT = ".cache";
const TEMP_FILE_EXT = ".tmp";

function hashCacheKey(key) {
  return crypto.createHash("sha256").update(String(key)).digest("hex");
}

function encodeCachePayload(meta, body) {
  const metaBuffer = Buffer.from(JSON.stringify(meta), "utf8");
  const header = Buffer.allocUnsafe(HEADER_PREFIX_BYTES);
  CACHE_MAGIC.copy(header, 0);
  header.writeUInt8(CACHE_VERSION, 4);
  header.writeUInt32BE(metaBuffer.length, 5);
  return Buffer.concat([header, metaBuffer, body]);
}

function decodeCachePayload(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < HEADER_PREFIX_BYTES) {
    return null;
  }
  if (!buffer.subarray(0, 4).equals(CACHE_MAGIC)) {
    return null;
  }
  if (buffer.readUInt8(4) !== CACHE_VERSION) {
    return null;
  }
  const metaLen = buffer.readUInt32BE(5);
  if (metaLen <= 0 || metaLen > MAX_META_BYTES || HEADER_PREFIX_BYTES + metaLen > buffer.length) {
    return null;
  }
  let meta;
  try {
    meta = JSON.parse(buffer.subarray(HEADER_PREFIX_BYTES, HEADER_PREFIX_BYTES + metaLen).toString("utf8"));
  } catch {
    return null;
  }
  if (!meta || typeof meta !== "object" || typeof meta.mime !== "string" || !meta.mime) {
    return null;
  }
  const body = buffer.subarray(HEADER_PREFIX_BYTES + metaLen);
  if (Number.isSafeInteger(meta.size) && body.length !== meta.size) {
    return null;
  }
  return {
    mime: meta.mime,
    etag: typeof meta.etag === "string" ? meta.etag : "",
    storedAt: Number(meta.storedAt) || 0,
    expiresAt: Number(meta.expiresAt) || 0,
    body,
  };
}

/**
 * 有界本地磁盘 LRU 缓存：单文件原子写入（magic + meta + body），
 * 支持重启后冷恢复与按大小/TTL 自动淘汰；任意磁盘异常均静默降级，不阻断图片响应。
 */
function createMediaDiskCache({
  dir,
  maxBytes = 512 * 1024 * 1024,
  maxEntryBytes = 10 * 1024 * 1024,
  ttlMs = 7 * 24 * 60 * 60 * 1000,
  now = Date.now,
  onError = null,
} = {}) {
  const rootDir = typeof dir === "string" && dir.trim() ? path.resolve(dir.trim()) : "";
  const totalLimit = Number.isSafeInteger(maxBytes) && maxBytes >= 0 ? maxBytes : 0;
  const entryLimit = Number.isSafeInteger(maxEntryBytes) && maxEntryBytes > 0
    ? maxEntryBytes
    : 10 * 1024 * 1024;
  const entryTtlMs = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 7 * 24 * 60 * 60 * 1000;
  const enabled = Boolean(rootDir && totalLimit > 0);

  // Map 迭代顺序即 LRU 顺序（最旧在前，最新在后）。
  const index = new Map();
  let totalBytes = 0;
  let initPromise = null;
  let writeSeq = 0;
  let lastWarnAt = 0;

  function reportError(action, error) {
    if (typeof onError === "function") {
      onError(action, error);
      return;
    }
    const current = Number(now());
    if (current - lastWarnAt >= 60 * 1000) {
      lastWarnAt = current;
      console.warn(`图片磁盘缓存${action}失败（已降级忽略）：${error?.message || "unknown error"}`);
    }
  }

  function filePathForHash(hash) {
    return path.join(rootDir, `${hash}${CACHE_FILE_EXT}`);
  }

  function removeFromIndex(hash) {
    const existing = index.get(hash);
    if (!existing) {
      return;
    }
    totalBytes = Math.max(0, totalBytes - existing.fileSize);
    index.delete(hash);
  }

  async function unlinkQuietly(filePath) {
    try {
      await fsp.unlink(filePath);
    } catch (error) {
      if (error?.code !== "ENOENT") {
        reportError("清理", error);
      }
    }
  }

  async function ensureInitialized() {
    if (!enabled) {
      return false;
    }
    if (!initPromise) {
      initPromise = (async () => {
        await fsp.mkdir(rootDir, { recursive: true });
        const entries = await fsp.readdir(rootDir, { withFileTypes: true });
        const discovered = [];
        const currentTime = Number(now());
        for (const entry of entries) {
          if (!entry.isFile()) {
            continue;
          }
          const fullPath = path.join(rootDir, entry.name);
          if (entry.name.endsWith(TEMP_FILE_EXT)) {
            await unlinkQuietly(fullPath);
            continue;
          }
          if (!entry.name.endsWith(CACHE_FILE_EXT)) {
            continue;
          }
          const hash = entry.name.slice(0, -CACHE_FILE_EXT.length);
          if (!/^[a-f0-9]{64}$/.test(hash)) {
            continue;
          }
          try {
            const stat = await fsp.stat(fullPath);
            const mtimeMs = Number(stat.mtimeMs) || 0;
            if (currentTime - mtimeMs >= entryTtlMs) {
              await unlinkQuietly(fullPath);
              continue;
            }
            discovered.push({
              hash,
              fileSize: Number(stat.size) || 0,
              lastAccess: mtimeMs,
              lastTouchAt: mtimeMs,
            });
          } catch {
            // 文件在扫描期间被移除时安全跳过。
          }
        }
        // 按最近访问时间升序装入 Map，最旧的条目排在最前面优先淘汰。
        discovered.sort((a, b) => a.lastAccess - b.lastAccess);
        index.clear();
        totalBytes = 0;
        for (const item of discovered) {
          index.set(item.hash, item);
          totalBytes += item.fileSize;
        }
        await evictIfNeeded();
        return true;
      })().catch((error) => {
        initPromise = null;
        reportError("初始化", error);
        return false;
      });
    }
    return initPromise;
  }

  async function evictIfNeeded() {
    const currentTime = Number(now());
    for (const [hash, meta] of index) {
      if (meta.expiresAt && currentTime >= meta.expiresAt) {
        removeFromIndex(hash);
        await unlinkQuietly(filePathForHash(hash));
      }
    }
    while (totalBytes > totalLimit && index.size > 0) {
      const oldestHash = index.keys().next().value;
      if (!oldestHash) {
        break;
      }
      removeFromIndex(oldestHash);
      await unlinkQuietly(filePathForHash(oldestHash));
    }
  }

  async function get(key) {
    if (!enabled) {
      return null;
    }
    const ready = await ensureInitialized();
    if (!ready) {
      return null;
    }
    const hash = hashCacheKey(key);
    const indexed = index.get(hash);
    if (!indexed) {
      return null;
    }
    const currentTime = Number(now());
    const filePath = filePathForHash(hash);
    if (indexed.expiresAt && currentTime >= indexed.expiresAt) {
      removeFromIndex(hash);
      await unlinkQuietly(filePath);
      return null;
    }
    let raw;
    try {
      raw = await fsp.readFile(filePath);
    } catch (error) {
      removeFromIndex(hash);
      if (error?.code !== "ENOENT") {
        reportError("读取", error);
      }
      return null;
    }
    const decoded = decodeCachePayload(raw);
    if (!decoded || (decoded.expiresAt > 0 && currentTime >= decoded.expiresAt)) {
      removeFromIndex(hash);
      await unlinkQuietly(filePath);
      return null;
    }

    // 命中后刷新 LRU 顺序，并节流更新文件 mtime 供下次进程重启后继承热点顺序。
    const nextMeta = {
      hash,
      fileSize: raw.length,
      lastAccess: currentTime,
      lastTouchAt: indexed.lastTouchAt,
      expiresAt: decoded.expiresAt,
    };
    totalBytes = Math.max(0, totalBytes - indexed.fileSize) + raw.length;
    index.delete(hash);
    index.set(hash, nextMeta);

    if (currentTime - nextMeta.lastTouchAt >= TOUCH_INTERVAL_MS) {
      nextMeta.lastTouchAt = currentTime;
      const touchTime = new Date(currentTime);
      fsp.utimes(filePath, touchTime, touchTime).catch(() => {});
    }

    return {
      mime: decoded.mime,
      etag: decoded.etag,
      body: decoded.body,
    };
  }

  async function set(key, { mime, body, etag = "" } = {}) {
    if (!enabled || !mime || !Buffer.isBuffer(body) || body.length === 0) {
      return false;
    }
    if (body.length > entryLimit || body.length > totalLimit) {
      return false;
    }
    const ready = await ensureInitialized();
    if (!ready) {
      return false;
    }
    const currentTime = Number(now());
    const expiresAt = currentTime + entryTtlMs;
    const payload = encodeCachePayload(
      {
        mime,
        etag: String(etag || ""),
        storedAt: currentTime,
        expiresAt,
        size: body.length,
      },
      body,
    );
    if (payload.length > totalLimit) {
      return false;
    }

    const hash = hashCacheKey(key);
    const finalPath = filePathForHash(hash);
    const tempPath = path.join(rootDir, `${hash}.${process.pid}.${++writeSeq}${TEMP_FILE_EXT}`);
    try {
      await fsp.writeFile(tempPath, payload);
      await fsp.rename(tempPath, finalPath);
    } catch (error) {
      await unlinkQuietly(tempPath);
      reportError("写入", error);
      return false;
    }

    removeFromIndex(hash);
    index.set(hash, {
      hash,
      fileSize: payload.length,
      lastAccess: currentTime,
      lastTouchAt: currentTime,
      expiresAt,
    });
    totalBytes += payload.length;
    await evictIfNeeded();
    return true;
  }

  function stats() {
    return {
      enabled,
      dir: rootDir,
      entries: index.size,
      totalBytes,
      exists: enabled ? fs.existsSync(rootDir) : false,
    };
  }

  return {
    enabled,
    get,
    set,
    stats,
  };
}

module.exports = {
  createMediaDiskCache,
  decodeCachePayload,
  encodeCachePayload,
  hashCacheKey,
};
