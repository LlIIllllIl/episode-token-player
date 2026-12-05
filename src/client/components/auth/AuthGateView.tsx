import { useId, useState } from "preact/hooks";
import { ChevronDown, Lock } from "lucide-preact";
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
  const inputId = useId();
  const hintId = useId();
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
          aria-label={`切换时代主题，当前：${currentEra.name}`}
          onClick={() => openSheet("era-console")}
        >
          <StarlightMark size={19} class="brand-mark" />
          <span class="brand-name">{currentEra.name}</span>
          <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>

        <header class="auth-hero">
          <p class="eyebrow auth-eyebrow">STARLIGHT SANCTUARY</p>
          <h1 class="type-hero auth-title">發發的放映室</h1>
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
                  alt=""
                  loading="eager"
                  decoding="async"
                  draggable={false}
                />
              </span>
              <figcaption>
                <strong>{idol.mascotName}</strong>
                {idol.theme.eraName ? (
                  <span class="auth-mascot-era">{idol.theme.eraName}</span>
                ) : null}
              </figcaption>
            </figure>
          ))}
        </div>

        <form class="starlight-card auth-pass" onSubmit={handleSubmit}>
          <div class="field">
            <div class="auth-field-head">
              <label class="field-label" for={inputId}>通行暗号</label>
              <span id={hintId} class="badge is-foil" title="暗号提示">
                黎明换来什么
              </span>
            </div>
            <span class="input-wrap">
              <Lock size={17} strokeWidth={1.5} class="input-icon" aria-hidden="true" />
              <input
                type="text"
                id={inputId}
                class="input"
                value={tokenInput}
                autoComplete="off"
                autoCapitalize="none"
                spellcheck={false}
                enterKeyHint="go"
                placeholder="输入通行暗号"
                aria-describedby={message.text ? `${hintId} ${messageId}` : hintId}
                disabled={submitting}
                onInput={(event) => setTokenInput(event.currentTarget.value)}
              />
            </span>
          </div>

          <div class="auth-actions">
            <Button
              type="submit"
              variant="foil"
              block
              loading={submitting}
              class="auth-submit"
            >
              {submitting ? "正在检票…" : "检票入场"}
            </Button>

            <p
              id={messageId}
              class={`auth-message${message.text ? ` is-${message.tone || "ok"}` : ""}`}
              role="status"
              aria-live="polite"
            >
              {message.text}
            </p>
          </div>
        </form>

        <p class="eyebrow auth-footer">
          SANCTUARY · PRIVATE SCREENING ROOM
        </p>
      </div>
    </div>
  );
}
