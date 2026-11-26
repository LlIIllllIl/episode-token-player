import { useEffect, useState } from "preact/hooks";
import {
  cancelVodSourceEditor,
  closeVodSourceSheet,
  loadVodSources,
  openVodSourceEditor,
  removeVodSource,
  saveVodSource,
  sortedVodSources,
  vodEditingSource,
  vodFormMessage,
  vodFormOpen,
  vodListMessage,
  vodLoading,
  vodRemovingId,
  vodSaving,
  vodSheetOpen,
} from "../../stores/vodSources";
import { BottomSheet } from "../primitives/BottomSheet";
import { CollectionSkeletonList } from "../primitives/Skeleton";

function validateSourceUrl(input: HTMLInputElement, originOnly = false): void {
  let valid = false;
  try {
    const url = new URL(input.value.trim());
    valid = ["http:", "https:"].includes(url.protocol) && Boolean(url.hostname)
      && !url.username && !url.password && !url.search && !url.hash
      && (!originOnly || url.pathname === "/");
  } catch { /* 交由原生表单显示校验提示。 */ }
  input.setCustomValidity(valid ? "" : originOnly
    ? "请输入不含路径、账号、参数和片段的 http/https 站点地址"
    : "请输入不含账号、查询参数和片段的 http/https API 地址");
}

export function VodSourceSheet() {
  const open = vodSheetOpen.value;
  const editing = vodEditingSource.value;
  const formOpen = vodFormOpen.value;
  const loading = vodLoading.value;
  const saving = vodSaving.value;
  const removingId = vodRemovingId.value;
  const listMessage = vodListMessage.value;
  const formMessage = vodFormMessage.value;
  const sources = sortedVodSources();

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
    void saveVodSource({
      sourceId,
      name,
      apiBaseUrl,
      priority: Number(priority),
      enabled,
      publicSearchEnabled,
      publicSearchOrigin,
    });
  };

  return (
    <BottomSheet
      id="vodSourceSheet"
      open={open}
      title="采集片源"
      accent="green"
      size="lg"
      onClose={closeVodSourceSheet}
    >
      {formOpen ? (
        <form class="vod-source-form" onSubmit={handleSubmit}>
          <div class="vod-source-form-head">
            <h3>{editing ? `编辑 ${editing.name}` : "新增片源"}</h3>
            <button
              type="button"
              class="btn btn-ghost btn-compact"
              disabled={saving}
              onClick={cancelVodSourceEditor}
            >
              返回列表
            </button>
          </div>

          <div class="vod-source-field-grid">
            <label class="vod-source-field">
              <span>来源名称</span>
              <input
                type="text"
                class="field-input"
                placeholder="例如：电影天堂资源"
                value={name}
                required
                maxLength={120}
                pattern={".*\\S.*"}
                title="请输入 1–120 个字符的来源名称"
                aria-describedby="vod-name-hint"
                onInput={(event) => setName(event.currentTarget.value)}
                disabled={saving}
              />
              <small id="vod-name-hint">必填，最多 120 个字符。</small>
            </label>

            <label class="vod-source-field">
              <span>来源 ID</span>
              <input
                type="text"
                class="field-input"
                placeholder="如 dytt 或 lzi"
                value={sourceId}
                required
                maxLength={32}
                pattern={"[a-z][a-z0-9_\\-]{0,31}"}
                title="以小写字母开头，仅含小写字母、数字、下划线或短横线，最多 32 个字符"
                aria-describedby="vod-id-hint"
                readOnly={Boolean(editing)}
                onInput={(event) => setSourceId(event.currentTarget.value)}
                disabled={saving}
              />
              <small id="vod-id-hint">小写字母开头，支持数字、_ 和 -，最多 32 个字符。</small>
            </label>

            <label class="vod-source-field vod-source-field-wide">
              <span>采集 API 地址</span>
              <input
                type="url"
                class="field-input"
                placeholder="https://example.com/api.php/provide/vod"
                value={apiBaseUrl}
                required
                maxLength={2048}
                aria-describedby="vod-api-hint"
                onInput={(event) => {
                  validateSourceUrl(event.currentTarget);
                  setApiBaseUrl(event.currentTarget.value);
                }}
                disabled={saving}
              />
              <small id="vod-api-hint">必填，仅支持 http/https；不含账号、查询参数或 # 片段。</small>
            </label>

            <label class="vod-source-field">
              <span>搜索优先级</span>
              <input
                type="number"
                class="field-input"
                value={priority}
                required
                min={0}
                max={10000}
                step={1}
                aria-describedby="vod-priority-hint"
                onInput={(event) => setPriority(event.currentTarget.value)}
                disabled={saving}
              />
              <small id="vod-priority-hint">必填，0–10000 的整数，越小越优先。</small>
            </label>

            <div class="vod-source-field">
              <span>状态</span>
              <label class="vod-source-check">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(event) => setEnabled(event.currentTarget.checked)}
                  disabled={saving}
                />
                <span>参与搜索</span>
              </label>
            </div>
          </div>

          <fieldset class="vod-source-fieldset">
            <legend>公开站搜索</legend>
            <label class="vod-source-check">
              <input
                type="checkbox"
                checked={publicSearchEnabled}
                onChange={(event) => setPublicSearchEnabled(event.currentTarget.checked)}
                disabled={saving}
              />
              <span>启用演员搜索补充</span>
            </label>
            {publicSearchEnabled ? (
              <label class="vod-source-field">
                <span>公开站点</span>
                <input
                  type="url"
                  class="field-input"
                  placeholder="https://example.com"
                  value={publicSearchOrigin}
                  required={publicSearchEnabled}
                  maxLength={2048}
                  aria-describedby="vod-public-hint"
                  onInput={(event) => {
                    validateSourceUrl(event.currentTarget, true);
                    setPublicSearchOrigin(event.currentTarget.value);
                  }}
                  disabled={saving}
                />
                <small id="vod-public-hint">启用时必填，仅填写 http/https 站点地址，不含路径和参数。</small>
              </label>
            ) : null}
          </fieldset>

          {formMessage.text ? (
            <p
              class="status-banner"
              data-type={formMessage.tone || undefined}
              role="status"
            >
              {formMessage.text}
            </p>
          ) : null}

          <div class="vod-source-form-actions">
            <button
              type="button"
              class="btn btn-ghost"
              disabled={saving}
              onClick={cancelVodSourceEditor}
            >
              取消
            </button>
            <button type="submit" class="btn btn-primary" disabled={saving}>
              {saving ? "保存中…" : "保存片源"}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div class="vod-source-toolbar">
            <span
              class="collection-message"
              data-type={listMessage.tone || undefined}
            >
              {listMessage.text || `共 ${sources.length} 个片源`}
            </span>
            <div class="collection-actions">
              <button
                type="button"
                class="btn btn-ghost btn-compact"
                disabled={loading}
                onClick={() => void loadVodSources()}
              >
                刷新
              </button>
              <button
                type="button"
                class="btn btn-primary btn-compact"
                onClick={() => openVodSourceEditor()}
              >
                新增
              </button>
            </div>
          </div>

          {loading && sources.length === 0 ? (
            <CollectionSkeletonList />
          ) : sources.length === 0 ? (
            <div class="collection-empty">暂无采集片源</div>
          ) : (
            <div class="vod-source-list">
              {sources.map((source) => {
                const busy = removingId === source.sourceId;
                return (
                  <article key={source.sourceId} class="vod-source-item">
                    <div class="vod-source-item-body">
                      <div class="vod-source-item-heading">
                        <strong>{source.name}</strong>
                        <span class="vod-source-item-id">{source.sourceId}</span>
                      </div>
                      <p class="vod-source-item-meta">{`直连 · 优先级 ${source.priority}`}</p>
                      <span class="vod-source-item-url">{source.apiBaseUrl}</span>
                      <div class="vod-source-item-tags">
                        <span class={`vod-source-tag${source.enabled ? " is-enabled" : ""}`}>
                          {source.enabled ? "参与搜索" : "已停用"}
                        </span>
                        {source.publicSearchEnabled ? (
                          <span class="vod-source-tag">演员搜索</span>
                        ) : null}
                      </div>
                    </div>
                    <div class="vod-source-item-actions">
                      <button
                        type="button"
                        class="btn btn-ghost btn-compact"
                        disabled={busy}
                        onClick={() => openVodSourceEditor(source)}
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        class="btn btn-danger btn-compact"
                        disabled={busy}
                        onClick={() => void removeVodSource(source)}
                      >
                        {busy ? "删除中…" : "删除"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </BottomSheet>
  );
}
