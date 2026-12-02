# 01 · 星光视觉系统、多 Era 主题与动效规范

> 本篇为全站视觉唯一真相源（Visual Single Source of Truth）。所有组件严禁硬编码散落色值、阴影或字体，必须严格消费本规范定义的 CSS Custom Properties。

---

## 1. 视觉设计命题（Aesthetic Thesis）

**主题定义**：**「Velvet Starlight Gala × Editorial Concert Magazine（暗夜丝绒星光盛典 × 高定巡演概念画报）」**

### 设计克制与反模板自检
- **拒绝廉价赛博霓虹**：不使用纯黑 `#000000` 配高饱和荧光绿/荧光品红大光斑；改用**深黑紫丝绒基底**（`#0B0812`）、**玫瑰丝绒粉**（`#F05A97`）、**星海紫藤**（`#A682F5`）与**香槟金细线**（`#E8C988`），让画面像顶级颁奖礼现场与黑胶专辑内页。
- **把高调留给“签名元素”**：全站卡片主体保持冷静克制的半透明丝绒质感与清晰排版，将华丽的聚光灯、金属箔流光与 3D 倾角反光集中投入在 **Hero 舞台幕、Era 唱片切换器、3D 烫金电子票、荧光棒灯海** 四个签名体验点。
- **日间主题不是反色**：`editorial`（高定画报日间 Era）独立调校暖象牙美术纸底色与炭梅紫油墨字色，呈现李敏镐概念站 / Taylor Swift 专辑杂志质感，所有文字对比度独立验证 ≥ 4.5:1。

---

## 2. 四套 Era 时代主题 Token 体系

通过 `<html data-era="starlight | romanova | sanctuary | editorial">` 控制全局主题，并同步更新 `<meta name="theme-color">` 以融合手机系统状态栏。

### 2.1 Era 1：`starlight`（默认主视觉 · 星光双星夜场）
*灵感：天猫星光大赏舞台 + 粉紫双海碰撞*

| Token | 值 | 语义用途 | 对比度基准 |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#0B0812` | 页面最底层深黑紫丝绒底色 | — |
| `--bg-surface-1` | `#140F20` | 一级卡片 / 列表容器底色 | — |
| `--bg-surface-2` | `#1E1730` | 悬浮态 / 嵌套面板 / 输入框底色 | — |
| `--bg-glass` | `rgba(20, 15, 32, 0.78)` | 顶栏 / 底部 Tab Bar / 浮层毛玻璃（配 `blur(18px)`） | — |
| `--bg-scrim` | `rgba(6, 4, 12, 0.68)` | 模态弹窗与抽屉遮罩 | — |
| `--ink-primary` | `#F7F1F8` | 主标题与正文文字 | vs `#140F20` ≈ **15.8:1** (AAA) |
| `--ink-secondary` | `#C7B8D4` | 副标题、时间戳、辅助文案 | vs `#140F20` ≈ **9.4:1** (AAA) |
| `--ink-muted` | `#8F7FA3` | 占位符、弱化元信息 | vs `#140F20` ≈ **4.8:1** (AA) |
| `--ink-on-accent` | `#120B18` | 香槟金/亮粉金实心按钮上的深墨字色 | vs `#E8C988` ≈ **11.9:1** (AAA) |
| `--accent-primary` | `#F05A97` | 主应援色（十万伏特玫瑰粉） | — |
| `--accent-secondary` | `#A682F5` | 副应援色（圣所星海紫） | — |
| `--accent-foil` | `#E8C988` | 颁奖礼香槟金属箔强调色 | vs `#140F20` ≈ **11.2:1** (AAA) |
| `--accent-leaf` | `#5AC48A` | 素龙嫩叶语义色 | — |
| `--border-hairline` | `rgba(232, 201, 136, 0.16)` | 卡片默认香槟金微距细框线 | — |
| `--border-strong` | `rgba(232, 201, 136, 0.38)` | 聚焦/激活/重点画框线 | — |
| `--spotlight-left` | `rgba(240, 90, 151, 0.24)` | 左侧舞台聚光灯束（素龙粉） | — |
| `--spotlight-right` | `rgba(166, 130, 245, 0.24)` | 右侧舞台聚光灯束（胖宝紫） | — |
| `--status-ok` | `#6EE7B7` | 成功态语义色 | — |
| `--status-warn` | `#FCD34D` | 警告/提示态语义色 | — |
| `--status-danger` | `#FB7185` | 危险/错误/删除语义色 | — |
| `meta[theme-color]` | `#0B0812` | iOS/Android 顶部状态栏融合色 | — |

### 2.2 Era 2：`romanova`（汪苏泷 · 罗曼城十万伏特）
*灵感：十万伏特粉金电光 + 罗曼城暗夜浪漫*

| Token | 值 | 说明 |
| :--- | :--- | :--- |
| `--bg-canvas` | `#130811` | 暗夜玫瑰丝绒底 |
| `--bg-surface-1` | `#1E0E1B` | 一级粉黑天鹅绒卡片 |
| `--bg-surface-2` | `#2B1627` | 二级互动层 |
| `--bg-glass` | `rgba(30, 14, 27, 0.80)` | 毛玻璃导航 |
| `--ink-primary` | `#FFF3F8` | 暖粉白正文（对比度 > 15:1） |
| `--ink-secondary` | `#DBB5C8` | 玫瑰灰粉辅助字 |
| `--ink-muted` | `#A47B91` | 弱化说明字（对比度 ≥ 4.6:1） |
| `--accent-primary` | `#FF5C9E` | 十万伏特粉 |
| `--accent-secondary` | `#F5C77E` | 罗曼城舞台金 |
| `--accent-foil` | `#FAD79B` | 暖金箔 |
| `--spotlight-left` | `rgba(255, 92, 158, 0.30)` | 左侧高能粉光 |
| `--spotlight-right` | `rgba(245, 199, 126, 0.20)` | 右侧暖金光 |
| `meta[theme-color]` | `#130811` | 状态栏融合色 |

### 2.3 Era 3：`sanctuary`（林俊杰 · 圣所星海 JJ20）
*灵感：圣所蓝紫星海 + 黎明极光与金箔*

| Token | 值 | 说明 |
| :--- | :--- | :--- |
| `--bg-canvas` | `#070A16` | 深邃宇宙星海夜蓝紫 |
| `--bg-surface-1` | `#10152B` | 圣所夜幕卡片 |
| `--bg-surface-2` | `#192040` | 二级互动层 |
| `--bg-glass` | `rgba(16, 21, 43, 0.80)` | 毛玻璃导航 |
| `--ink-primary` | `#F1F3FF` | 星光冷白正文（对比度 > 15:1） |
| `--ink-secondary` | `#B8C1E3` | 银紫辅助字 |
| `--ink-muted` | `#808CB8` | 弱化说明字（对比度 ≥ 4.7:1） |
| `--accent-primary` | `#A78BFA` | 圣所星海紫 |
| `--accent-secondary` | `#7DD3FC` | 黎明微光冰蓝 |
| `--accent-foil` | `#E6CA8C` | 星辰香槟金 |
| `--spotlight-left` | `rgba(167, 139, 250, 0.28)` | 左侧紫光 |
| `--spotlight-right` | `rgba(125, 211, 252, 0.18)` | 右侧黎明光 |
| `meta[theme-color]` | `#070A16` | 状态栏融合色 |

### 2.4 Era 4：`editorial`（高定画报 · 概念日间）
*灵感：Taylor Swift 专辑画报 & 李敏镐概念官网*

| Token | 值 | 说明 |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F6F2EC` | 暖象牙艺术纸基底 |
| `--bg-surface-1` | `#FFFDF9` | 高定画报卡片白 |
| `--bg-surface-2` | `#EFE9E0` | 柔和纸感浅灰褐互动层 |
| `--bg-glass` | `rgba(255, 253, 249, 0.86)` | 亮态毛玻璃导航 |
| `--bg-scrim` | `rgba(22, 16, 28, 0.52)` | 模态遮罩 |
| `--ink-primary` | `#1B1422` | 深梅炭墨主字（vs `#FFFDF9` ≈ **17.6:1**） |
| `--ink-secondary` | `#53465E` | 杂志灰紫副字（vs `#FFFDF9` ≈ **8.4:1**） |
| `--ink-muted` | `#766982` | 注释字（vs `#FFFDF9` ≈ **5.1:1** AA） |
| `--ink-on-accent` | `#FFFDF9` | 深玫瑰/深紫主按钮白字 |
| `--accent-primary` | `#C82E6F` | 深玫瑰印泥粉（日间高对比 ≥ 5.2:1） |
| `--accent-secondary` | `#6D44B8` | 高定鸢尾紫（日间高对比 ≥ 6.5:1） |
| `--accent-foil` | `#9A7434` | 哑光烫古金（日间可读 ≥ 4.5:1） |
| `--border-hairline` | `rgba(27, 20, 34, 0.12)` | 杂志级精装细线 |
| `--border-strong` | `rgba(27, 20, 34, 0.28)` | 聚焦边框 |
| `--spotlight-left` | `rgba(200, 46, 111, 0.08)` | 极轻柔粉纸晕 |
| `--spotlight-right` | `rgba(109, 68, 184, 0.08)` | 极轻柔紫纸晕 |
| `meta[theme-color]` | `#F6F2EC` | 状态栏融合色 |

---

## 3. 字体排版系统（国内移动端网络友好）

> **重要工程考量**：中国大陆移动网络访问 Google Fonts 可能超时或阻塞，因此字体必须满足：
> 1. 异步加载 + `font-display: swap`，**绝不阻塞首屏渲染**；
> 2. 中文高定衬线体优先利用系统自带的高品质衬线体（iOS `Songti SC` / `STSong`，Android/Harmony `Noto Serif CJK SC`），英文字体在无法连接外部 CDN 时优雅降级至 `Didot` / `Georgia` / `Bodoni 72`，依然保持顶级杂志感！

### 字体栈 Token
```css
:root {
  /* 展示与大标题：高对比杂志衬线（Taylor Swift / 李敏镐官网核心气质） */
  --font-display: "Cormorant Garamond", "Didot", "Bodoni 72", "Songti SC", "Noto Serif SC", Georgia, serif;

  /* 界面正文与操作：清晰现代人文无衬线 */
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", sans-serif;

  /* 票号、倒计时、视频时间码：等宽对齐数字（防跳动） */
  --font-mono: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
```

### 移动端字阶与行高表

| 角色 Token | 字号 / 行高 | 字重 / 字距 | 适用场景 |
| :--- | :--- | :--- | :--- |
| `--type-hero` | `clamp(28px, 8vw, 36px) / 1.12` | `600` / `0.04em` | 登录页主标、星光大厅主标（Display Serif） |
| `--type-title-lg` | `22px / 1.25` | `600` / `0.02em` | 页面主标题、剧名、演唱会企划标题 |
| `--type-title-md` | `17px / 1.35` | `600` / `0.01em` | 卡片标题、BottomSheet 标题、区块主标 |
| `--type-body` | `15px / 1.6` | `400` / `0` | 动态正文、聊天内容、剧情简介 |
| `--type-input` | **`16px / 1.4`** | `400` / `0` | **所有 `<input>` / `<textarea>`（强制 ≥16px 杜绝 iOS 聚焦放大）** |
| `--type-label` | `13px / 1.3` | `500` / `0.02em` | 按钮文字、Tab 标签、筛选胶囊 |
| `--type-eyebrow` | `11px / 1.2` | `600` / `0.18em` (uppercase) | 英文眉标（`STARLIGHT GALA`、`ROMANOVA × SANCTUARY`） |
| `--type-caption` | `12px / 1.4` | `400` / `0.01em` | 发布时间、集数辅助信息、免责声明（正文不低于 12px） |
| `--type-numeric` | `font-variant-numeric: tabular-nums` | `--font-mono` | 倒计时、视频进度、票根编号 `NO.0917-0327-XXX` |

---

## 4. 空间、圆角、材质与 Z-Index 层级

### 4.1 8px 节奏间距与安全区
```css
:root {
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;     /* 移动端标准左右安全边距 */
  --space-5: 20px;
  --space-6: 24px;     /* 区块间距 */
  --space-8: 32px;

  --radius-xs: 8px;    /* 小标签、集数格 */
  --radius-sm: 12px;   /* 输入框、次级按钮 */
  --radius-md: 16px;   /* 常规内容卡片 */
  --radius-lg: 22px;   /* Hero 舞台卡、BottomSheet 顶角、票根 */
  --radius-pill: 9999px;

  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --topbar-height: 56px;
  --tabbar-height: 64px;
  --mobile-max-width: 460px;
}
```

### 4.2 标志性表面材质（Surfaces）
1. **舞台双束聚光灯 (`stage-backdrop`)**：固定在底层，两条极低透明度径向渐变光锥（左 `--spotlight-left`，右 `--spotlight-right`）加极细 3% 噪点纹理，营造剧场丝绒纵深，不干扰文字阅读。
2. **高定细金框卡 (`starlight-card`)**：`background: var(--bg-surface-1)` + `border: 1px solid var(--border-hairline)` + 顶部内高光 `box-shadow: inset 0 1px 0 rgba(255,255,255,0.06)`。
3. **烫金箔主按钮 (`btn-foil`)**：线性渐变 `135deg, var(--accent-foil), #F7E2B2 50%, var(--accent-foil)` 配深墨文字 `--ink-on-accent`，轻扫光泽动效（仅在重要 CTA 使用，一屏最多 1 个主 CTA）。
4. **双宝潮玩陈列舱 (`mascot-medallion`)**：圆形/拱门形磨砂暗底舱 + 细金圈 + 对应角色边缘辉光（素龙粉光 / 胖宝紫光），图像使用 `object-fit: contain` 与柔和底投影，彻底告别白边与漫画黑框。

### 4.3 统一 Z-Index 分层（禁止随意写 `9999`）
| 层级 Token | 值 | 归属组件 |
| :--- | :--- | :--- |
| `--z-backdrop` | `0` | 舞台聚光灯与微粒 Canvas |
| `--z-content` | `10` | 主滚动内容流 |
| `--z-sticky` | `20` | 筛选吸附条、播放器粘性区 |
| `--z-chrome` | `40` | TopBar、BottomTabBar、FloatingCompanionOrb |
| `--z-sheet` | `100` | BottomSheet（片源、动态管理、选集、陪看、Era 控台） |
| `--z-modal` | `150` | MascotChatSheet、UpdateAnnouncementModal、MediaLightbox、LedBannerFullscreen |
| `--z-nested-modal` | `180` | TicketPreviewSheet（必须高于 LibrarySheet/ConcertHall）、ConfirmSheet |
| `--z-toast` | `220` | ToastHost、TicketPunchBanner、BadgeUnlockBanner |

---

## 5. 图标规范（零 Emoji 红线）

- **结构图标统一使用 `lucide-preact`**，统一 `strokeWidth={1.5}`，三档标准尺寸：`icon-sm (16px)`、`icon-md (20px)`、`icon-lg (24px)`。
- **定制品牌 SVG（位于 `src/client/components/icons/`）**：
  - `StarlightMark`：四角星芒品牌徽标
  - `InstagramIcon` / `XPlatformIcon` / `WeiboIcon`：社交平台官方廓形单色矢量标（清晰可辨且支持主题染色）
  - `LightstickIcon`：应援荧光棒图标
  - `TicketFoilIcon`：纪念票根图标
  - `LeafIcon` / `CoffeeCupIcon`：素龙嫩叶与胖宝咖啡图标
- **严禁**：在 Tab Bar、按钮前缀、卡片标题、筛选胶囊中使用 `🎬 🎭 🔥 ⚡ ☕` 等原生系统 Emoji 充当 UI 图标。

---

## 6. 动效与触觉编排规范

| 动效类别 | 时长与曲线 | 规范约束 |
| :--- | :--- | :--- |
| **点击按压反馈** | `120ms cubic-bezier(0.2, 0, 0, 1)` | 仅用 `transform: scale(0.97)` 或背景不透明度变化，**禁止引起布局抖动** |
| **Tab / 视图切换** | `220ms cubic-bezier(0.22, 1, 0.36, 1)` | 轻微淡入 + `translateY(6px) → 0`，退出时间短于进入（`150ms`） |
| **BottomSheet 弹入** | `280ms cubic-bezier(0.22, 1, 0.36, 1)` | 遮罩淡入 + 抽屉底部 `translateY(100%) → 0`，支持手势下拉阻尼跟随与关闭 |
| **列表 Stagger 显现** | 每项错峰 `35ms`，最多前 6 项 | 防止长列表后半段延迟等待 |
| **Era 时代切换** | `380ms ease-out` | 全屏聚光灯微扫一次 + 主题色平滑过渡 |
| **3D 烫金门票反光** | 实时手指/陀螺仪映射（`rAF` 节流） | 最大倾角 `±8deg`，同时移动 `--foil-x / --foil-y` 高光渐变坐标，松手 `300ms` 弹性回正 |
| **粒子爆发（Canvas）** | 单次 ≤ 24 粒，持续 ≤ 900ms | 星芒/花瓣/嫩叶/咖啡火花粒子；播放中自动暂停背景循环粒子省电 |
| **无障碍降级** | `@media (prefers-reduced-motion: reduce)` | 自动关闭所有循环光束、微粒动画、3D 翻转与弹幕飘动，切换为瞬时或极简 `120ms` 透明度过渡 |
| **纯净观影模式** | `body.is-quiet-mode` | 收起舞台聚光灯流动、隐藏陪看浮球与营业互动模块，专注极简观影 |
