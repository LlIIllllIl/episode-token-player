import { Crown, Sparkles, Star } from "lucide-preact";
import { FoilCard } from "../primitives/FoilCard";
import type { GachaCardDefinition } from "../../types";

export interface PhotocardArtworkProps {
  card: GachaCardDefinition;
  size?: "mini" | "full";
  count?: number;
  flipped?: boolean;
  interactive?: boolean;
  onClick?: () => void;
}

function rarityLabel(rarity: GachaCardDefinition["rarity"]): string {
  if (rarity === "hidden") {
    return "SSR · 隐藏款";
  }
  if (rarity === "foil") {
    return "SR · 镭射闪卡";
  }
  return "R · 常规款";
}

function rarityShort(rarity: GachaCardDefinition["rarity"]): string {
  if (rarity === "hidden") {
    return "SSR";
  }
  if (rarity === "foil") {
    return "SR";
  }
  return "R";
}

function CardVisual({ card, size }: { card: GachaCardDefinition; size: "mini" | "full" }) {
  const showSulong = card.idolTag === "sulong" || card.idolTag === "duo";
  const showPangbao = card.idolTag === "pangbao" || card.idolTag === "duo";
  const isDuo = card.idolTag === "duo";

  return (
    <div
      class={`pcard-face is-${card.rarity} is-${size}${isDuo ? " is-duo" : ""}`}
      style={{
        "--card-a": card.accentA,
        "--card-b": card.accentB,
      } as Record<string, string>}
    >
      <span class="pcard-holo-layer" aria-hidden="true" />
      <span class="pcard-pattern" aria-hidden="true" />

      <header class="pcard-head">
        <span class="pcard-serial numeric">{card.seriesCode}</span>
        <span class={`pcard-rarity is-${card.rarity}`}>
          {card.rarity === "hidden" ? (
            <Crown size={size === "mini" ? 9 : 12} strokeWidth={2} aria-hidden="true" />
          ) : card.rarity === "foil" ? (
            <Sparkles size={size === "mini" ? 9 : 12} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Star size={size === "mini" ? 9 : 11} strokeWidth={2} aria-hidden="true" />
          )}
          <span>{size === "mini" ? rarityShort(card.rarity) : rarityLabel(card.rarity)}</span>
        </span>
      </header>

      <div class="pcard-stage" aria-hidden="true">
        <span class="pcard-ring" />
        <div class={`pcard-mascots${isDuo ? " is-duo" : ""}`}>
          {showSulong ? (
            <img
              class="mascot-acrylic-cutout pcard-mascot"
              src="/assets/img/decor/sulong-mascot-v3.webp"
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
            />
          ) : null}
          {showPangbao ? (
            <img
              class="mascot-acrylic-cutout pcard-mascot"
              src="/assets/img/decor/pangbao-mascot-v4.webp"
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
            />
          ) : null}
        </div>
      </div>

      <footer class="pcard-foot">
        <strong class="pcard-name">{card.name}</strong>
        {size === "full" ? (
          <span class="pcard-sub numeric">{card.subtitle}</span>
        ) : null}
      </footer>
    </div>
  );
}

export function PhotocardArtwork({
  card,
  size = "full",
  count = 1,
  flipped = false,
  interactive = size === "full",
  onClick,
}: PhotocardArtworkProps) {
  if (size === "mini") {
    return (
      <button
        type="button"
        class="pcard-mini-btn"
        aria-label={`查看小卡：${card.name}（${rarityLabel(card.rarity)}，持有 ${count} 张）`}
        onClick={onClick}
      >
        <CardVisual card={card} size="mini" />
        {count > 1 ? (
          <span class="pcard-count-badge numeric" aria-hidden="true">
            ×{count}
          </span>
        ) : null}
      </button>
    );
  }

  return (
    <FoilCard
      class={`pcard-foil-wrap${flipped ? " is-flipped" : ""}`}
      disabled={!interactive}
      label={`${card.name} · ${rarityLabel(card.rarity)}，滑动查看炫彩反光`}
    >
      <div class={`pcard-flipper${flipped ? " is-flipped" : ""}`}>
        <div class="pcard-side is-front" aria-hidden={flipped ? "true" : undefined}>
          <CardVisual card={card} size="full" />
        </div>
        <div
          class={`pcard-side is-back is-${card.rarity}`}
          aria-hidden={flipped ? undefined : "true"}
          style={{
            "--card-a": card.accentA,
            "--card-b": card.accentB,
          } as Record<string, string>}
        >
          <span class="pcard-back-kicker numeric">0917 × 0327 COLLECTOR CARD</span>
          <strong class="pcard-back-title">{card.name}</strong>
          <span class="pcard-back-rarity">{rarityLabel(card.rarity)}</span>
          <p class="pcard-back-quote">{card.quote}</p>
          <span class="pcard-back-serial numeric">{card.seriesCode} · {card.subtitle}</span>
        </div>
      </div>
    </FoilCard>
  );
}
