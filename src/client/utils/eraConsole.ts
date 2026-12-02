import type { AuthStatus } from "../types";

export interface EraConsoleCapabilities {
  canManageSources: boolean;
  canConfigureIdols: boolean;
  canLogout: boolean;
  showGuestHint: boolean;
}

/** 游客只保留 Era/偏好设置；管理入口与退出按钮仅登录态可见。 */
export function eraConsoleCapabilities(status: AuthStatus): EraConsoleCapabilities {
  const authenticated = status === "authenticated";
  return {
    canManageSources: authenticated,
    canConfigureIdols: authenticated,
    canLogout: authenticated,
    showGuestHint: !authenticated,
  };
}
