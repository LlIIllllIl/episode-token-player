import { useEffect, useState } from "preact/hooks";
import {
  Pencil,
  Plus,
  RadioTower,
  RefreshCw,
  Send,
  Trash2,
  UserRound,
} from "lucide-preact";
import { findIdol, idols, deleteIdol, saveIdol } from "../../stores/idols";
import {
  feedSources,
  feedSourcesLoading,
  loadFeedSources,
  publishFeedPost,
  removeFeedSource,
  saveFeedSource,
  saveFeedSourceWithError,
  syncFeedSources,
} from "../../stores/feed";
import { confirmAction } from "../../stores/ui";
import { BottomSheet } from "../primitives/BottomSheet";
import { Button } from "../primitives/Button";
import type {
  FeedMedia,
  FeedPlatform,
  FeedSourceFormat,
  IdolProfile,
  IdolProfileInput,
  SocialAccounts,
} from "../../types";

type ManageTab = "publish" | "sources" | "idols";

interface IdolFormState {
  id: string;
  name: string;
  englishName: string;
  stageTitle: string;
  fandomName: string;
  mascotName: string;
  mascotAvatarUrl: string;
  birthday: string;
  nextEventLabel: string;
  nextEventDate: string;
  accentColor: string;
  badgeText: string;
  slogansText: string;
  socialText: string;
  enabled: boolean;
}

const EMPTY_IDOL_FORM: IdolFormState = {
  id: "",
  name: "",
  englishName: "",
  stageTitle: "",
  fandomName: "",
  mascotName: "",
  mascotAvatarUrl: "",
  birthday: "",
  nextEventLabel: "",
  nextEventDate: "",
  accentColor: "#E8C988",
  badgeText: "",
  slogansText: "",
  socialText: "",
  enabled: true,
};

const SOCIAL_KEYS: Array<keyof SocialAccounts> = ["instagram", "x", "weibo", "youtube", "bilibili"];

/** 订阅源未填名称时用于生成「偶像名 · 平台标签」默认名称。 */
const SOURCE_PLATFORM_LABELS: Record<FeedPlatform, string> = {
  instagram: "Instagram",
  x: "X",
  weibo: "微博",
  youtube: "YouTube",
  bilibili: "B站",
};

/** 从粘贴的链接识别 YouTube / B站 / 直链视频，生成与后端一致的视频媒体项。 */
function parseVideoLink(raw: string): FeedMedia | null {
  const text = String(raw || "").trim();
  if (!/^https?:\/\//i.test(text)) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");

  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    let videoId = "";
    if (host === "youtu.be") {
      videoId = url.pathname.split("/").filter(Boolean)[0] || "";
    } else if (url.pathname === "/watch") {
      videoId = url.searchParams.get("v") || "";
    } else {
      const match = url.pathname.match(/^\/(?:shorts|embed)\/([^/?#]+)/);
      videoId = match ? match[1] : "";
    }
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      return null;
    }
    return {
      type: "video",
      provider: "youtube",
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&playsinline=1`,
      thumbUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    };
  }

  if (host === "bilibili.com" || host === "b23.tv") {
    const match = url.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
    const videoId = match ? match[1] : "";
    if (!videoId) {
      return null;
    }
    return {
      type: "video",
      provider: "bilibili",
      videoId,
      url: `https://www.bilibili.com/video/${videoId}`,
      embedUrl: `https://player.bilibili.com/player.html?bvid=${videoId}&page=1&high_quality=1&danmaku=0`,
    };
  }

  if (/\.(mp4|webm)$/i.test(url.pathname)) {
    return { type: "video", provider: "direct", url: url.toString() };
  }

  return null;
}

function socialAccountsToText(accounts: SocialAccounts | undefined): string {
  if (!accounts) {
    return "";
  }
  return SOCIAL_KEYS
    .map((key) => {
      const account = accounts[key];
      return account ? `${key}|${account.handle}|${account.url}` : "";
    })
    .filter(Boolean)
    .join("\n");
}

function parseSocialAccounts(text: string): SocialAccounts {
  const accounts: SocialAccounts = {};
  for (const line of String(text || "").split("\n")) {
    const [rawKey, rawHandle, rawUrl] = line.split("|").map((part) => String(part || "").trim());
    const key = rawKey as keyof SocialAccounts;
    if (!SOCIAL_KEYS.includes(key) || !rawUrl) {
      continue;
    }
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        continue;
      }
      accounts[key] = { handle: rawHandle.slice(0, 80), url: url.toString() };
    } catch {
      // 跳过无效链接，避免把脏数据提交给后端。
    }
  }
  return accounts;
}

function fillIdolForm(idol: IdolProfile): IdolFormState {
  return {
    id: idol.id,
    name: idol.name,
    englishName: idol.englishName,
    stageTitle: idol.stageTitle,
    fandomName: idol.fandomName,
    mascotName: idol.mascotName,
    mascotAvatarUrl: idol.mascotAvatarUrl,
    birthday: idol.birthday,
    nextEventLabel: idol.nextEventLabel,
    nextEventDate: idol.nextEventDate,
    accentColor: idol.theme.accentColor,
    badgeText: idol.theme.badgeText,
    slogansText: idol.supportSlogans.join("\n"),
    socialText: socialAccountsToText(idol.socialAccounts),
    enabled: idol.enabled,
  };
}

export interface FeedManageSheetProps {
  open: boolean;
  onClose: () => void;
}

export function FeedManageSheet({ open, onClose }: FeedManageSheetProps) {
  const [tab, setTab] = useState<ManageTab>("publish");
  const allIdols = idols.value;
  const enabled = allIdols.filter((idol) => idol.enabled);

  const [publishIdol, setPublishIdol] = useState(enabled[0]?.id || allIdols[0]?.id || "");
  const [publishPlatform, setPublishPlatform] = useState<FeedPlatform>("weibo");
  const [publishText, setPublishText] = useState("");
  const [publishMedia, setPublishMedia] = useState("");
  const [publishUrl, setPublishUrl] = useState("");
  const [publishPinned, setPublishPinned] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishMessage, setPublishMessage] = useState("");

  const [sourceIdol, setSourceIdol] = useState(enabled[0]?.id || allIdols[0]?.id || "");
  const [sourcePlatform, setSourcePlatform] = useState<FeedPlatform>("weibo");
  const [sourceName, setSourceName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceFormat, setSourceFormat] = useState<FeedSourceFormat>("rss");
  const [sourceBusy, setSourceBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [sourceMessage, setSourceMessage] = useState("");

  const [editingId, setEditingId] = useState("");
  const [idolForm, setIdolForm] = useState<IdolFormState>(EMPTY_IDOL_FORM);
  const [idolBusy, setIdolBusy] = useState(false);
  const [idolMessage, setIdolMessage] = useState("");

  useEffect(() => {
    if (!open) {
      return;
    }
    if (!publishIdol && (enabled[0]?.id || allIdols[0]?.id)) {
      setPublishIdol(enabled[0]?.id || allIdols[0]?.id || "");
    }
    if (!sourceIdol && (enabled[0]?.id || allIdols[0]?.id)) {
      setSourceIdol(enabled[0]?.id || allIdols[0]?.id || "");
    }
  }, [open, publishIdol, sourceIdol, enabled.length, allIdols.length]);

  useEffect(() => {
    if (open && tab === "sources") {
      void loadFeedSources();
    }
  }, [open, tab]);

  const handlePublish = async (event: Event) => {
    event.preventDefault();
    setPublishMessage("");
    const text = publishText.trim();
    if (!publishIdol || !text) {
      setPublishMessage("请选择偶像并填写动态正文");
      return;
    }
    const lines = publishMedia
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    const invalid = lines.find((url) => !/^https?:\/\//i.test(url));
    if (invalid) {
      setPublishMessage("媒体链接必须以 http:// 或 https:// 开头");
      return;
    }
    const media: FeedMedia[] = [];
    for (const line of lines) {
      const video = parseVideoLink(line);
      media.push(video || { type: "image", url: line });
    }
    const originalUrl = publishUrl.trim();
    const originalVideo = originalUrl ? parseVideoLink(originalUrl) : null;
    if (originalVideo && !media.some((item) => item.type === "video" && item.url === originalVideo.url)) {
      media.unshift(originalVideo);
    }
    setPublishBusy(true);
    const ok = await publishFeedPost({
      idolId: publishIdol,
      platform: publishPlatform,
      textContent: text,
      media: media.slice(0, 9),
      originalUrl,
      isPinned: publishPinned,
    });
    setPublishBusy(false);
    if (ok) {
      setPublishText("");
      setPublishMedia("");
      setPublishUrl("");
      setPublishPinned(false);
      setPublishMessage("已上墙，动态流正在刷新");
    }
  };

  const handleAddSource = async (event: Event) => {
    event.preventDefault();
    setSourceMessage("");
    if (!sourceIdol) {
      setSourceMessage("请选择订阅源所属偶像");
      return;
    }
    const feedUrl = sourceUrl.trim();
    if (!feedUrl) {
      setSourceMessage("请填写 Feed 地址");
      return;
    }
    // 手动校验协议，避免移动端粘贴带首尾空格时被浏览器原生 url 输入框静默拦截。
    if (!/^https?:\/\//i.test(feedUrl)) {
      setSourceMessage("Feed 地址必须以 http:// 或 https:// 开头");
      return;
    }
    const idolName = findIdol(sourceIdol)?.name || sourceIdol;
    const name = sourceName.trim()
      || `${idolName} · ${SOURCE_PLATFORM_LABELS[sourcePlatform] || sourcePlatform}`;
    setSourceBusy(true);
    const { source: saved, error } = await saveFeedSourceWithError({
      idolId: sourceIdol,
      platform: sourcePlatform,
      name,
      feedUrl,
      format: sourceFormat,
      enabled: true,
    });
    if (!saved) {
      // Toast 会被后续操作顶掉，错误原因必须留在表单里。
      setSourceMessage(error || "保存订阅源失败");
      setSourceBusy(false);
      return;
    }
    setSourceMessage("已保存，正在同步…");
    const synced = await syncFeedSources(saved.id);
    setSourceBusy(false);
    setSourceName("");
    setSourceUrl("");
    setSourceMessage(
      synced
        ? "订阅源已保存并完成同步"
        : "订阅源已保存，但同步失败，可在上方列表查看原因后重试",
    );
  };

  const handleSourceUrlChange = (value: string) => {
    setSourceUrl(value);
    if (/youtube\.com\/feeds\/videos\.xml/i.test(value)) {
      setSourcePlatform("youtube");
      setSourceFormat("atom");
    }
  };

  const handleToggleSource = (source: (typeof feedSources.value)[number]) => {
    void saveFeedSource({
      id: source.id,
      idolId: source.idolId,
      platform: source.platform,
      name: source.name,
      feedUrl: source.feedUrl,
      format: source.format,
      enabled: !source.enabled,
    });
  };

  const handleDeleteSource = async (id: string, name: string) => {
    const confirmed = await confirmAction({
      title: "删除订阅源",
      message: `删除「${name}」后会同时清理由它同步进来的动态，且无法恢复。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (confirmed) {
      await removeFeedSource(id);
    }
  };

  const handleSync = async () => {
    setSyncBusy(true);
    await syncFeedSources();
    setSyncBusy(false);
  };

  const resetIdolForm = () => {
    setEditingId("");
    setIdolForm(EMPTY_IDOL_FORM);
    setIdolMessage("");
  };

  const handleEditIdol = (idol: IdolProfile) => {
    setEditingId(idol.id);
    setIdolForm(fillIdolForm(idol));
    setIdolMessage("");
  };

  const handleSaveIdol = async (event: Event) => {
    event.preventDefault();
    setIdolMessage("");
    if (!idolForm.name.trim()) {
      setIdolMessage("请填写偶像姓名");
      return;
    }
    const existing = editingId ? findIdol(editingId) : null;
    const input: IdolProfileInput = {
      ...(editingId ? { id: editingId } : idolForm.id.trim() ? { id: idolForm.id.trim() } : {}),
      name: idolForm.name.trim(),
      englishName: idolForm.englishName.trim(),
      stageTitle: idolForm.stageTitle.trim(),
      fandomName: idolForm.fandomName.trim(),
      mascotName: idolForm.mascotName.trim() || idolForm.name.trim(),
      // 编辑时必须保留既有立绘与 AI 人设映射，否则会丢失单聊角色绑定。
      mascotAvatarUrl: idolForm.mascotAvatarUrl.trim() || existing?.mascotAvatarUrl || "",
      aiPersonaId: existing?.aiPersonaId ?? null,
      birthday: idolForm.birthday.trim(),
      nextEventLabel: idolForm.nextEventLabel.trim(),
      nextEventDate: idolForm.nextEventDate.trim(),
      theme: {
        accentColor: idolForm.accentColor,
        accentSoft: existing?.theme.accentSoft,
        eraId: existing?.theme.eraId || "starlight",
        eraName: existing?.theme.eraName || idolForm.nextEventLabel.trim() || "星光时代",
        badgeText: idolForm.badgeText.trim(),
      },
      socialAccounts: parseSocialAccounts(idolForm.socialText),
      supportSlogans: idolForm.slogansText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 8),
      favoriteTreat: existing?.favoriteTreat || { id: "star", label: "星芒糖" },
      sortOrder: existing?.sortOrder || (allIdols.length + 1) * 10,
      enabled: idolForm.enabled,
    };
    setIdolBusy(true);
    try {
      await saveIdol(input);
      setIdolMessage(editingId ? "偶像资料已更新，全站即时生效" : "新偶像已加入星光阵容");
      setEditingId("");
      setIdolForm(EMPTY_IDOL_FORM);
    } catch (error) {
      setIdolMessage(error instanceof Error ? error.message : "保存偶像失败");
    } finally {
      setIdolBusy(false);
    }
  };

  const handleDeleteIdol = async (idol: IdolProfile) => {
    const confirmed = await confirmAction({
      title: "删除偶像",
      message: `删除「${idol.name}」后，动态筛选与倒计时将同步移除。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    try {
      await deleteIdol(idol.id);
      if (editingId === idol.id) {
        resetIdolForm();
      }
      setIdolMessage("偶像已从阵容移除");
    } catch (error) {
      setIdolMessage(error instanceof Error ? error.message : "删除偶像失败");
    }
  };

  const origin = typeof window !== "undefined" ? window.location.origin : "https://your-site";
  const webhookExample = `curl -X POST "${origin}/api/idol-feed/ingest" \\
  -H "Authorization: Bearer <PLAYER_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{"items":[{"idolId":"sulong","platform":"weibo","textContent":"今天的营业文案","externalPostId":"manual-001","publishedAt":1730000000000}]}'`;

  return (
    <BottomSheet
      open={open}
      title="动态与偶像管理"
      subtitle="录入动态、挂接订阅源，或为星光阵容添加新偶像"
      onClose={onClose}
      tier="nested"
      tall
      class="feed-manage-sheet"
    >
      <div class="feed-manage-tabs" role="tablist" aria-label="动态管理分类">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "publish" ? "true" : "false"}
          class={`feed-manage-tab${tab === "publish" ? " is-active" : ""}`}
          onClick={() => setTab("publish")}
        >
          <Send size={15} strokeWidth={1.5} aria-hidden="true" />
          发布动态
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "sources" ? "true" : "false"}
          class={`feed-manage-tab${tab === "sources" ? " is-active" : ""}`}
          onClick={() => setTab("sources")}
        >
          <RadioTower size={15} strokeWidth={1.5} aria-hidden="true" />
          订阅源
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "idols" ? "true" : "false"}
          class={`feed-manage-tab${tab === "idols" ? " is-active" : ""}`}
          onClick={() => setTab("idols")}
        >
          <UserRound size={15} strokeWidth={1.5} aria-hidden="true" />
          偶像阵容
        </button>
      </div>

      {tab === "publish" ? (
        <form class="feed-manage-form" onSubmit={handlePublish}>
          <div class="feed-form-row">
            <label class="field">
              <span class="field-label">所属偶像</span>
              <select
                class="select"
                value={publishIdol}
                onChange={(event) => setPublishIdol((event.currentTarget as HTMLSelectElement).value)}
              >
                {enabled.map((idol) => (
                  <option key={idol.id} value={idol.id}>{idol.name}</option>
                ))}
              </select>
            </label>
            <label class="field">
              <span class="field-label">平台</span>
              <select
                class="select"
                value={publishPlatform}
                onChange={(event) => setPublishPlatform((event.currentTarget as HTMLSelectElement).value as FeedPlatform)}
              >
                <option value="instagram">Instagram</option>
                <option value="x">X</option>
                <option value="weibo">微博</option>
                <option value="youtube">YouTube</option>
                <option value="bilibili">B站</option>
              </select>
            </label>
          </div>

          <label class="field">
            <span class="field-label">动态正文</span>
            <textarea
              class="textarea"
              value={publishText}
              maxLength={10000}
              placeholder="写下这条营业动态，话题用 # 标记"
              onInput={(event) => setPublishText((event.currentTarget as HTMLTextAreaElement).value)}
            />
          </label>

          <label class="field">
            <span class="field-label">图片 / 视频链接（每行一条，最多 9 条）</span>
            <textarea
              class="textarea feed-manage-textarea-sm"
              value={publishMedia}
              placeholder="https://example.com/photo-1.jpg&#10;https://www.youtube.com/watch?v=..."
              onInput={(event) => setPublishMedia((event.currentTarget as HTMLTextAreaElement).value)}
            />
          </label>

          <label class="field">
            <span class="field-label">原帖链接（可选）</span>
            <input
              class="input"
              type="url"
              inputMode="url"
              value={publishUrl}
              placeholder="https://weibo.com/..."
              onInput={(event) => setPublishUrl((event.currentTarget as HTMLInputElement).value)}
            />
          </label>

          <label class="feed-checkbox-row">
            <input
              type="checkbox"
              checked={publishPinned}
              onChange={(event) => setPublishPinned((event.currentTarget as HTMLInputElement).checked)}
            />
            <span>置顶这条动态</span>
          </label>

          {publishMessage ? (
            <p class="feed-manage-message" role="status">{publishMessage}</p>
          ) : null}

          <Button type="submit" variant="primary" block loading={publishBusy}>
            <Send size={16} strokeWidth={1.5} aria-hidden="true" />
            立即上墙
          </Button>
        </form>
      ) : null}

      {tab === "sources" ? (
        <div class="feed-manage-sources">
          <div class="feed-manage-toolbar">
            <p role="status" aria-live="polite">
              {feedSourcesLoading.value ? "正在读取订阅源…" : `已配置 ${feedSources.value.length} 个订阅源`}
            </p>
            <Button
              variant="ghost"
              size="sm"
              loading={syncBusy}
              onClick={() => void handleSync()}
            >
              <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
              立即同步全部
            </Button>
          </div>

          {feedSources.value.length === 0 ? (
            <p class="feed-manage-empty">还没有订阅源，先在下方添加 RSSHub / Atom / JSON Feed。</p>
          ) : (
            <ul class="feed-source-list">
              {feedSources.value.map((source) => (
                <li key={source.id} class={`feed-source-item${source.enabled ? "" : " is-disabled"}`}>
                  <div class="feed-source-copy">
                    <strong>{source.name}</strong>
                    <small>{findIdol(source.idolId)?.name || source.idolId} · {source.platform} · {source.format.toUpperCase()}</small>
                    <span class="feed-source-url">{source.feedUrl}</span>
                    <small class="feed-source-status">
                      {source.lastStatus}{source.lastError ? ` · ${source.lastError}` : ""}
                    </small>
                  </div>
                  <div class="feed-source-actions">
                    <label class="feed-switch">
                      <input
                        type="checkbox"
                        checked={source.enabled}
                        onChange={() => handleToggleSource(source)}
                      />
                      <span aria-hidden="true" />
                      <span class="visually-hidden">{source.enabled ? "停用" : "启用"} {source.name}</span>
                    </label>
                    <button
                      type="button"
                      class="icon-btn"
                      aria-label={`删除订阅源 ${source.name}`}
                      onClick={() => void handleDeleteSource(source.id, source.name)}
                    >
                      <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <form class="feed-manage-form is-compact" onSubmit={handleAddSource}>
            <h3>添加订阅源</h3>
            <div class="feed-form-row">
              <label class="field">
                <span class="field-label">偶像</span>
                <select class="select" value={sourceIdol} onChange={(event) => setSourceIdol((event.currentTarget as HTMLSelectElement).value)}>
                  {enabled.map((idol) => <option key={idol.id} value={idol.id}>{idol.name}</option>)}
                </select>
              </label>
              <label class="field">
                <span class="field-label">平台</span>
                <select class="select" value={sourcePlatform} onChange={(event) => setSourcePlatform((event.currentTarget as HTMLSelectElement).value as FeedPlatform)}>
                  <option value="instagram">Instagram</option>
                  <option value="x">X</option>
                  <option value="weibo">微博</option>
                  <option value="youtube">YouTube</option>
                  <option value="bilibili">B站</option>
                </select>
              </label>
              <label class="field">
                <span class="field-label">格式</span>
                <select class="select" value={sourceFormat} onChange={(event) => setSourceFormat((event.currentTarget as HTMLSelectElement).value as FeedSourceFormat)}>
                  <option value="rss">RSS</option>
                  <option value="atom">Atom</option>
                  <option value="json">JSON</option>
                </select>
              </label>
            </div>
            <label class="field">
              <span class="field-label">名称</span>
              <input class="input" value={sourceName} maxLength={120} placeholder="留空自动生成：偶像名 · 平台" onInput={(event) => setSourceName((event.currentTarget as HTMLInputElement).value)} />
            </label>
            <label class="field">
              <span class="field-label">Feed 地址</span>
              <input class="input" type="text" inputMode="url" value={sourceUrl} placeholder="https://www.youtube.com/feeds/videos.xml?channel_id=..." onInput={(event) => handleSourceUrlChange((event.currentTarget as HTMLInputElement).value)} />
            </label>
            {sourceMessage ? <p class="feed-manage-message" role="status">{sourceMessage}</p> : null}
            <Button type="submit" variant="primary" block loading={sourceBusy}>
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              保存订阅源
            </Button>
          </form>

          <details class="feed-webhook">
            <summary>外部 Webhook 接入示例</summary>
            <p>可用 GitHub Actions、n8n 或自建爬虫向站内幂等推送动态。</p>
            <pre class="feed-webhook-code">{webhookExample}</pre>
          </details>
        </div>
      ) : null}

      {tab === "idols" ? (
        <div class="feed-manage-idols">
          <ul class="feed-idol-manage-list">
            {allIdols.map((idol) => (
              <li key={idol.id} class={idol.enabled ? "" : "is-disabled"}>
                <span class="feed-idol-dot" style={{ background: idol.theme.accentColor }} aria-hidden="true" />
                <div class="feed-idol-manage-copy">
                  <strong>{idol.name}</strong>
                  <small>{idol.englishName || idol.id} · {idol.birthday || "未设生日"} · {idol.theme.badgeText || "NO BADGE"}</small>
                </div>
                <button
                  type="button"
                  class="icon-btn"
                  aria-label={`编辑 ${idol.name}`}
                  onClick={() => handleEditIdol(idol)}
                >
                  <Pencil size={15} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  aria-label={`删除 ${idol.name}`}
                  onClick={() => void handleDeleteIdol(idol)}
                >
                  <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>

          <form class="feed-manage-form is-compact" onSubmit={handleSaveIdol}>
            <div class="feed-manage-form-head">
              <h3>{editingId ? "编辑偶像" : "添加新偶像"}</h3>
              {editingId ? (
                <button type="button" class="section-link" onClick={resetIdolForm}>取消编辑</button>
              ) : null}
            </div>
            <div class="feed-form-row">
              <label class="field">
                <span class="field-label">姓名</span>
                <input class="input" value={idolForm.name} maxLength={80} required onInput={(event) => setIdolForm({ ...idolForm, name: (event.currentTarget as HTMLInputElement).value })} />
              </label>
              <label class="field">
                <span class="field-label">英文名</span>
                <input class="input" value={idolForm.englishName} maxLength={120} onInput={(event) => setIdolForm({ ...idolForm, englishName: (event.currentTarget as HTMLInputElement).value })} />
              </label>
            </div>
            <div class="feed-form-row">
              <label class="field">
                <span class="field-label">偶像 ID（可选，小写字母/数字）</span>
                <input class="input" value={idolForm.id} maxLength={48} disabled={Boolean(editingId)} onInput={(event) => setIdolForm({ ...idolForm, id: (event.currentTarget as HTMLInputElement).value })} />
              </label>
              <label class="field">
                <span class="field-label">生日 MM-DD</span>
                <input class="input" value={idolForm.birthday} maxLength={5} placeholder="09-17" onInput={(event) => setIdolForm({ ...idolForm, birthday: (event.currentTarget as HTMLInputElement).value })} />
              </label>
            </div>
            <label class="field">
              <span class="field-label">舞台称号</span>
              <input class="input" value={idolForm.stageTitle} maxLength={120} onInput={(event) => setIdolForm({ ...idolForm, stageTitle: (event.currentTarget as HTMLInputElement).value })} />
            </label>
            <div class="feed-form-row">
              <label class="field">
                <span class="field-label">粉丝名</span>
                <input class="input" value={idolForm.fandomName} maxLength={60} onInput={(event) => setIdolForm({ ...idolForm, fandomName: (event.currentTarget as HTMLInputElement).value })} />
              </label>
              <label class="field">
                <span class="field-label">吉祥物名</span>
                <input class="input" value={idolForm.mascotName} maxLength={60} onInput={(event) => setIdolForm({ ...idolForm, mascotName: (event.currentTarget as HTMLInputElement).value })} />
              </label>
            </div>
            <label class="field">
              <span class="field-label">吉祥物头像链接（可选）</span>
              <input class="input" value={idolForm.mascotAvatarUrl} maxLength={500} placeholder="/assets/img/decor/... 或 https://..." onInput={(event) => setIdolForm({ ...idolForm, mascotAvatarUrl: (event.currentTarget as HTMLInputElement).value })} />
            </label>
            <div class="feed-form-row">
              <label class="field">
                <span class="field-label">应援主色</span>
                <input class="input feed-color-input" type="color" value={idolForm.accentColor} onInput={(event) => setIdolForm({ ...idolForm, accentColor: (event.currentTarget as HTMLInputElement).value })} />
              </label>
              <label class="field">
                <span class="field-label">星章数字</span>
                <input class="input" value={idolForm.badgeText} maxLength={16} placeholder="0917" onInput={(event) => setIdolForm({ ...idolForm, badgeText: (event.currentTarget as HTMLInputElement).value })} />
              </label>
            </div>
            <div class="feed-form-row">
              <label class="field">
                <span class="field-label">下次巡演名称</span>
                <input class="input" value={idolForm.nextEventLabel} maxLength={120} onInput={(event) => setIdolForm({ ...idolForm, nextEventLabel: (event.currentTarget as HTMLInputElement).value })} />
              </label>
              <label class="field">
                <span class="field-label">巡演日期 MM-DD</span>
                <input class="input" value={idolForm.nextEventDate} maxLength={10} onInput={(event) => setIdolForm({ ...idolForm, nextEventDate: (event.currentTarget as HTMLInputElement).value })} />
              </label>
            </div>
            <label class="field">
              <span class="field-label">应援口号（每行一条，最多 8 条）</span>
              <textarea class="textarea feed-manage-textarea-sm" value={idolForm.slogansText} onInput={(event) => setIdolForm({ ...idolForm, slogansText: (event.currentTarget as HTMLTextAreaElement).value })} />
            </label>
            <label class="field">
              <span class="field-label">社交账号（每行：平台|账号|链接；平台填 instagram / x / weibo / youtube / bilibili）</span>
              <textarea class="textarea feed-manage-textarea-sm" value={idolForm.socialText} placeholder="weibo|@汪苏泷|https://weibo.com/u/..." onInput={(event) => setIdolForm({ ...idolForm, socialText: (event.currentTarget as HTMLTextAreaElement).value })} />
            </label>
            <label class="feed-checkbox-row">
              <input
                type="checkbox"
                checked={idolForm.enabled}
                onChange={(event) => setIdolForm({ ...idolForm, enabled: (event.currentTarget as HTMLInputElement).checked })}
              />
              <span>启用这位偶像（同步动态筛选与倒计时）</span>
            </label>
            {idolMessage ? <p class="feed-manage-message" role="status">{idolMessage}</p> : null}
            <Button type="submit" variant="primary" block loading={idolBusy}>
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              {editingId ? "保存偶像资料" : "添加新偶像"}
            </Button>
          </form>
        </div>
      ) : null}
    </BottomSheet>
  );
}
