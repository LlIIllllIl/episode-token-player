import type { ComponentType } from "preact";
import {
  Bookmark,
  Check,
  Hash,
  Lock,
  Megaphone,
  Mic,
  Moon,
  Music2,
  PenLine,
  StickyNote,
  Sun,
  Ticket,
  Zap,
} from "lucide-preact";
import { BADGE_DEFINITIONS } from "../../config/fanContent";
import { LightstickIcon } from "../icons";
import type { BadgeId } from "../../types";

type BadgeIcon = ComponentType<{ size?: number; strokeWidth?: number; "aria-hidden"?: boolean }>;

/** 全站统一的 12 枚 Vault 星章图标映射，避免企划馆与手账页图标漂移。 */
export const VAULT_BADGE_ICONS: Record<BadgeId, BadgeIcon> = {
  "sanctuary-first": Ticket,
  "volt-triple": Zap,
  "dawn-watch": Moon,
  "led-banner": Megaphone,
  "daily-oracle": Sun,
  "theater-expert": Mic,
  "ticket-crafter": PenLine,
  "star-code": Hash,
  "high-energy-note": StickyNote,
  "lightstick-wave": LightstickIcon,
  "lyric-master": Music2,
  "feed-collector": Bookmark,
};

export interface VaultBadgeGridProps {
  unlockedIds: Iterable<BadgeId>;
  ariaLabel?: string;
}

export function VaultBadgeGrid({
  unlockedIds,
  ariaLabel = "Vault 星章列表",
}: VaultBadgeGridProps) {
  const unlocked = unlockedIds instanceof Set ? unlockedIds : new Set(unlockedIds);

  return (
    <div class="vault-badge-grid" role="list" aria-label={ariaLabel}>
      {BADGE_DEFINITIONS.map((badge) => {
        const lit = unlocked.has(badge.id);
        const Icon = VAULT_BADGE_ICONS[badge.id];
        return (
          <div
            key={badge.id}
            class={`vault-badge${lit ? " is-unlocked" : ""}`}
            role="listitem"
            aria-label={lit ? `${badge.name}，已点亮，${badge.description}` : `${badge.name}，未点亮：${badge.hint}`}
          >
            <span class="vault-badge-icon" aria-hidden="true">
              <Icon size={20} strokeWidth={1.5} aria-hidden />
              <span class={`vault-badge-lock${lit ? " is-lit" : ""}`}>
                {lit ? (
                  <Check size={9} strokeWidth={2.4} aria-hidden="true" />
                ) : (
                  <Lock size={9} strokeWidth={1.8} aria-hidden="true" />
                )}
              </span>
            </span>
            <strong>{badge.name}</strong>
            {lit ? null : <small>{badge.hint}</small>}
          </div>
        );
      })}
    </div>
  );
}
