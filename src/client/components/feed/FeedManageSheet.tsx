import { useEffect, useRef, useState } from "preact/hooks";
import {
  Pencil,
  Plus,
  RadioTower,
  RefreshCw,
  Trash2,
  UserRound,
} from "lucide-preact";
import { findIdol, idols, deleteIdol, saveIdol } from "../../stores/idols";
import {
  feedSources,
  feedSourcesLoading,
  loadFeedSources,
  removeFeedSource,
  saveFeedSource,
  saveFeedSourceWithError,
  syncFeedSources,
} from "../../stores/feed";
import { confirmAction } from "../../stores/ui";
import { formatRelativeTime } from "../../utils/time";
import { BottomSheet } from "../primitives/BottomSheet";
import { Button } from "../primitives/Button";
import type {
  FeedPlatform,
  FeedSourceFormat,
  IdolProfile,
  IdolProfileInput,
  SocialAccounts,
} from "../../types";

type ManageTab = "sources" | "idols";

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

const SOURCE_STATUS_LABELS: Record<string, string> = {
  ok: "正常",
  error: "失败",
  idle: "未同步",
};

function sourceStatusLabel(status: string): string {
  return SOURCE_STATUS_LABELS[String(status || "idle")] || status;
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

  const [editingId, setEditingId] = useState("");
  const [idolForm, setIdolForm] = useState<IdolFormState>(EMPTY_IDOL_FORM);
  const [idolBusy, setIdolBusy] = useState(false);
  const [idolMessage, setIdolMessage] = useState("");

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

  // 订阅源列表为空且加载完成时默认展开添加表单，减少空态下的额外点击。
  useEffect(() => {
    if (!open || tab !== "sources" || feedSourcesLoading.value) {
      return;
    }
    if (feedSources.value.length === 0) {
      setSourceFormOpen(true);
    }
  }, [open, tab, feedSourcesLoading.value, feedSources.value.length]);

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
    if (!feedUrl) {
      setSourceMessage("请填写 Feed 地址");
      return;
    }
    // 手动校验协议，避免移动端粘贴带首尾空格时被浏览器原生 url 输入框静默拦截。
    if (!/^https?:\/\//i.test(feedUrl)) {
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
      setSourceMessage("已保存，正在同步…");
      const synced = await syncFeedSources(saved.id);
      if (!synced) {
        // 同步失败时保留表单与失败提示，避免用户以为保存也失败了。
        setSourceMessage("已保存，但同步失败，可关闭后在列表中点刷新重试");
        return;
      }
      closeSourceForm();
    } finally {
      setSourceBusy(false);
    }
  };

  const handleSourceUrlChange = (value: string) => {
    setSourceUrl(value);
    // 编辑态下偶像/平台已锁定，不能再根据 URL 自动改写平台。
    if (!editingSourceId && /youtube\.com\/feeds\/videos\.xml/i.test(value)) {
      setSourcePlatform("youtube");
      setSourceFormat("atom");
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
      subtitle="挂接订阅源，或为星光阵容添加新偶像"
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
              {feedSourcesLoading.value ? "正在读取订阅源…" : `已配置 ${feedSources.value.length} 个订阅源`}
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
                    onChange={(event) => setSourcePlatform((event.currentTarget as HTMLSelectElement).value as FeedPlatform)}
                  >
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
              {editingSourceId ? (
                <p class="field-hint">切换偶像或平台请删除后重建</p>
              ) : null}
              <label class="field">
                <span class="field-label">名称</span>
                <input class="input" value={sourceName} maxLength={120} placeholder="留空自动生成：偶像名 · 平台" onInput={(event) => setSourceName((event.currentTarget as HTMLInputElement).value)} />
              </label>
              <label class="field">
                <span class="field-label">Feed 地址</span>
                <input class="input" type="text" inputMode="url" value={sourceUrl} placeholder="https://www.youtube.com/feeds/videos.xml?channel_id=..." onInput={(event) => handleSourceUrlChange((event.currentTarget as HTMLInputElement).value)} />
              </label>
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

          {feedSources.value.length === 0 ? (
            <p class="feed-manage-empty">还没有订阅源，点上方「添加订阅源」创建第一条 RSS / Atom / JSON Feed。</p>
          ) : (
            <ul class="feed-source-list">
              {feedSources.value.map((source) => (
                <li key={source.id} class={`feed-source-item${source.enabled ? "" : " is-disabled"}`}>
                  <div class="feed-source-copy">
                    <strong class="feed-source-name" title={source.feedUrl}>{source.name}</strong>
                    <small class="feed-source-meta">
                      {findIdol(source.idolId)?.name || source.idolId} · {SOURCE_PLATFORM_LABELS[source.platform] || source.platform} · {source.format.toUpperCase()}
                      <span class={`feed-source-state is-${source.lastStatus || "idle"}`}> · {sourceStatusLabel(source.lastStatus)}</span>
                      {source.lastSyncedAt ? ` · ${formatRelativeTime(source.lastSyncedAt)}同步` : ""}
                    </small>
                    {source.lastStatus === "error" && source.lastError ? (
                      <small class="feed-source-error" title={source.lastError}>{source.lastError}</small>
                    ) : null}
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
              ))}
            </ul>
          )}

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
