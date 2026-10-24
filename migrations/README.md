# 数据库迁移

## 播放进度字段迁移（001）

正式迁移入口是幂等脚本，不是直接执行 `001_add_playback_progress.sql`。
以下命令会写入所配置的 MySQL 数据库，仅在备份、确认目标库及获得发布授权后执行：

```bash
node --env-file=.runtime.env scripts/migrate-playback-progress.js
```

命令中的 `--env-file` 自 Node.js 20.6.0 引入。使用 Node.js 18 时，应由部署环境注入相同变量，再执行 `node scripts/migrate-playback-progress.js`。脚本读取项目现有配置中的 `MYSQL_*` 环境变量，不要求启动 HTTP 服务。注意外部环境中的同名变量优先于 env 文件，执行前务必核对实际目标库。

### 字段与输入约定

| 字段 | MySQL 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `progress_seconds` | `DOUBLE` | 否 | `0` | 当前集播放进度（秒） |
| `duration_seconds` | `DOUBLE` | 否 | `0` | 当前集总时长（秒），`0` 表示未知 |

- API 使用 `progressSeconds` / `durationSeconds`，保留小数秒。
- 接受 `0` 至 `604800`（7 天）的有限数值或数值字符串；负值、超上限、非有限值及数组、对象、布尔值返回 `400`，且不会进入数据库写入。
- 旧客户端省略字段，或传入 `null` / 空字符串时按 `0` 处理；这是完整记录写入，不是 PATCH，省略字段也会将该次保存的对应值写为 `0`。
- 已知有效总时长时，进度不超过总时长；总时长为 `0` 时可保存有效进度。
- 历史返回行缺失进度值或含非法值时，读取结果按 `0` 兜底。物理表缺列仍须先迁移，不会通过 API 请求偷偷执行 DDL 或掩盖数据库错误。

### 迁移行为与边界

1. 脚本和服务的 `recentPlayStore.initialize()` 使用同一个 MySQL 会话级命名锁 `episode-player:recent-plays-schema`。锁内完成字段、索引元数据读取和后续 DDL；等待锁最多 5 秒，获取失败则不写入。
2. 写入前检查所有已有进度字段、软删除字段 `status` / `deleted_at`，以及同名状态索引、剧名唯一索引。发现不兼容项会一次性报告并退出，本次不会先补部分列再报错。它不是整库结构审计，不验证所有旧基础列或自定义约束。
3. 既有表只添加缺失的进度列，兼容的已有列跳过。任一进度列已添加时可重试；重复运行不会再修改已有列或数据。
4. 表不存在时，在锁内创建与 store 一致的完整 `recent_plays` 空表。既有库的脚本**不会**规范化剧名、删除重复记录、补软删除列或创建剧名唯一索引。
5. 应用完整初始化仍保留既有软删除和剧名唯一索引升级逻辑；若旧表缺少唯一索引，它会规范化剧名并按最新 `updated_at` 保留一条，物理删除同名旧记录。仅运行进度脚本不会执行该数据清理，但后续升级应用仍需单独评估并备份。
6. 不新增进度索引；当前列表按 `(status, updated_at)` 查询。早期草稿中的 `idx_recent_plays_progress` 若已存在，脚本也不会自动删除它。

命名锁只协调遵守同一锁约定、连接同一 MySQL 实例的迁移进程，不会阻止 API 正常写入或 DBA 手工 DDL。应在低流量、无并行手工结构修改的发布窗口执行；不要把它当作全局停写锁。

### 不兼容结构与部分失败

- 进度字段要求无精度限制的 `DOUBLE NOT NULL DEFAULT 0`。旧草稿的可空 `FLOAT`、`DECIMAL`、无默认值、生成列等均会被拒绝，不会静默缩窄、转换或覆盖数据。
- 发现不兼容定义时，先保留备份并核对 `NULL`、负值、超上限以及不符合预期的数据；由 DBA 制定数据修复和类型变更方案，再重试脚本。不要直接用本目录的一次性 SQL 覆盖既有字段。
- **DDL 不是可由应用事务整体回滚的迁移。** MySQL `CREATE TABLE` / `ALTER TABLE` 会隐式提交。预检可避免已知结构不兼容造成的部分修改，但执行阶段仍可能因权限、连接、磁盘、元数据锁或其他错误中断；先前成功的语句会保留。
- 失败后检查实际 schema，排除原因，再运行同一幂等脚本。不要假设失败意味着数据库未改动，也不要依赖 `ROLLBACK` 撤销已完成 DDL。
- 锁和连接在成功或失败后释放，连接池关闭。运行账户需具备目标表元数据可见性及相应 `ALTER` 权限，空库还需要 `CREATE` 权限。

## 上线顺序与只读验证

1. 核对目标 MySQL 实例/库名、备份可恢复性及账户权限，先检查 `SHOW CREATE TABLE recent_plays`（空库除外）。
2. 在新代码开始读写 `progress_seconds` / `duration_seconds` 前，经授权执行幂等脚本。旧版服务通常可以忽略新增列；新版服务初始化也会检查和补列，但不应把真实 `503 Unknown column progress_seconds` 当作已经修复的证据。
3. 迁移成功后用下列只读查询核验，再发布应用并检查带鉴权的 `GET /api/recent-plays` 不再返回 `503`。PUT→GET 验收会写入业务数据，需单独获得授权。

```sql
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'recent_plays'
  AND COLUMN_NAME IN ('progress_seconds', 'duration_seconds');

SHOW INDEX FROM recent_plays;
```

预期两个字段均为 `double`、`IS_NULLABLE = NO`、`COLUMN_DEFAULT = 0`、`EXTRA` 为空。迁移脚本报告“进度字段已就绪”只表示进度迁移通过，不保证全部基础结构、服务发布或真实 API roundtrip 已完成。

## SQL 参考与回退

`001_add_playback_progress.sql` 仅给出 MySQL 支持的一次性 `ALTER TABLE ... ADD COLUMN` 定义，前提是表已存在且两个字段均缺失。它不幂等、不获取命名锁；不要将它当成生产自动迁移入口。部分迁移必须使用脚本检查，不使用 MySQL 不支持的补列/建索引 `IF NOT EXISTS` 语法。

应用回退通常应保留新增列，让旧版忽略它们。删列会永久丢失断点进度，并使仍在运行的新版 API 报错；如必须撤销，先停用相关读写、备份数据并由 DBA 人工制定方案。本目录不提供自动破坏性回滚脚本。

## 测试范围

```bash
node --test --test-concurrency=1 test/recent-play-store.test.js test/recent-play-api.test.js
```

测试使用内存 MySQL 替身及测试专用 HTTP 处理器，覆盖结构预检、部分失败重试、旧数据兜底、秒数边界、脚本清理以及 API 写入/读取。它们不会连接真实数据库，不能替代目标 MySQL 版本的上线 schema 核验和经授权的数据验收。

## MySQL 行为依据

以下 MySQL 行为依据 Oracle/MySQL 官方手册，属于单一厂商来源，未独立验证目标生产数据库：

- [Oracle/MySQL, 8.4 手册, ALTER TABLE 语法](https://dev.mysql.com/doc/refman/8.4/en/alter-table.html)
- [Oracle/MySQL, 8.4 手册, 隐式提交语句](https://dev.mysql.com/doc/refman/8.4/en/implicit-commit.html)
- [Oracle/MySQL, 8.4 手册, GET_LOCK / RELEASE_LOCK](https://dev.mysql.com/doc/refman/8.4/en/locking-functions.html)
- [Oracle/MySQL, 8.4 手册, COLUMNS 元数据和 NULL 默认值](https://dev.mysql.com/doc/refman/8.4/en/information-schema-columns-table.html)
- [Oracle/MySQL, 8.4 手册, STATISTICS 索引元数据](https://dev.mysql.com/doc/refman/8.4/en/information-schema-statistics-table.html)

Node.js 命令选项仅依据其官方文档：

- [Node.js, CLI 文档, --env-file](https://nodejs.org/api/cli.html#--env-filefile)
