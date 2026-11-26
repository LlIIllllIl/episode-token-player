import { authStatus, logout } from "../../stores/auth";
import { openSearchPage } from "../../stores/player";
import { route } from "../../stores/router";

export function TopBar() {
  const auth = authStatus.value;
  if (auth === "checking") {
    return null;
  }

  return (
    <nav class="global-actions" aria-label="全局操作">
      {auth === "authenticated" && route.value === "play" ? (
        <button
          type="button"
          class="btn btn-ghost toolbar-button toolbar-back"
          onClick={() => openSearchPage()}
        >
          ← 返回
        </button>
      ) : null}
      <span class="toolbar-brand" aria-hidden="true">ROMANOVA × SANCTUARY</span>
      {auth === "authenticated" ? (
        <button
          type="button"
          class="btn btn-ghost toolbar-button toolbar-logout"
          onClick={logout}
        >
          退出
        </button>
      ) : null}
    </nav>
  );
}
