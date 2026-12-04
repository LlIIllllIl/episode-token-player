import { route } from "../../stores/router";
import { NAV_TABS, navigateToTab } from "./navTabs";

export function BottomTabBar() {
  const current = route.value;

  return (
    <nav class="tabbar" aria-label="主导航">
      {NAV_TABS.map(({ route: target, label, Icon }) => {
        const active = current === target;
        return (
          <button
            key={target}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => navigateToTab(target)}
          >
            <span class="tab-icon" aria-hidden="true">
              <Icon size={22} strokeWidth={1.5} />
              <span class="tab-glow" />
            </span>
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
