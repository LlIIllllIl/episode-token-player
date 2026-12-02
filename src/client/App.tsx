import { useEffect } from "preact/hooks";
import { AuthGateView } from "./components/auth/AuthGateView";
import { BootGateView } from "./components/auth/BootGateView";
import { AppShell } from "./components/layout/AppShell";
import { StageBackdropCanvas } from "./components/layout/StageBackdropCanvas";
import { createAsyncSheet, createAsyncView } from "./components/primitives/AsyncView";
import { ErrorBoundary } from "./components/primitives/ErrorBoundary";
import { ToastHost } from "./components/primitives/ToastHost";
import { StageHomeView } from "./components/stage/StageHomeView";
import { announcement, authStatus, boot } from "./stores/auth";
import { ticketPreview } from "./stores/journal";
import { route, syncRouteFromHash } from "./stores/router";
import { isSheetOpen } from "./stores/sheets";
import { confirmState, showToast } from "./stores/ui";
import type { AppRoute } from "./types";

const IdolFeedView = createAsyncView(
  "view-feed",
  () => import("./components/feed/IdolFeedView"),
  "IdolFeedView",
);
const ConcertHallView = createAsyncView(
  "view-concert",
  () => import("./components/concert/ConcertHallView"),
  "ConcertHallView",
);
const LibraryView = createAsyncView(
  "view-library",
  () => import("./components/library/LibraryView"),
  "LibraryView",
);
const PlayerView = createAsyncView(
  "view-player",
  () => import("./components/player/PlayerView"),
  "PlayerView",
);

const MascotChatSheet = createAsyncSheet(
  "sheet-chat",
  () => import("./components/chat/MascotChatSheet"),
  "MascotChatSheet",
);
const TheVaultSheet = createAsyncSheet(
  "sheet-vault",
  () => import("./components/concert/TheVaultSheet"),
  "TheVaultSheet",
);
const EraConsoleSheet = createAsyncSheet(
  "sheet-era-console",
  () => import("./components/layout/EraConsoleSheet"),
  "EraConsoleSheet",
);
const VodSourceSheet = createAsyncSheet(
  "sheet-vod-sources",
  () => import("./components/stage/VodSourceSheet"),
  "VodSourceSheet",
);
const TicketPreviewSheet = createAsyncSheet(
  "sheet-ticket-preview",
  () => import("./components/library/TicketPreviewSheet"),
  "TicketPreviewSheet",
);
const UpdateAnnouncementModal = createAsyncSheet(
  "sheet-announcement",
  () => import("./components/announcement/UpdateAnnouncementModal"),
  "UpdateAnnouncementModal",
);
const AsyncConfirmSheet = createAsyncSheet(
  "sheet-confirm",
  () => import("./components/primitives/ConfirmSheet"),
  "ConfirmSheet",
);

function CurrentRoute() {
  const current = route.value;

  if (current === "feed") {
    return <IdolFeedView />;
  }
  if (current === "concert") {
    return <ConcertHallView />;
  }
  if (current === "library") {
    return <LibraryView />;
  }
  if (current === "play") {
    return <PlayerView />;
  }
  return <StageHomeView />;
}

export function App() {
  useEffect(() => {
    syncRouteFromHash();
    const handleHashChange = () => syncRouteFromHash();
    const handleOffline = () => showToast("网络已断开，恢复后可继续观看", "warn");
    const handleOnline = () => showToast("网络已恢复", "ok");

    window.addEventListener("hashchange", handleHashChange);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    void boot();

    return () => {
      window.removeEventListener("hashchange", handleHashChange);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  const auth = authStatus.value;
  const currentRoute: AppRoute = route.value;

  return (
    <div class="app-shell">
      <StageBackdropCanvas />
      <div class="app-beams" aria-hidden="true">
        <span />
        <span />
      </div>

      <div class={`app-frame${currentRoute === "play" ? " is-broad" : ""}`}>
        <ErrorBoundary>
          {auth === "checking" ? <BootGateView /> : null}
          {auth === "guest" ? <AuthGateView /> : null}
          {auth === "authenticated" ? (
            <AppShell>
              <CurrentRoute />
            </AppShell>
          ) : null}
        </ErrorBoundary>
      </div>

      <EraConsoleSheet active={isSheetOpen("era-console")} />
      <VodSourceSheet active={isSheetOpen("vod-sources")} />
      <TicketPreviewSheet active={Boolean(ticketPreview.value)} />
      <MascotChatSheet active={isSheetOpen("chat")} />
      <TheVaultSheet active={isSheetOpen("vault")} />
      <UpdateAnnouncementModal active={Boolean(announcement.value)} />
      <AsyncConfirmSheet active={confirmState.value.open} />
      <ToastHost />
    </div>
  );
}
