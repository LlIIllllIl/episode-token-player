"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { convertLegacyVodDetailUrl } = require("../utils/detail-url");

const LOCK_NAME = "episode-player:detail-url-migration";
const TABLES = Object.freeze(["recent_plays", "watchlist_items"]);

function hashDetailUrl(detailUrl) {
  return crypto.createHash("sha256").update(detailUrl).digest("hex");
}

function planTableMigration(rows, searchOrigin) {
  const existingIds = new Set(rows.map((row) => String(row.id)));
  return rows.flatMap((row) => {
    const detailUrl = convertLegacyVodDetailUrl(row.detail_url, searchOrigin);
    if (!detailUrl) {
      return [];
    }

    const nextId = hashDetailUrl(detailUrl);
    return [{
      currentId: String(row.id),
      currentDetailUrl: String(row.detail_url),
      detailUrl,
      nextId,
      conflict: nextId !== String(row.id) && existingIds.has(nextId),
      snapshot: row,
    }];
  });
}

async function writeMigrationBackup(backupFile, searchOrigin, plans) {
  if (!path.isAbsolute(backupFile)) {
    throw new Error("迁移备份文件必须使用绝对路径");
  }

  const snapshot = {
    createdAt: new Date().toISOString(),
    searchOrigin: new URL(searchOrigin).origin,
    tables: Object.fromEntries(TABLES.map((table) => [
      table,
      plans[table].map((item) => item.snapshot),
    ])),
  };
  await fs.writeFile(backupFile, `${JSON.stringify(snapshot, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

async function migrateLegacyVodDetailUrls({
  pool,
  searchOrigin,
  apply = false,
  backupFile = "",
  writeBackup = writeMigrationBackup,
}) {
  if (!pool) {
    throw new Error("详情地址迁移需要 MySQL 连接池");
  }
  if (apply && !backupFile) {
    throw new Error("正式迁移必须提供独立备份文件");
  }

  const connection = await pool.getConnection();
  let acquired = false;
  let transactionStarted = false;

  try {
    const [lockRows] = await connection.execute("SELECT GET_LOCK(?, 10) AS acquired", [LOCK_NAME]);
    acquired = Number(lockRows?.[0]?.acquired) === 1;
    if (!acquired) {
      throw new Error("详情地址迁移锁获取失败，请稍后重试");
    }

    if (apply) {
      await connection.beginTransaction();
      transactionStarted = true;
    }

    const plans = {};
    for (const table of TABLES) {
      const [rows] = await connection.query(
        `SELECT * FROM ${table}${apply ? " FOR UPDATE" : ""}`,
      );
      const tablePlan = planTableMigration(rows, searchOrigin);
      plans[table] = table === "recent_plays"
        ? tablePlan.filter((item) => String(item.snapshot.status) === "active")
        : tablePlan;
    }

    const conflicts = TABLES.reduce(
      (count, table) => count + plans[table].filter((item) => item.conflict).length,
      0,
    );
    if (conflicts > 0) {
      throw new Error(`发现 ${conflicts} 条相对地址主键冲突，已取消迁移`);
    }

    if (apply) {
      await writeBackup(backupFile, searchOrigin, plans);
      for (const table of TABLES) {
        for (const item of plans[table]) {
          const [result] = await connection.execute(
            `UPDATE ${table} SET id = ?, detail_url = ? WHERE id = ? AND detail_url = ?`,
            [item.nextId, item.detailUrl, item.currentId, item.currentDetailUrl],
          );
          if (Number(result.affectedRows) !== 1) {
            throw new Error(`${table} 的详情地址迁移行数不符合预期`);
          }
        }
      }
      await connection.commit();
      transactionStarted = false;
    }

    return {
      applied: apply,
      backupFile: apply ? backupFile : "",
      conflicts,
      recentPlays: plans.recent_plays.length,
      watchlistItems: plans.watchlist_items.length,
    };
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error(`详情地址迁移回滚失败：${rollbackError.message}`);
      }
    }
    throw error;
  } finally {
    if (acquired) {
      try {
        await connection.execute("SELECT RELEASE_LOCK(?) AS released", [LOCK_NAME]);
      } catch {
        // 连接中断时 MySQL 会自动释放命名锁。
      }
    }
    connection.release();
  }
}

module.exports = {
  hashDetailUrl,
  migrateLegacyVodDetailUrls,
  planTableMigration,
};
