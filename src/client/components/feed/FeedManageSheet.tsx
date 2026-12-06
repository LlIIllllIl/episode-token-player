import { useEffect, useRef, useState } from "preact/hooks";
import {
  ChevronDown,
  Pencil,
  Plus,
  RadioTower,
  RefreshCw,
  Trash2,
  UserRound,
} from "lucide-preact";
import { findIdol, idols } from "../../stores/idols";
import {
  feedSources,
  feedSourcesError,
  feedSourcesLoaded,
  feedSourcesLoading,
  loadFeedSources,
  removeFeedSource,
  saveFeedSource,
  saveFeedSourceWithError,
  syncFeedSources,
} from "../../stores/feed";
import { confirmAction } from "../../stores/ui";
import { formatCompactRelativeTime, formatRelativeTime } from "../../utils/time";
import { BottomSheet } from "../primitives/BottomSheet";
import { Button } from "../primitives/Button";
import { PlatformMark } from "../primitives/PlatformMark";
import { FeedIdolManageTab } from "./FeedIdolManageTab";
import type {
  FeedPlatform,
  FeedSourceFormat,
} from "../../types";

type ManageTab = "sources" | "idols";

/** 订阅源未填名称时用于生成「偶像名 · 平台标签」默认名称。 */
const SOURCE_PLATFORM_LABELS: Record<FeedPlatform, string> = {
  instagram: "Instagram",
  x: "X",
  weibo: "微博",
  youtube: "YouTube",
  bilibili: "B站",
};

const SOURCE_STATUS_LABELS: Record<string, string> = {
  ok: "正常",
  error: "失败",
  idle: "未同步",
};

function sourceStatusLabel(status: string): string {
  return SOURCE_STATUS_LABELS[String(status || "idle")] || status;
}

export interface FeedManageSheetProps {
  open: boolean;
  onClose: () => void;
  /** 从动态流空态进入时直接展开「添加订阅源」表单。 */
  initialAction?: "add-source" | null;
}

export function FeedManageSheet({ open, onClose, initialAction = null }: FeedManageSheetProps) {
  const [tab, setTab] = useState<ManageTab>("sources");
  const allIdols = idols.value;

  const [sourceIdol, setSourceIdol] = useState(allIdols[0]?.id || "");
  const [sourcePlatform, setSourcePlatform] = useState<FeedPlatform>("weibo");
  const [sourceName, setSourceName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceFormat, setSourceFormat] = useState<FeedSourceFormat>("rss");
  const [editingSourceId, setEditingSourceId] = useState("");
  const [sourceFormOpen, setSourceFormOpen] = useState(false);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncingSourceId, setSyncingSourceId] = useState("");
  const [sourceMessage, setSourceMessage] = useState("");
  const sourceFormRef = useRef<HTMLFormElement | null>(null);
  // 保存、同步、单源刷新共用一把互斥锁，避免并发写库与重复拉取。
  const sourceBusyAny = sourceBusy || syncBusy || Boolean(syncingSourceId);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (!sourceIdol && allIdols[0]?.id) {
      setSourceIdol(allIdols[0].id);
    }
  }, [open, sourceIdol, allIdols.length]);

  useEffect(() => {
    if (open && tab === "sources") {
      void loadFeedSources();
    }
  }, [open, tab]);

  // 关闭抽屉时清理未提交的编辑状态，避免下次打开残留旧表单与错误提示。
  useEffect(() => {
    if (open) {
      return;
    }
    setSourceFormOpen(false);
    setEditingSourceId("");
    setSourceName("");
    setSourceUrl("");
    setSourceMessage("");
  }, [open]);

  // 从动态流空态点「添加订阅源」进入时，直接展开表单并滚动到可见位置。
  useEffect(() => {
    if (!open || initialAction !== "add-source") {
      return;
    }
    setTab("sources");
    setEditingSourceId("");
    setSourceName("");
    setSourceUrl("");
    setSourceMessage("");
    setSourceFormOpen(true);
    requestAnimationFrame(() => {
      sourceFormRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }, [open, initialAction]);

  // 订阅源列表确认为空（且非网络报错）时默认展开添加表单，减少空态下的额外点击。
  useEffect(() => {
    if (
      !open
      || tab !== "sources"
      || feedSourcesLoading.value
      || !feedSourcesLoaded.value
      || Boolean(feedSourcesError.value)
    ) {
      return;
    }
    if (feedSources.value.length === 0) {
      setSourceFormOpen(true);
    }
  }, [open, tab, feedSourcesLoading.value, feedSourcesLoaded.value, feedSourcesError.value, feedSources.value.length]);

  // 正在编辑的源被删除后，清理编辑态，避免再次提交时命中已不存在的 id。
  useEffect(() => {
    if (!editingSourceId) {
      return;
    }
    const stillExists = feedSources.value.some((source) => source.id === editingSourceId);
    if (stillExists) {
      return;
    }
    setEditingSourceId("");
    setSourceName("");
    setSourceUrl("");
    setSourceMessage("");
  }, [editingSourceId, feedSources.value]);

  const resetSourceForm = () => {
    setEditingSourceId("");
    setSourceName("");
    setSourceUrl("");
    setSourceFormat(sourcePlatform === "instagram" ? "apify" : "rss");
    setSourceMessage("");
  };

  const scrollToSourceForm = () => {
    requestAnimationFrame(() => {
      sourceFormRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  };

  const openSourceForm = () => {
    setSourceFormOpen(true);
    scrollToSourceForm();
  };

  const closeSourceForm = () => {
    setSourceFormOpen(false);
    resetSourceForm();
  };

  const handleAddSource = () => {
    if (sourceBusyAny) {
      return;
    }
    resetSourceForm();
    openSourceForm();
  };

  const handleSaveSource = async (event: Event) => {
    event.preventDefault();
    if (sourceBusyAny) {
      return;
    }
    setSourceMessage("");
    if (!sourceIdol) {
      setSourceMessage("请选择订阅源所属偶像");
      return;
    }
    const feedUrl = sourceUrl.trim();
    const isApifyInstagram = sourcePlatform === "instagram" && sourceFormat === "apify";
    if (!feedUrl) {
      setSourceMessage(isApifyInstagram ? "请填写 Instagram 用户名或主页链接" : "请填写 Feed 地址");
      return;
    }
    // 非 Apify 源需校验协议；Apify Instagram 源允许直接填用户名（如 silencewang.0917）或主页链接。
    if (!isApifyInstagram && !/^https?:\/\//i.test(feedUrl)) {
      setSourceMessage("Feed 地址必须以 http:// 或 https:// 开头");
      return;
    }
    const existing = editingSourceId
      ? feedSources.value.find((source) => source.id === editingSourceId) || null
      : null;
    const idolName = findIdol(sourceIdol)?.name || sourceIdol;
    const name = sourceName.trim()
      || `${idolName} · ${SOURCE_PLATFORM_LABELS[sourcePlatform] || sourcePlatform}`;
    setSourceBusy(true);
    try {
      const { source: saved, error } = await saveFeedSourceWithError({
        ...(editingSourceId ? { id: editingSourceId } : {}),
        idolId: sourceIdol,
        platform: sourcePlatform,
        name,
        feedUrl,
        format: sourceFormat,
        // 编辑时保留原启停状态，避免保存即被动重新启用。
        enabled: existing?.enabled ?? true,
      });
      if (!saved) {
        // Toast 会被后续操作顶掉，错误原因必须留在表单里。
        setSourceMessage(error || "保存订阅源失败");
        return;
      }
      // 新增源或 Feed 地址/格式变化才需要重新拉取；仅改名或已停用的源不触发同步。
      const needsSync = (!existing
        || existing.feedUrl !== saved.feedUrl
        || existing.format !== saved.format)
        && saved.enabled === true;
      // 保存成功后立即进入编辑态，若同步失败，修改地址或格式后可在原表单重新提交而不会重复新建。
      setEditingSourceId(saved.id);
      if (!needsSync) {
        closeSourceForm();
        return;
      }
      setSourceMessage(saved.format === "apify" ? "已保存，正在通过 Apify 同步…" : "已保存，正在同步…");
      const synced = await syncFeedSources(saved.id);
      if (!synced) {
        // 同步失败时保留表单与失败提示，避免用户以为保存也失败了。
        setSourceMessage("已保存，但同步失败，可在列表中重试");
        return;
      }
      closeSourceForm();
    } finally {
      setSourceBusy(false);
    }
  };

  const handlePlatformChange = (nextPlatform: FeedPlatform) => {
    setSourcePlatform(nextPlatform);
    if (nextPlatform === "instagram") {
      // Instagram 默认改走 Apify 免小号采集，但仍保留格式选择器可切换 RSS/Atom/JSON。
      if (!editingSourceId) {
        setSourceFormat("apify");
      }
      return;
    }
    if (sourceFormat === "apify") {
      setSourceFormat(nextPlatform === "youtube" ? "atom" : "rss");
    }
  };

  const handleSourceUrlChange = (value: string) => {
    setSourceUrl(value);
    // 编辑态下偶像/平台已锁定，不能再根据 URL 自动改写平台。
    if (editingSourceId) {
      return;
    }
    if (/youtube\.com\/feeds\/videos\.xml/i.test(value)) {
      setSourcePlatform("youtube");
      setSourceFormat("atom");
      return;
    }
    if (
      /(?:^|\/\/)(?:www\.|m\.)?instagram\.com\/[a-z0-9._]+(?:\/?(?:\?.*)?)?$/i.test(value.trim())
      && !/instagram\.com\/(?:p|reel|reels|stories|explore|accounts)\b/i.test(value)
    ) {
      setSourcePlatform("instagram");
      setSourceFormat("apify");
    }
  };

  const handleEditSource = (source: (typeof feedSources.value)[number]) => {
    if (sourceBusyAny) {
      return;
    }
    setEditingSourceId(source.id);
    setSourceIdol(source.idolId);
    setSourcePlatform(source.platform);
    setSourceName(source.name);
    setSourceUrl(source.feedUrl);
    setSourceFormat(source.format);
    setSourceMessage("");
    openSourceForm();
  };

  const handleToggleSource = async (source: (typeof feedSources.value)[number]) => {
    if (sourceBusyAny) {
      return;
    }
    setSourceBusy(true);
    try {
      await saveFeedSource({
        id: source.id,
        idolId: source.idolId,
        platform: source.platform,
        name: source.name,
        feedUrl: source.feedUrl,
        format: source.format,
        enabled: !source.enabled,
      });
    } finally {
      setSourceBusy(false);
    }
  };

  const handleDeleteSource = async (id: string, name: string) => {
    if (sourceBusyAny) {
      return;
    }
    const confirmed = await confirmAction({
      title: "删除订阅源",
      message: `删除「${name}」后会同时清理由它同步进来的动态，且无法恢复。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    setSourceBusy(true);
    try {
      await removeFeedSource(id);
    } finally {
      setSourceBusy(false);
    }
  };

  const handleSync = async () => {
    if (sourceBusyAny) {
      return;
    }
    setSyncBusy(true);
    try {
      await syncFeedSources();
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSyncSource = async (id: string) => {
    if (sourceBusyAny) {
      return;
    }
    setSyncingSourceId(id);
    try {
      await syncFeedSources(id);
    } finally {
      setSyncingSourceId("");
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
      onClose={onClose}
      tier="nested"
      tall
      class="feed-manage-sheet"
    >
      <div class="feed-manage-tabs" role="tablist" aria-label="动态管理分类">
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

      {tab === "sources" ? (
        <div class="feed-manage-sources">
          <div class="feed-manage-toolbar">
            <p role="status" aria-live="polite">
              {feedSourcesLoading.value
                ? "正在读取…"
                : feedSources.value.length > 0
                  ? `${feedSources.value.length} 个订阅源`
                  : feedSourcesError.value
                    ? "订阅源读取失败"
                    : "暂无订阅源"}
            </p>
            <div class="feed-manage-toolbar-actions">
              <Button
                variant="ghost"
                size="sm"
                disabled={sourceBusyAny}
                onClick={handleAddSource}
              >
                <Plus size={15} strokeWidth={1.5} aria-hidden="true" />
                添加订阅源
              </Button>
              <Button
                variant="ghost"
                size="sm"
                loading={syncBusy}
                disabled={sourceBusy || Boolean(syncingSourceId)}
                onClick={() => void handleSync()}
              >
                <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
                全部同步
              </Button>
            </div>
          </div>

          {sourceFormOpen || editingSourceId ? (
            <form ref={sourceFormRef} class="feed-manage-form feed-source-form" onSubmit={handleSaveSource}>
              <div class="feed-manage-form-head">
                <h3>{editingSourceId ? "编辑订阅源" : "添加订阅源"}</h3>
                <button
                  type="button"
                  class="section-link"
                  disabled={sourceBusy}
                  onClick={closeSourceForm}
                >
                  取消
                </button>
              </div>
              <div class="feed-form-row">
                <label class="field">
                  <span class="field-label">偶像</span>
                  <select
                    class="select"
                    value={sourceIdol}
                    disabled={Boolean(editingSourceId)}
                    onChange={(event) => setSourceIdol((event.currentTarget as HTMLSelectElement).value)}
                  >
                    {allIdols.map((idol) => <option key={idol.id} value={idol.id}>{idol.name}</option>)}
                  </select>
                </label>
                <label class="field">
                  <span class="field-label">平台</span>
                  <select
                    class="select"
                    value={sourcePlatform}
                    disabled={Boolean(editingSourceId)}
                    onChange={(event) => handlePlatformChange((event.currentTarget as HTMLSelectElement).value as FeedPlatform)}
                  >
                    <option value="instagram">Instagram</option>
                    <option value="x">X</option>
                    <option value="weibo">微博</option>
                    <option value="youtube">YouTube</option>
                    <option value="bilibili">B站</option>
                  </select>
                </label>
                <label class="field">
                  <span class="field-label">采集方式</span>
                  <select class="select" value={sourceFormat} onChange={(event) => setSourceFormat((event.currentTarget as HTMLSelectElement).value as FeedSourceFormat)}>
                    {sourcePlatform === "instagram" ? <option value="apify">Apify（免小号）</option> : null}
                    <option value="rss">RSS</option>
                    <option value="atom">Atom</option>
                    <option value="json">JSON</option>
                  </select>
                </label>
              </div>
              {editingSourceId ? (
                <p class="field-hint">切换偶像或平台请删除后重建</p>
              ) : null}
              <label class="field">
                <span class="field-label">名称</span>
                <input class="input" value={sourceName} maxLength={120} placeholder="可选，默认「偶像 · 平台」" onInput={(event) => setSourceName((event.currentTarget as HTMLInputElement).value)} />
              </label>
              <label class="field">
                <span class="field-label">
                  {sourcePlatform === "instagram" && sourceFormat === "apify"
                    ? "Instagram 账号或主页链接"
                    : "Feed 地址"}
                </span>
                <input
                  class="input"
                  type="text"
                  inputMode="url"
                  value={sourceUrl}
                  placeholder={
                    sourcePlatform === "instagram" && sourceFormat === "apify"
                      ? "silencewang.0917 或 https://www.instagram.com/silencewang.0917/"
                      : "https://www.youtube.com/feeds/videos.xml?channel_id=..."
                  }
                  onInput={(event) => handleSourceUrlChange((event.currentTarget as HTMLInputElement).value)}
                />
              </label>
              {sourcePlatform === "instagram" && sourceFormat === "apify" ? (
                <p class="field-hint">保存后将由 Apify 免小号抓取公开主页，并自动纳入定时同步</p>
              ) : null}
              {sourceMessage ? <p class="feed-manage-message" role="status">{sourceMessage}</p> : null}
              <Button
                type="submit"
                variant="primary"
                block
                loading={sourceBusy}
                disabled={syncBusy || Boolean(syncingSourceId)}
              >
                {editingSourceId
                  ? <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
                  : <Plus size={16} strokeWidth={1.5} aria-hidden="true" />}
                {editingSourceId ? "保存修改" : "保存订阅源"}
              </Button>
            </form>
          ) : null}

          {feedSourcesError.value && !feedSourcesLoading.value ? (
            <div class="feed-manage-error" role="status">
              <span>{feedSourcesError.value}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void loadFeedSources({ force: true })}
              >
                <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
                重试
              </Button>
            </div>
          ) : null}

          {feedSources.value.length === 0 ? (
            !sourceFormOpen && !feedSourcesLoading.value && !feedSourcesError.value ? (
              <p class="feed-manage-empty">暂无订阅源</p>
            ) : null
          ) : (
            <ul class="feed-source-list">
              {feedSources.value.map((source) => {
                const statusText = sourceStatusLabel(source.lastStatus);
                const syncTitle = source.lastSyncedAt
                  ? `${statusText} · ${formatRelativeTime(source.lastSyncedAt)}同步`
                  : statusText;
                return (
                <li key={source.id} class={`feed-source-item${source.enabled ? "" : " is-disabled"}`}>
                  <div class="feed-source-main">
                    <span class={`feed-source-badge is-${source.platform}`} aria-hidden="true">
                      <PlatformMark platform={source.platform} size={16} />
                    </span>
                    <div class="feed-source-copy">
                      <div class="feed-source-head">
                        <strong class="feed-source-name" title={source.feedUrl}>{source.name}</strong>
                        <small class={`feed-source-sync is-${source.lastStatus || "idle"}${source.lastSyncedAt ? "" : " is-dot-only"}`} title={syncTitle}>
                          <span class="feed-source-dot" aria-hidden="true" />
                          <span class="visually-hidden">{statusText}</span>
                          {source.lastSyncedAt ? (
                            <span class="feed-source-time">{formatCompactRelativeTime(source.lastSyncedAt)}</span>
                          ) : null}
                        </small>
                      </div>
                      <div class="feed-source-meta">
                        <span class="feed-source-meta-text">
                          {findIdol(source.idolId)?.name || source.idolId} · {SOURCE_PLATFORM_LABELS[source.platform] || source.platform}
                        </span>
                        <span class={`feed-source-format is-${source.format}`}>
                          {source.format.toUpperCase()}
                        </span>
                      </div>
                      {source.lastStatus === "error" && source.lastError ? (
                        <small class="feed-source-error" title={source.lastError}>{source.lastError}</small>
                      ) : null}
                    </div>
                  </div>
                  <div class="feed-source-actions">
                    <label class="feed-switch">
                      <input
                        type="checkbox"
                        checked={source.enabled}
                        disabled={sourceBusyAny}
                        onChange={() => void handleToggleSource(source)}
                      />
                      <span aria-hidden="true" />
                      <span class="visually-hidden">{source.enabled ? "停用" : "启用"} {source.name}</span>
                    </label>
                    <button
                      type="button"
                      class="icon-btn feed-source-refresh"
                      aria-label={`刷新订阅源 ${source.name}`}
                      title={source.enabled ? "立即同步此源" : "请先启用订阅源再同步"}
                      disabled={sourceBusyAny || !source.enabled}
                      onClick={() => void handleSyncSource(source.id)}
                    >
                      <span class={syncingSourceId === source.id ? "is-spinning" : ""}>
                        <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
                      </span>
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      aria-label={`编辑订阅源 ${source.name}`}
                      disabled={sourceBusyAny}
                      onClick={() => handleEditSource(source)}
                    >
                      <Pencil size={15} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      aria-label={`删除订阅源 ${source.name}`}
                      disabled={sourceBusyAny}
                      onClick={() => void handleDeleteSource(source.id, source.name)}
                    >
                      <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                </li>
                );
              })}
            </ul>
          )}

          <details class="feed-webhook">
            <summary>
              <span>Webhook 接入示例</span>
              <ChevronDown class="feed-webhook-chevron" size={15} strokeWidth={1.5} aria-hidden="true" />
            </summary>
            <pre class="feed-webhook-code">{webhookExample}</pre>
          </details>
        </div>
      ) : null}

      {tab === "idols" ? <FeedIdolManageTab /> : null}
    </BottomSheet>
  );
}
