# Starlight Sanctuary v3 · 前端全量重写与多偶像动态流方案索引

本目录包含面向**执行开发 Agent** 与**架构审计 Agent** 的完整设计、接口契约、分阶段开发路线图与验收审计清单。

## 文档阅读顺序

1. **[00-OVERVIEW-AND-ARCHITECTURE.md](./00-OVERVIEW-AND-ARCHITECTURE.md)** — 产品定位、四大参考站基因提炼、技术栈、目标目录树与 8 条工程红线
2. **[01-DESIGN-SYSTEM-AND-MOTION.md](./01-DESIGN-SYSTEM-AND-MOTION.md)** — 暗夜丝绒星光主视觉、4 套 Era 时代主题 Token、离线友好字体栈、零 Emoji 图标规范与动效编排
3. **[02-MOBILE-IA-PAGES-AND-PLAYER.md](./02-MOBILE-IA-PAGES-AND-PLAYER.md)** — 移动端 4 Tab 导航与页面线框、丝绒入场页、自研无 Vidstack 播放引擎（含 Safari MMS Seek 恢复）、陪看席、片单与 AI 聊天升级
4. **[03-FAN-CONCERT-CAMPAIGN-AND-ENTERTAINMENT.md](./03-FAN-CONCERT-CAMPAIGN-AND-ENTERTAINMENT.md)** — 超话演唱会企划馆：倒计时、虚拟荧光棒与横屏 LED 灯牌、3D 烫金定制电子票、星光弹幕墙、每日签、盲盒抽卡、双宝投喂、歌词接龙与 12 枚 Vault 星章
5. **[04-MULTI-IDOL-SOCIAL-FEED-SPEC.md](./04-MULTI-IDOL-SOCIAL-FEED-SPEC.md)** — 可配置多偶像架构（默认汪苏泷 + 林俊杰）与 Ins / X / 微博动态流 MySQL DDL、REST API、Webhook/RSS 接入与国内无裂图降级方案
6. **[05-IMPLEMENTATION-ROADMAP-AND-AUDIT-CHECKLIST.md](./05-IMPLEMENTATION-ROADMAP-AND-AUDIT-CHECKLIST.md)** — M0–M6 分阶段开发任务书与 P0/P1 审计验收矩阵
7. **[06-AUDIT-REPORT-ROUND1.md](./06-AUDIT-REPORT-ROUND1.md)** — Round 1 审计验收报告（2 P0 / 9 P1 / 3 P2）
8. **[07-AUDIT-REPORT-ROUND2.md](./07-AUDIT-REPORT-ROUND2.md)** — Round 2 复验报告与功能放行结论
9. **[08-V3.5-TRENDY-CUTE-REDESIGN-SPEC.md](./08-V3.5-TRENDY-CUTE-REDESIGN-SPEC.md)** — **最新 · V3.5 视觉与布局重塑方案**（年轻潮流 × 软萌潮玩：去宋体/去雕花、4 套全覆盖多巴胺/糖果/Y2K/粉电 Era、全幅破框贴纸海报 + Bento 潮玩磁贴流 + 悬浮软糖 Dock）

---

## 给执行 Agent 的快捷交接指令（可直接复制发给执行 Agent）

```text
请先按顺序完整阅读 docs/frontend-rewrite/ 目录下的 00 至 05 共六篇设计开发方案文档，严格按 05 文档中的 Milestone M0 → M6 顺序逐步实现。

执行约束：
1. 严格遵循 00 篇的 8 条工程红线（零 @legacy 引用、零 Emoji 结构图标、零 innerHTML、hls.js 与 ticketPoster 严格懒加载拆包、同步更新 README.md API 概览表确保 test/docs-consistency.test.js 通过）。
2. 移动端（375×812 / 430×932）为首要打磨对象，严格遵守 01 篇的 4 套 Era Token 对比度、safe-area-inset 与 ≥44×44px 触控热区。
3. 每完成一个 Milestone，运行对应门禁自检并汇报变更文件、测试结果与包体数据；全部完成后输出一份对照 05 篇验收矩阵（A1–E6）的自查报告，交回架构师进行审计验收。
```
