import type { ComponentChildren } from "preact";
import { route } from "../../stores/router";
import { BottomTabBar } from "./BottomTabBar";
import { FloatingCompanionOrb } from "./FloatingCompanionOrb";
import { TopBar } from "./TopBar";

export function AppShell({ children }: { children: ComponentChildren }) {
  const currentRoute = route.value;
  const immersive = currentRoute === "play";

  return (
    <>
      <a class="skip-link" href="#main-content">跳至主要内容</a>
      {immersive ? null : <TopBar />}
      <main
        id="main-content"
        class={`app-main${immersive ? " is-immersive" : ""}`}
        tabindex={-1}
      >
        <div class="view-swap" key={currentRoute}>
          {children}
        </div>
      </main>
      {immersive ? null : <BottomTabBar />}
      {immersive ? null : <FloatingCompanionOrb />}
    </>
  );
}
