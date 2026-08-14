export function createAuthTemplate() {
  return `
    <section id="loginPanel" class="card auth-card">
      <div class="card-sticker card-sticker-pink" aria-hidden="true">ADMIT TWO</div>
      <label for="tokenInput">黎明换来什么</label>
      <div class="token-row">
        <input
          id="tokenInput"
          type="text"
          autocomplete="off"
          placeholder="报暗号！"
        />
        <button id="loginButton" type="button">进入</button>
      </div>
      <p id="loginMessage" class="message" role="status" aria-live="polite"></p>
    </section>
  `;
}
