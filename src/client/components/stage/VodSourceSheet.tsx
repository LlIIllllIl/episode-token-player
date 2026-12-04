import { useEffect, useState } from "preact/hooks";
import {
  ChevronLeft,
  Database,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-preact";
import { isSheetOpen } from "../../stores/sheets";
import {
  cancelVodSourceEditor,
  closeVodSourceSheet,
  loadVodSources,
  openVodSourceEditor,
  removeVodSource,
  saveVodSource,
  setVodFormMessage,
  sortedVodSources,
  vodEditingSource,
  vodFormMessage,
  vodFormOpen,
  vodListMessage,
  vodLoading,
  vodRemovingId,
  vodSaving,
} from "../../stores/vodSources";
import { BottomSheet } from "../primitives/BottomSheet";
import { Button } from "../primitives/Button";
import { SkeletonCard } from "../primitives/Skeleton";

const SOURCE_ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

function isValidApiUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (url.protocol === "http:" || url.protocol === "https:")
      && Boolean(url.hostname)
      && !url.username
      && !url.password
      && !url.search
      && !url.hash;
  } catch {
    return false;
  }
}

function isValidOrigin(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (url.protocol === "http:" || url.protocol === "https:")
      && Boolean(url.hostname)
      && !url.username
      && !url.password
      && url.pathname === "/"
      && !url.search
      && !url.hash;
  } catch {
    return false;
  }
}

export function VodSourceSheet() {
  const open = isSheetOpen("vod-sources");
  const editing = vodEditingSource.value;
  const formOpen = vodFormOpen.value;
  const sources = sortedVodSources.value;
  const loading = vodLoading.value;
  const saving = vodSaving.value;
  const removingId = vodRemovingId.value;
  const listMessage = vodListMessage.value;
  const formMessage = vodFormMessage.value;

  const [sourceId, setSourceId] = useState("");
  const [name, setName] = useState("");
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [priority, setPriority] = useState("100");
  const [enabled, setEnabled] = useState(true);
  const [publicSearchEnabled, setPublicSearchEnabled] = useState(false);
  const [publicSearchOrigin, setPublicSearchOrigin] = useState("");

  useEffect(() => {
    if (!formOpen) {
      return;
    }
    if (editing) {
      setSourceId(editing.sourceId);
      setName(editing.name);
      setApiBaseUrl(editing.apiBaseUrl);
      setPriority(String(editing.priority));
      setEnabled(Boolean(editing.enabled));
      setPublicSearchEnabled(Boolean(editing.publicSearchEnabled));
      setPublicSearchOrigin(editing.publicSearchOrigin || "");
    } else {
      setSourceId("");
      setName("");
      setApiBaseUrl("");
      setPriority("100");
      setEnabled(true);
      setPublicSearchEnabled(false);
      setPublicSearchOrigin("");
    }
  }, [formOpen, editing]);

  const handleSubmit = (event: Event) => {
    event.preventDefault();
    const cleanName = name.trim();
    const cleanId = sourceId.trim().toLowerCase();
    const cleanUrl = apiBaseUrl.trim();
    if (!cleanName) {
      setVodFormMessage("请填写来源名称");
      return;
    }
    if (!SOURCE_ID_PATTERN.test(cleanId)) {
      setVodFormMessage("来源 ID 必须以小写字母开头，仅含字母、数字、_ 或 -");
      return;
    }
    if (!isValidApiUrl(cleanUrl)) {
      setVodFormMessage("采集 API 地址仅支持 http/https，且不能包含账号、参数或 # 片段");
      return;
    }
    const priorityValue = Number(priority);
    if (!Number.isSafeInteger(priorityValue) || priorityValue < 0 || priorityValue > 10000) {
      setVodFormMessage("优先级必须是 0 至 10000 的整数");
      return;
    }
    if (publicSearchEnabled && !isValidOrigin(publicSearchOrigin.trim())) {
      setVodFormMessage("公开站点必须是 http/https 源地址，不含路径、参数和账号");
      return;
    }
    void saveVodSource({
      sourceId: cleanId,
      name: cleanName,
      apiBaseUrl: cleanUrl,
      priority: priorityValue,
      enabled,
      publicSearchEnabled,
      publicSearchOrigin: publicSearchEnabled ? publicSearchOrigin.trim() : "",
    });
  };

  return (
    <BottomSheet
      open={open}
      title="VOD 片源管理"
      subtitle="聚合影库线路、启停状态与公开演员搜索"
      onClose={closeVodSourceSheet}
      tall
      class="vod-source-sheet"
    >
      {formOpen ? (
        <form class="vod-form" onSubmit={handleSubmit}>
          <div class="vod-form-head">
            <button
              type="button"
              class="vod-back"
              disabled={saving}
              onClick={cancelVodSourceEditor}
            >
              <ChevronLeft size={17} strokeWidth={1.6} aria-hidden="true" />
              返回片源列表
            </button>
            <span class="badge is-foil">{editing ? "编辑片源" : "新增片源"}</span>
          </div>

          <div class="vod-form-grid">
            <label class="field vod-field-full">
              <span class="field-label">来源名称 · 必填</span>
              <input
                class="input"
                type="text"
                value={name}
                maxLength={120}
                required
                placeholder="例如：电影天堂资源"
                disabled={saving}
                onInput={(event) => setName(event.currentTarget.value)}
              />
            </label>

            <label class="field">
              <span class="field-label">来源 ID</span>
              <input
                class="input"
                type="text"
                value={sourceId}
                maxLength={32}
                required
                readOnly={Boolean(editing)}
                autoCapitalize="none"
                spellcheck={false}
                placeholder="例如 dytt"
                disabled={saving}
                onInput={(event) => setSourceId(event.currentTarget.value.toLowerCase())}
              />
              <small class="field-hint">小写字母开头，仅含字母、数字、下划线与短横线。</small>
            </label>

            <label class="field">
              <span class="field-label">搜索优先级</span>
              <input
                class="input"
                type="number"
                value={priority}
                min={0}
                max={10000}
                step={1}
                required
                disabled={saving}
                onInput={(event) => setPriority(event.currentTarget.value)}
              />
              <small class="field-hint">0–10000，数值越小越靠前。</small>
            </label>

            <label class="field vod-field-full">
              <span class="field-label">采集 API 地址 · 必填</span>
              <input
                class="input"
                type="url"
                value={apiBaseUrl}
                maxLength={2048}
                required
                placeholder="https://example.com/api.php/provide/vod"
                disabled={saving}
                onInput={(event) => setApiBaseUrl(event.currentTarget.value)}
              />
              <small class="field-hint">仅支持 http/https，不含账号、查询参数或 # 片段。</small>
            </label>
          </div>

          <div class="starlight-card is-soft vod-switch-card">
            <div class="switch-row">
              <span class="switch-copy">
                <strong>参与聚合搜索</strong>
                <small>关闭后保留配置，但不再请求该片源。</small>
              </span>
              <button
                type="button"
                class="switch"
                role="switch"
                aria-checked={enabled ? "true" : "false"}
                aria-label="参与聚合搜索"
                disabled={saving}
                onClick={() => setEnabled((value) => !value)}
              />
            </div>
            <hr class="divider" />
            <div class="switch-row">
              <span class="switch-copy">
                <strong>公开站演员搜索补充</strong>
                <small>当 API 搜不到时，从站点页面补充演员相关结果。</small>
              </span>
              <button
                type="button"
                class="switch"
                role="switch"
                aria-checked={publicSearchEnabled ? "true" : "false"}
                aria-label="启用公开站演员搜索补充"
                disabled={saving}
                onClick={() => setPublicSearchEnabled((value) => !value)}
              />
            </div>
          </div>

          {publicSearchEnabled ? (
            <label class="field">
              <span class="field-label">公开站点地址 · 启用时必填</span>
              <input
                class="input"
                type="url"
                value={publicSearchOrigin}
                maxLength={2048}
                required
                placeholder="https://example.com"
                disabled={saving}
                onInput={(event) => setPublicSearchOrigin(event.currentTarget.value)}
              />
              <small class="field-hint">只填站点源地址，不含路径、参数与账号信息。</small>
            </label>
          ) : null}

          <p
            class={`status-banner${formMessage.tone ? ` is-${formMessage.tone}` : ""}`}
            role="status"
            aria-live="polite"
          >
            {formMessage.text || "保存后会立即刷新聚合片源。"}
          </p>

          <div class="vod-form-actions">
            <Button variant="ghost" disabled={saving} onClick={cancelVodSourceEditor}>
              取消
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {editing ? "保存修改" : "新增片源"}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div class="vod-toolbar">
            <p
              class={`vod-list-message${listMessage.tone ? ` is-${listMessage.tone}` : ""}`}
              role="status"
              aria-live="polite"
            >
              {listMessage.text || `共 ${sources.length} 个片源`}
            </p>
            <div class="vod-toolbar-actions">
              <button
                type="button"
                class="icon-btn is-bordered"
                aria-label="刷新片源列表"
                disabled={loading}
                onClick={() => void loadVodSources()}
              >
                {loading ? (
                  <span class="spinner" aria-hidden="true" />
                ) : (
                  <RefreshCw size={17} strokeWidth={1.5} aria-hidden="true" />
                )}
              </button>
              <Button variant="primary" onClick={() => openVodSourceEditor()}>
                <Plus size={17} strokeWidth={1.6} aria-hidden="true" />
                新增片源
              </Button>
            </div>
          </div>

          {loading && sources.length === 0 ? (
            <div class="list-stack" aria-hidden="true">
              <SkeletonCard lines={3} />
              <SkeletonCard lines={3} />
            </div>
          ) : sources.length === 0 ? (
            <div class="empty-state vod-empty">
              <span class="empty-icon" aria-hidden="true">
                <Database size={25} strokeWidth={1.5} />
              </span>
              <strong>还没有采集片源</strong>
              <span>新增第一个 VOD API 片源，星光大厅就能开始聚合搜片。</span>
              <Button variant="ghost" onClick={() => openVodSourceEditor()}>
                新增片源
              </Button>
            </div>
          ) : (
            <div class="vod-source-list">
              {sources.map((source) => {
                const busy = removingId === source.sourceId;
                return (
                  <article key={source.sourceId} class="vod-source-card">
                    <div class="vod-source-head">
                      <span class="vod-source-mark" aria-hidden="true">
                        <Database size={18} strokeWidth={1.5} />
                      </span>
                      <div class="vod-source-title">
                        <strong>{source.name}</strong>
                        <span class="numeric">{source.sourceId}</span>
                      </div>
                      <span class={`badge${source.enabled ? " is-accent" : ""}`}>
                        {source.enabled ? "参与搜索" : "已停用"}
                      </span>
                    </div>
                    <p class="vod-source-url">{source.apiBaseUrl}</p>
                    <div class="vod-source-meta">
                      <span>优先级 {source.priority}</span>
                      {source.publicSearchEnabled ? <span>演员搜索</span> : null}
                      <span>{source.publicSearchOrigin || "仅 API 搜索"}</span>
                    </div>
                    <div class="vod-source-actions">
                      <button
                        type="button"
                        class="btn btn-ghost"
                        disabled={busy || saving}
                        onClick={() => openVodSourceEditor(source)}
                      >
                        <Pencil size={15} strokeWidth={1.5} aria-hidden="true" />
                        编辑
                      </button>
                      <button
                        type="button"
                        class="btn btn-danger"
                        disabled={busy || saving}
                        onClick={() => void removeVodSource(source)}
                      >
                        {busy ? (
                          <span class="spinner" aria-hidden="true" />
                        ) : (
                          <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                        )}
                        {busy ? "删除中…" : "删除"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <p class="vod-note">
            片源配置保存在服务器数据库；修改后所有设备即时生效。公开站搜索只用于结果补充，不会上传你的通行暗号。
          </p>
        </>
      )}
    </BottomSheet>
  );
}
