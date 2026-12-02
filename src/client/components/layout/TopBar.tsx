import { authStatus, logout } from "../../stores/auth";
import { fanPanelOpen } from "../../stores/fan";
import { openSearchPage } from "../../stores/player";
import { route } from "../../stores/router";
import { isMobile } from "../../stores/viewport";
import { BottomSheet } from "../primitives/BottomSheet";
import { FanControlPanel } from "./FanControlPanel";
import { FanControlPopover } from "./FanControlPopover";

export function TopBar() {
  const auth = authStatus.value;
  const mobile = isMobile.value;
  const panelOpen = fanPanelOpen.value;
  if (auth === "checking") {
    return null;
  }

  const closePanel = () => {
    fanPanelOpen.value = false;
  };

  return (
    <>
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
        <button
          type="button"
          class="toolbar-brand"
          aria-haspopup="dialog"
          aria-expanded={panelOpen}
          aria-label="打开应援灯控台"
          onClick={() => {
            fanPanelOpen.value = true;
          }}
        >
          <span class="toolbar-brand-text">ROMANOVA × SANCTUARY</span>
          <span class="toolbar-brand-dot" aria-hidden="true" />
          <span class="toolbar-brand-caret" aria-hidden="true">▾</span>
        </button>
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

      {mobile ? (
        <BottomSheet
          id="fanControlSheet"
          open={panelOpen}
          title="应援灯控台"
          accent="purple"
          onClose={closePanel}
        >
          <FanControlPanel variant="sheet" />
        </BottomSheet>
      ) : (
        <FanControlPopover />
      )}
    </>
  );
}
