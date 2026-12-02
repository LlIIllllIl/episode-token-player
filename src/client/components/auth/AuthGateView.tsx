import { useId, useState } from "preact/hooks";
import { ChevronDown, Eye, EyeOff, Lock } from "lucide-preact";
import { DEFAULT_IDOLS } from "../../config/idols";
import { vibrate } from "../../services/haptics";
import { sound } from "../../services/soundEngine";
import { login, loginMessage, loginSubmitting } from "../../stores/auth";
import { eraDefinition } from "../../stores/era";
import { idols } from "../../stores/idols";
import { token } from "../../stores/session";
import { openSheet } from "../../stores/sheets";
import { dispatchBurst } from "../../stores/ui";
import { StarlightMark } from "../icons";
import { Button } from "../primitives/Button";

export function AuthGateView() {
  const [tokenInput, setTokenInput] = useState(() => token.value || "");
  const [revealed, setRevealed] = useState(false);
  const inputId = useId();
  const messageId = useId();
  const message = loginMessage.value;
  const submitting = loginSubmitting.value;
  const currentEra = eraDefinition.value;
  const enabled = idols.value.filter((idol) => idol.enabled);
  const mascots = (enabled.length > 0 ? enabled : DEFAULT_IDOLS).slice(0, 2);

  const handleSubmit = (event: Event) => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    void login(tokenInput).then((ok) => {
      if (ok) {
        vibrate("success");
        sound.ticket();
        dispatchBurst("ticket");
      } else {
        vibrate("warn");
        sound.error();
      }
    });
  };

  return (
    <div class="auth-gate">
      <div class="auth-gate-inner">
        <button
          type="button"
          class="brand-switch auth-brand"
          aria-haspopup="dialog"
          aria-label={`选择时代主题，当前为${currentEra.name}`}
          onClick={() => openSheet("era-console")}
        >
          <StarlightMark size={19} class="brand-mark" />
          <span class="brand-copy">
            <span class="brand-eyebrow">{currentEra.englishName}</span>
            <span class="brand-name">星光入场</span>
          </span>
          <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>

        <header class="auth-hero">
          <p class="eyebrow auth-date">· 0917 × 0327 ·</p>
          <h1 class="type-hero auth-title">STARLIGHT SANCTUARY</h1>
          <p class="auth-subtitle">發發的放映室</p>
          <p class="auth-tagline">两束聚光灯，为同一个人亮起。</p>
        </header>

        <div class="auth-mascots" role="group" aria-label="双宝吉祥物">
          {mascots.map((idol) => (
            <figure
              key={idol.id}
              class="auth-mascot"
              style={{ "--idol-glow": idol.theme.accentColor } as Record<string, string>}
            >
              <span class="mascot-medallion is-idle">
                <img
                  src={idol.mascotAvatarUrl}
                  alt={`${idol.mascotName}徽章`}
                  loading="eager"
                  decoding="async"
                  draggable={false}
                />
              </span>
              <figcaption>
                <strong>{idol.mascotName}</strong>
                <span>{idol.theme.eraName}</span>
              </figcaption>
            </figure>
          ))}
        </div>

        <form class="starlight-card auth-pass" onSubmit={handleSubmit}>
          <div class="auth-pass-head">
            <span class="auth-pass-label">BACKSTAGE PASS</span>
            <span class="badge is-foil">黎明换来什么</span>
          </div>

          <label class="field" for={inputId}>
            <span class="field-label">通行暗号</span>
            <span class="input-wrap">
              <Lock size={17} strokeWidth={1.5} class="input-icon" aria-hidden="true" />
              <input
                {...(revealed ? { type: "text" as const } : { type: "password" as const })}
                id={inputId}
                class="input"
                value={tokenInput}
                autoComplete="off"
                autoCapitalize="none"
                spellcheck={false}
                enterKeyHint="go"
                placeholder="请输入通行暗号"
                aria-describedby={messageId}
                disabled={submitting}
                onInput={(event) => setTokenInput(event.currentTarget.value)}
              />
              <button
                type="button"
                class="icon-btn input-action"
                aria-label={revealed ? "隐藏暗号" : "显示暗号"}
                aria-pressed={revealed ? "true" : "false"}
                disabled={submitting}
                onClick={() => setRevealed((value) => !value)}
              >
                {revealed ? (
                  <EyeOff size={18} strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Eye size={18} strokeWidth={1.5} aria-hidden="true" />
                )}
              </button>
            </span>
          </label>

          <Button
            type="submit"
            variant="foil"
            block
            loading={submitting}
            class="auth-submit"
          >
            {submitting ? "正在检票…" : "检票入场 · ENTER"}
          </Button>

          <p
            id={messageId}
            class={`auth-message${message.text ? ` is-${message.tone || "ok"}` : ""}`}
            role="status"
            aria-live="polite"
          >
            {message.text || "私密通行 · 暗号只在本机与服务器之间传递"}
          </p>
        </form>

        <p class="auth-footer">
          STARLIGHT SANCTUARY · PRIVATE SCREENING ROOM
        </p>
      </div>
    </div>
  );
}
