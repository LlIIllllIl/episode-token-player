import { useState } from "preact/hooks";
import {
  Bookmark,
  Hash,
  Lightbulb,
  Lock,
  Megaphone,
  Moon,
  Music,
  PenLine,
  Sparkles,
  StickyNote,
  Sun,
  Theater,
  Zap,
} from "lucide-preact";
import type { ComponentType } from "preact";
import { BADGE_DEFINITIONS } from "../../config/fanContent";
import { setActiveLibraryTab } from "../../stores/library";
import { unlockedBadgeIds } from "../../stores/journal";
import { setRoute } from "../../stores/router";
import { isSheetOpen } from "../../stores/sheets";
import {
  closeVault,
  submitVaultSecret,
  vaultSecretCode,
} from "../../stores/concert";
import { BottomSheet } from "../primitives/BottomSheet";
import { Button } from "../primitives/Button";
import type { BadgeId } from "../../types";

type BadgeIcon = ComponentType<{ size?: number; strokeWidth?: number; "aria-hidden"?: boolean }>;

const BADGE_ICONS: Record<BadgeId, BadgeIcon> = {
  "sanctuary-first": Sparkles,
  "volt-triple": Zap,
  "dawn-watch": Moon,
  "led-banner": Megaphone,
  "daily-oracle": Sun,
  "theater-expert": Theater,
  "ticket-crafter": PenLine,
  "star-code": Hash,
  "high-energy-note": StickyNote,
  "lightstick-wave": Lightbulb,
  "lyric-master": Music,
  "feed-collector": Bookmark,
};

export function TheVaultSheet() {
  const open = isSheetOpen("vault");
  const unlocked = new Set(unlockedBadgeIds.value);
  const [draft, setDraft] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(() => (
    vaultSecretCode.value
      ? { ok: true, message: "Vault 密信已经开启，限定双宝密信保存在这台设备。" }
      : null
  ));

  const handleSecret = (event: Event) => {
    event.preventDefault();
    const next = submitVaultSecret(draft);
    setResult(next);
    if (next.ok) {
      setDraft("");
    }
  };

  const openJournalBackup = () => {
    closeVault();
    setActiveLibraryTab("journal");
    setRoute("library");
  };

  return (
    <BottomSheet
      open={open}
      title="The Vault · 秘密金库"
      subtitle="12 枚烫金星章、彩蛋与限定密信都收藏在这里"
      onClose={closeVault}
      tier="modal"
      tall
      class="vault-sheet"
    >
      <div class="vault-sheet-progress">
        <div>
          <p class="eyebrow">STARLIGHT VAULT</p>
          <strong class="numeric">{unlocked.size} / {BADGE_DEFINITIONS.length}</strong>
        </div>
        <span class="vault-progress-track" aria-hidden="true">
          <span style={{ width: `${(unlocked.size / BADGE_DEFINITIONS.length) * 100}%` }} />
        </span>
        <p>搜索暗号、追剧票根、双宝互动与企划馆玩法，都会在这里点亮星章。</p>
      </div>

      <div class="vault-sheet-grid" role="list" aria-label="Vault 十二星章">
        {BADGE_DEFINITIONS.map((badge) => {
          const lit = unlocked.has(badge.id);
          const Icon = BADGE_ICONS[badge.id];
          return (
            <div
              key={badge.id}
              class={`vault-sheet-badge${lit ? " is-unlocked" : ""}`}
              role="listitem"
              aria-label={`${badge.name}，${lit ? "已点亮" : badge.hint}`}
            >
              <span class="vault-sheet-badge-icon" aria-hidden="true">
                <Icon size={20} strokeWidth={1.5} aria-hidden={true} />
                {lit ? null : (
                  <span class="vault-sheet-lock">
                    <Lock size={9} strokeWidth={1.8} />
                  </span>
                )}
              </span>
              <strong>{badge.name}</strong>
              <small>{lit ? "已点亮" : badge.hint}</small>
            </div>
          );
        })}
      </div>

      {result ? (
        <div class={`vault-secret-letter${result.ok ? " is-open" : " is-wrong"}`} role="status" aria-live="polite">
          <strong>{result.ok ? "限定双宝密信" : "暗号未对上"}</strong>
          <p>{result.message}</p>
        </div>
      ) : null}

      <form class="vault-secret-form" onSubmit={handleSecret}>
        <label class="field">
          <span class="field-label">Vault 密码彩蛋</span>
          <input
            class="input vault-secret-input"
            type="password"
            value={draft}
            maxLength={32}
            autoComplete="off"
            placeholder="09170327 / ROMANOVA / SANCTUARY"
            onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <Button type="submit" variant="foil" size="sm" disabled={!draft.trim()}>
          开启密信
        </Button>
      </form>

      <div class="vault-sheet-footer">
        <p>星章与密信只保存在这台设备；换设备前请导出手账 JSON 备份。</p>
        <Button variant="ghost" size="sm" onClick={openJournalBackup}>
          去手账备份恢复
        </Button>
      </div>
    </BottomSheet>
  );
}
