"use strict";

const fs = require("node:fs");
const readline = require("node:readline");
const { normalizeAccessLogEntry } = require("./access-log-store");

const BACKFILL_LOCK_NAME = "episode-player:access-log-backfill";
const DEFAULT_BATCH_SIZE = 250;
const DATABASE_TIMESTAMP_BATCH_SIZE = 500;
const MAX_DATABASE_ROWS = 500000;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_FILE_ENTRIES = 250000;

function canonicalizeJson(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }

  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => {
        result[key] = canonicalizeJson(value[key]);
        return result;
      }, {});
  }

  return value;
}

function parseParams(value) {
  if (Buffer.isBuffer(value)) {
    return JSON.parse(value.toString("utf8"));
  }

  if (typeof value === "string") {
    return JSON.parse(value);
  }

  return value ?? {};
}

function createAccessLogSignature(entry) {
  return JSON.stringify([
    entry.occurredAt,
    entry.ip,
    entry.method,
    entry.path,
    canonicalizeJson(parseParams(entry.params)),
    entry.statusCode,
    entry.durationMs,
    entry.closedEarly ? 1 : 0,
  ]);
}

function normalizeDatabaseRow(row) {
  return normalizeAccessLogEntry({
    time: new Date(Number(row.occurred_at)).toISOString(),
    ip: row.ip,
    method: row.method,
    path: row.path,
    params: parseParams(row.params),
    statusCode: row.status_code,
    durationMs: row.duration_ms,
    closedEarly: Boolean(row.closed_early),
  });
}

async function readAccessLogFile(filePath, {
  maxBytes = MAX_FILE_BYTES,
  maxEntries = MAX_FILE_ENTRIES,
} = {}) {
  const fileStat = await fs.promises.stat(filePath);
  if (fileStat.size > maxBytes) {
    throw new Error(`访问日志文件超过 ${maxBytes} 字节，请拆分后分批回填`);
  }

  const entries = [];
  let totalLines = 0;
  let blankLines = 0;
  const input = fs.createReadStream(filePath, { encoding: "utf8" });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });

  try {
    for await (const line of lines) {
      totalLines += 1;
      if (!line.trim()) {
        blankLines += 1;
        continue;
      }

      try {
        if (entries.length >= maxEntries) {
          throw new Error(`有效日志超过 ${maxEntries} 条，请拆分后分批回填`);
        }
        entries.push(normalizeAccessLogEntry(JSON.parse(line)));
      } catch (error) {
        throw new Error(`访问日志第 ${totalLines} 行无效：${error.message}`);
      }
    }
  } finally {
    lines.close();
    input.destroy();
  }

  return { blankLines, entries, totalLines };
}

function countEntries(entries) {
  const groups = new Map();

  for (const entry of entries) {
    const signature = createAccessLogSignature(entry);
    const group = groups.get(signature);
    if (group) {
      group.count += 1;
    } else {
      groups.set(signature, { count: 1, entry });
    }
  }

  return groups;
}

function createBackfillPlan(fileEntries, databaseRows) {
  const fileGroups = countEntries(fileEntries);
  const databaseGroups = countEntries(databaseRows.map(normalizeDatabaseRow));
  const pendingEntries = [];
  let alreadyPresent = 0;

  // 用出现次数而不是简单集合去重，避免吞掉同一毫秒内完全相同的真实请求。
  for (const [signature, fileGroup] of fileGroups) {
    const databaseCount = databaseGroups.get(signature)?.count || 0;
    const matchedCount = Math.min(fileGroup.count, databaseCount);
    alreadyPresent += matchedCount;

    for (let index = matchedCount; index < fileGroup.count; index += 1) {
      pendingEntries.push(fileGroup.entry);
    }
  }

  return {
    alreadyPresent,
    databaseRowsExamined: databaseRows.length,
    duplicateFileRows: fileEntries.length - fileGroups.size,
    fileEntries: fileEntries.length,
    pendingEntries,
    uniqueFileEntries: fileGroups.size,
    wouldInsert: pendingEntries.length,
  };
}

async function fetchDatabaseRows(connection, entries) {
  if (entries.length === 0) {
    return [];
  }

  const occurredAtValues = [...new Set(entries.map((entry) => entry.occurredAt))];
  const rows = [];

  // 只查询文件中实际出现的时间点，避免跨很长时间范围扫描无关日志。
  for (let offset = 0; offset < occurredAtValues.length; offset += DATABASE_TIMESTAMP_BATCH_SIZE) {
    const batch = occurredAtValues.slice(offset, offset + DATABASE_TIMESTAMP_BATCH_SIZE);
    const placeholders = batch.map(() => "?").join(", ");
    const [batchRows] = await connection.execute(
      `SELECT occurred_at, ip, method, path, params,
        status_code, duration_ms, closed_early
      FROM access_logs
      WHERE occurred_at IN (${placeholders})`,
      batch,
    );
    rows.push(...batchRows);
    if (rows.length > MAX_DATABASE_ROWS) {
      throw new Error(`数据库候选日志超过 ${MAX_DATABASE_ROWS} 条，请拆分日志文件后重试`);
    }
  }

  return rows;
}

async function insertEntries(connection, entries, batchSize) {
  for (let offset = 0; offset < entries.length; offset += batchSize) {
    const batch = entries.slice(offset, offset + batchSize);
    const placeholders = batch.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
    const params = batch.flatMap((entry) => [
      entry.occurredAt,
      entry.ip,
      entry.method,
      entry.path,
      entry.params,
      entry.statusCode,
      entry.durationMs,
      entry.closedEarly,
    ]);

    await connection.execute(
      `INSERT INTO access_logs (
        occurred_at, ip, method, path, params,
        status_code, duration_ms, closed_early
      ) VALUES ${placeholders}`,
      params,
    );
  }
}

async function backfillAccessLogs({
  apply = false,
  batchSize = DEFAULT_BATCH_SIZE,
  filePath,
  pool,
}) {
  if (!pool || typeof pool.getConnection !== "function") {
    throw new Error("访问日志回填需要 MySQL 连接池");
  }
  if (!filePath) {
    throw new Error("访问日志文件路径不能为空");
  }
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
    throw new Error("访问日志回填批次必须是 1 到 1000 的整数");
  }

  const fileResult = await readAccessLogFile(filePath);
  const connection = await pool.getConnection();
  let lockAcquired = false;
  let transactionStarted = false;

  try {
    if (apply) {
      const [lockRows] = await connection.execute("SELECT GET_LOCK(?, 10) AS acquired", [
        BACKFILL_LOCK_NAME,
      ]);
      lockAcquired = Number(lockRows?.[0]?.acquired) === 1;
      if (!lockAcquired) {
        throw new Error("访问日志回填任务正在运行，请稍后重试");
      }

      await connection.beginTransaction();
      transactionStarted = true;
    }

    const databaseRows = await fetchDatabaseRows(connection, fileResult.entries);
    const plan = createBackfillPlan(fileResult.entries, databaseRows);

    if (apply && plan.pendingEntries.length > 0) {
      await insertEntries(connection, plan.pendingEntries, batchSize);
    }

    if (apply) {
      await connection.commit();
      transactionStarted = false;
    }

    return {
      alreadyPresent: plan.alreadyPresent,
      applied: apply,
      blankLines: fileResult.blankLines,
      databaseRowsExamined: plan.databaseRowsExamined,
      duplicateFileRows: plan.duplicateFileRows,
      fileEntries: plan.fileEntries,
      inserted: apply ? plan.wouldInsert : 0,
      totalLines: fileResult.totalLines,
      uniqueFileEntries: plan.uniqueFileEntries,
      wouldInsert: plan.wouldInsert,
    };
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error(`访问日志回填事务回滚失败：${rollbackError.message}`);
      }
    }
    throw error;
  } finally {
    if (lockAcquired) {
      try {
        await connection.execute("SELECT RELEASE_LOCK(?) AS released", [BACKFILL_LOCK_NAME]);
      } catch {
        // 连接断开时 MySQL 会自动释放命名锁。
      }
    }
    connection.release();
  }
}

module.exports = {
  BACKFILL_LOCK_NAME,
  MAX_FILE_BYTES,
  MAX_FILE_ENTRIES,
  backfillAccessLogs,
  canonicalizeJson,
  createAccessLogSignature,
  createBackfillPlan,
  normalizeDatabaseRow,
  readAccessLogFile,
};
