-- 001：播放进度字段定义参考。生产迁移应使用幂等脚本：
-- node --env-file=.runtime.env scripts/migrate-playback-progress.js
-- 脚本会预检结构并与服务初始化共用 episode-player:recent-plays-schema 命名锁。
--
-- 下方仅为一次性 SQL：要求 recent_plays 已存在，且两个进度字段均不存在。
-- 此文件不具备幂等性，也不获取应用迁移锁；不要自动部署或与应用迁移并发执行。
-- 部分补列、已有不兼容字段或索引时应使用脚本检查，再由 DBA 处理。
-- MySQL DDL 会隐式提交；不能用事务回滚撤销已完成的结构变更。

ALTER TABLE recent_plays
  ADD COLUMN progress_seconds DOUBLE NOT NULL DEFAULT 0,
  ADD COLUMN duration_seconds DOUBLE NOT NULL DEFAULT 0;

-- 最近播放使用 (status, updated_at) 查询，不新增无查询用途的进度索引。
