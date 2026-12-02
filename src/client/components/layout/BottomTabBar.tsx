import type { ComponentType } from "preact";
import { Library, Newspaper, Sparkles } from "lucide-preact";
import { vibrate } from "../../services/haptics";
import { route, setRoute } from "../../stores/router";
import type { AppRoute } from "../../types";
import { LightstickIcon } from "../icons";

interface TabConfig {
  route: AppRoute;
  label: string;
  Icon: ComponentType<{ size?: number; strokeWidth?: number }>;
}

const TABS: TabConfig[] = [
  { route: "stage", label: "星光厅", Icon: Sparkles },
  { route: "feed", label: "动态流", Icon: Newspaper },
  {
    route: "concert",
    label: "企划馆",
    Icon: ({ size, strokeWidth }) => (
      <LightstickIcon size={size} strokeWidth={strokeWidth} />
    ),
  },
  { route: "library", label: "片单", Icon: Library },
];

export function BottomTabBar() {
  const current = route.value;

  return (
    <nav class="tabbar" aria-label="主导航">
      {TABS.map(({ route: target, label, Icon }) => {
        const active = current === target;
        return (
          <button
            key={target}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => {
              if (target === current) {
                window.scrollTo({ top: 0, behavior: "smooth" });
                return;
              }
              vibrate("tap");
              setRoute(target);
            }}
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
