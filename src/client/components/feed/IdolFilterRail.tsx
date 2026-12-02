import { Sparkles } from "lucide-preact";
import { activeIdolId, enabledIdols } from "../../stores/idols";
import { setFeedIdolFilter } from "../../stores/feed";
import { ImageWithFallback } from "../primitives/ImageWithFallback";

export function IdolFilterRail() {
  const idols = enabledIdols.value;
  const active = activeIdolId.value;

  return (
    <div class="feed-idol-rail" role="group" aria-label="按偶像筛选动态">
      <button
        type="button"
        class={`feed-idol-chip is-all${active === "all" ? " is-active" : ""}`}
        aria-pressed={active === "all" ? "true" : "false"}
        onClick={() => setFeedIdolFilter("all")}
      >
        <span class="feed-idol-avatar is-all" aria-hidden="true">
          <Sparkles size={17} strokeWidth={1.5} />
        </span>
        <span>全部</span>
      </button>
      {idols.map((idol) => {
        const selected = active === idol.id;
        return (
          <button
            key={idol.id}
            type="button"
            class={`feed-idol-chip${selected ? " is-active" : ""}`}
            style={{ "--idol-accent": idol.theme.accentColor } as Record<string, string>}
            aria-pressed={selected ? "true" : "false"}
            onClick={() => setFeedIdolFilter(idol.id)}
          >
            <span class="feed-idol-avatar" aria-hidden="true">
              <ImageWithFallback
                src={idol.mascotAvatarUrl}
                alt=""
                fallbackLabel={idol.name}
                width={34}
                height={34}
              />
            </span>
            <span class="feed-idol-name">{idol.name}</span>
            <small>{idol.theme.badgeText}</small>
          </button>
        );
      })}
    </div>
  );
}
