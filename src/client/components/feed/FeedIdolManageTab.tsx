import { useId, useState } from "preact/hooks";
import { Pencil, Plus, Trash2 } from "lucide-preact";
import { deleteIdol, findIdol, idols, saveIdol } from "../../stores/idols";
import { confirmAction } from "../../stores/ui";
import { Button } from "../primitives/Button";
import type { IdolProfile, IdolProfileInput, SocialAccounts } from "../../types";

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

export function FeedIdolManageTab() {
  const allIdols = idols.value;
  const slogansHintId = useId();
  const socialHintId = useId();
  const [editingId, setEditingId] = useState("");
  const [idolForm, setIdolForm] = useState<IdolFormState>(EMPTY_IDOL_FORM);
  const [idolBusy, setIdolBusy] = useState(false);
  const [idolMessage, setIdolMessage] = useState("");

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
      setIdolMessage(editingId ? "偶像资料已更新" : "新偶像已添加");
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
      setIdolMessage("已移除");
    } catch (error) {
      setIdolMessage(error instanceof Error ? error.message : "删除偶像失败");
    }
  };

  return (
    <div class="feed-manage-idols">
      <ul class="feed-idol-manage-list">
        {allIdols.map((idol) => (
          <li key={idol.id} class={idol.enabled ? "" : "is-disabled"}>
            <span class="feed-idol-dot" style={{ background: idol.theme.accentColor }} aria-hidden="true" />
            <div class="feed-idol-manage-copy">
              <strong>{idol.name}</strong>
              <small>{[idol.englishName || idol.id, idol.birthday].filter(Boolean).join(" · ")}</small>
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
            <button type="button" class="section-link" onClick={resetIdolForm}>取消</button>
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
            <span class="field-label">偶像 ID</span>
            <input class="input" value={idolForm.id} maxLength={48} placeholder="可选，小写字母或数字" disabled={Boolean(editingId)} onInput={(event) => setIdolForm({ ...idolForm, id: (event.currentTarget as HTMLInputElement).value })} />
          </label>
          <label class="field">
            <span class="field-label">生日</span>
            <input class="input" value={idolForm.birthday} maxLength={5} placeholder="MM-DD，如 09-17" onInput={(event) => setIdolForm({ ...idolForm, birthday: (event.currentTarget as HTMLInputElement).value })} />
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
          <span class="field-label">吉祥物头像</span>
          <input class="input" value={idolForm.mascotAvatarUrl} maxLength={500} placeholder="可选，/assets/... 或 https://..." onInput={(event) => setIdolForm({ ...idolForm, mascotAvatarUrl: (event.currentTarget as HTMLInputElement).value })} />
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
            <span class="field-label">下次巡演</span>
            <input class="input" value={idolForm.nextEventLabel} maxLength={120} onInput={(event) => setIdolForm({ ...idolForm, nextEventLabel: (event.currentTarget as HTMLInputElement).value })} />
          </label>
          <label class="field">
            <span class="field-label">巡演日期</span>
            <input class="input" value={idolForm.nextEventDate} maxLength={10} placeholder="YYYY-MM-DD 或 MM-DD" onInput={(event) => setIdolForm({ ...idolForm, nextEventDate: (event.currentTarget as HTMLInputElement).value })} />
          </label>
        </div>
        <label class="field">
          <span class="field-label">应援口号</span>
          <textarea
            class="textarea feed-manage-textarea-sm"
            value={idolForm.slogansText}
            placeholder="每行一条，最多 8 条"
            aria-describedby={slogansHintId}
            onInput={(event) => setIdolForm({ ...idolForm, slogansText: (event.currentTarget as HTMLTextAreaElement).value })}
          />
          <span id={slogansHintId} class="visually-hidden">每行输入一条应援口号，最多 8 条</span>
        </label>
        <label class="field">
          <span class="field-label">社交账号</span>
          <textarea
            class="textarea feed-manage-textarea-sm"
            value={idolForm.socialText}
            placeholder="weibo|@账号|https://...（每行一条）"
            aria-describedby={socialHintId}
            onInput={(event) => setIdolForm({ ...idolForm, socialText: (event.currentTarget as HTMLTextAreaElement).value })}
          />
          <span id={socialHintId} class="visually-hidden">每行格式为 平台|账号|链接，支持 instagram、x、weibo、youtube、bilibili</span>
        </label>
        <label class="feed-checkbox-row">
          <input
            type="checkbox"
            checked={idolForm.enabled}
            onChange={(event) => setIdolForm({ ...idolForm, enabled: (event.currentTarget as HTMLInputElement).checked })}
          />
          <span>启用这位偶像</span>
        </label>
        {idolMessage ? <p class="feed-manage-message" role="status">{idolMessage}</p> : null}
        <Button type="submit" variant="primary" block loading={idolBusy}>
          {editingId
            ? <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
            : <Plus size={16} strokeWidth={1.5} aria-hidden="true" />}
          {editingId ? "保存偶像资料" : "添加新偶像"}
        </Button>
      </form>
    </div>
  );
}
