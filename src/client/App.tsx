import { AmbientCanvas } from "./components/layout/AmbientCanvas";
import { useEffect } from "preact/hooks";
import { UpdateAnnouncementModal } from "./components/announcement/UpdateAnnouncementModal";
import { LoginView } from "./components/auth/LoginView";
import { MascotChatSheet } from "./components/chat/MascotChatSheet";
import { HeroStage } from "./components/layout/HeroStage";
import { TicketPunchToast } from "./components/layout/TicketPunchToast";
import { TopBar } from "./components/layout/TopBar";
import { LibrarySheet } from "./components/library/LibrarySheet";
import { TicketPreviewSheet } from "./components/library/TicketPreviewSheet";
import { PlayerView } from "./components/player/PlayerView";
import { ConfirmSheet } from "./components/primitives/ConfirmSheet";
import { ErrorBoundary } from "./components/primitives/ErrorBoundary";
import { ToastHost } from "./components/primitives/ToastHost";
import { SearchView } from "./components/search/SearchView";
import { VodSourceSheet } from "./components/vod/VodSourceSheet";
import { token } from "./stores/api";
import { authStatus, boot } from "./stores/auth";
import {
  cancelPlaybackTasks,
  mountPlayerDocumentTitle,
  routeToCurrentHash,
  savePlaybackProgress,
} from "./stores/player";
import { scheduleMidnightTip } from "./stores/fan";
import { route } from "./stores/router";
import { showToast } from "./stores/toast";
import { bindViewportListeners } from "./stores/viewport";

export function App() {
  useEffect(mountPlayerDocumentTitle, []);

  useEffect(() => {
    const unbindViewport = bindViewportListeners();

    const handleHashChange = () => {
      if (!token.value) {
        return;
      }
      routeToCurrentHash({ updateHash: false });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        void savePlaybackProgress({ force: true, keepalive: true });
      }
    };

    const handlePageHide = () => {
      void savePlaybackProgress({ force: true, keepalive: true });
      void cancelPlaybackTasks({ save: false });
    };

    const handleOffline = () => {
      showToast("网络已断开，恢复后可继续观看", "warn");
    };

    const handleOnline = () => {
      showToast("网络已恢复", "ok");
    };

    window.addEventListener("hashchange", handleHashChange);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    void boot();
    scheduleMidnightTip();

    return () => {
      unbindViewport();
      window.removeEventListener("hashchange", handleHashChange);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  const auth = authStatus.value;
  const activeRoute = route.value;

  return (
    <div class={`shell${auth === "authenticated" && activeRoute === "play" ? " is-player-route" : ""}`}>
      <AmbientCanvas />
      <div class="ambient-doodles" aria-hidden="true">
        <span class="ambient-star ambient-star-one">✦</span>
        <span class="ambient-star ambient-star-two">✧</span>
        <span class="ambient-heart">♥</span>
        <span class="ambient-squiggle" />
      </div>
      <div class="scene-rails" aria-hidden="true">
        <span class="scene-rail scene-rail-pink" />
        <span class="scene-rail scene-rail-purple" />
      </div>

      <ErrorBoundary>
        <TopBar />

        {auth === "checking" ? (
          <main class="search-page">
            <section class="card auth-card" aria-busy="true">
              <span class="card-sticker" aria-hidden="true">SANCTUARY</span>
              <p class="status-banner" role="status" aria-live="polite">
                正在验证暗号…
              </p>
            </section>
          </main>
        ) : null}

        {auth === "guest" ? (
          <>
            <HeroStage title="SANCTUARY" />
            <LoginView />
          </>
        ) : null}

        {auth === "authenticated" ? (
          <>
            {activeRoute === "search" ? (
              <>
                <HeroStage title="忙忙碌碌寻宝藏" />
                <SearchView />
              </>
            ) : (
              <PlayerView />
            )}
            <LibrarySheet />
            {/* 票根预览必须晚于 LibrarySheet 渲染，关闭时只收起自己。 */}
            <TicketPreviewSheet />
            <VodSourceSheet />
            <MascotChatSheet />
            <UpdateAnnouncementModal />
          </>
        ) : null}
      </ErrorBoundary>

      <ConfirmSheet />
      <TicketPunchToast />
      <ToastHost />
    </div>
  );
}
