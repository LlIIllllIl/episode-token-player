import { useState } from "preact/hooks";
import { token } from "../../stores/api";
import { login, loginMessage, loginSubmitting } from "../../stores/auth";

export function LoginView() {
  const [tokenInput, setTokenInput] = useState(() => token.value || "");
  const message = loginMessage.value;
  const submitting = loginSubmitting.value;

  const handleSubmit = (event: Event) => {
    event.preventDefault();
    void login(tokenInput);
  };

  return (
    <main class="search-page">
      <form class="card auth-card" onSubmit={handleSubmit}>
        <span class="card-sticker" aria-hidden="true">0917 × 0327</span>
        <label for="tokenInput">黎明换来什么</label>
        <div class="token-row">
          <input
            id="tokenInput"
            type="text"
            class="field-input"
            autoComplete="off"
            enterKeyHint="go"
            placeholder="请输入暗号"
            value={tokenInput}
            onInput={(event) => setTokenInput(event.currentTarget.value)}
            disabled={submitting}
          />
          <button
            type="submit"
            class="btn btn-primary token-submit-btn"
            disabled={submitting}
          >
            {submitting ? "验证中…" : "进入"}
          </button>
        </div>
        <p
          class="status-banner"
          data-type={message.tone || undefined}
          role="status"
          aria-live="polite"
        >
          {message.text}
        </p>
      </form>
    </main>
  );
}
