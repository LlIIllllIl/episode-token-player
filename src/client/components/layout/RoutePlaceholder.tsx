import type { ComponentType } from "preact";
import { ArrowLeft } from "lucide-preact";
import { setRoute } from "../../stores/router";
import { StarlightMark } from "../icons";
import { Button } from "../primitives/Button";
import { SkeletonCard } from "../primitives/Skeleton";

export function RoutePlaceholder({
  eyebrow,
  title,
  note,
  Icon,
  immersive = false,
}: {
  eyebrow: string;
  title: string;
  note: string;
  Icon?: ComponentType<{ size?: number; strokeWidth?: number }>;
  immersive?: boolean;
}) {
  return (
    <div class="view-container placeholder-view">
      <section class="starlight-card placeholder-stage">
        <div class="placeholder-emblem">
          {Icon ? <Icon size={26} strokeWidth={1.5} /> : <StarlightMark size={28} />}
        </div>
        <p class="eyebrow">{eyebrow}</p>
        <h1 class="type-title-lg">{title}</h1>
        <p class="type-caption">{note}</p>
        {immersive ? (
          <Button variant="ghost" onClick={() => setRoute("stage")}>
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
            返回星光大厅
          </Button>
        ) : null}
      </section>
      <div class="list-stack" aria-hidden="true">
        <SkeletonCard lines={2} />
        <SkeletonCard lines={3} />
      </div>
    </div>
  );
}
