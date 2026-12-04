import type { ComponentType } from "preact";
import { Library, Newspaper, Sparkles } from "lucide-preact";
import { vibrate } from "../../services/haptics";
import { route, setRoute } from "../../stores/router";
import type { AppRoute } from "../../types";
import { LightstickIcon } from "../icons";

export interface NavTabConfig {
  route: AppRoute;
  label: string;
  Icon: ComponentType<{ size?: number; strokeWidth?: number }>;
}

export const NAV_TABS: NavTabConfig[] = [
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

export function navigateToTab(target: AppRoute): void {
  if (target === route.value) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  vibrate("tap");
  setRoute(target);
}
