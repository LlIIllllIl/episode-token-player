import { useId, useState } from "preact/hooks";
import "../../styles/concert.css";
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
import { VaultBadgeGrid } from "../primitives/VaultBadgeGrid";

export function TheVaultSheet() {
  const open = isSheetOpen("vault");
  const unlocked = new Set(unlockedBadgeIds.value);
  const secretInputId = useId();
  const [draft, setDraft] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(() => (
    vaultSecretCode.value
      ? { ok: true, message: "限定双宝密信已解锁。" }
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
      title="秘密金库"
      onClose={closeVault}
      tier="modal"
      tall
      class="vault-sheet"
    >
      <div class="vault-sheet-progress">
        <div class="vault-progress-head">
          <span>已点亮星章</span>
          <strong class="numeric">{unlocked.size} / {BADGE_DEFINITIONS.length}</strong>
        </div>
        <span
          class="vault-progress-track"
          role="progressbar"
          aria-label="星章点亮进度"
          aria-valuenow={unlocked.size}
          aria-valuemin={0}
          aria-valuemax={BADGE_DEFINITIONS.length}
        >
          <span style={{ width: `${(unlocked.size / BADGE_DEFINITIONS.length) * 100}%` }} />
        </span>
      </div>

      <VaultBadgeGrid unlockedIds={unlocked} ariaLabel="Vault 十二星章" />

      {result ? (
        <div class={`vault-secret-letter${result.ok ? " is-open" : " is-wrong"}`} role="status" aria-live="polite">
          <strong>{result.ok ? "限定双宝密信" : "暗号未对上"}</strong>
          <p>{result.message}</p>
        </div>
      ) : null}

      <form class="vault-secret-form" onSubmit={handleSecret}>
        <div class="field">
          <label class="field-label" htmlFor={secretInputId}>暗号密信</label>
          <div class="vault-secret-row">
            <input
              id={secretInputId}
              class="input vault-secret-input"
              type="password"
              value={draft}
              maxLength={32}
              autoComplete="off"
              placeholder="09170327 / ROMANOVA / SANCTUARY"
              onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)}
            />
            <Button type="submit" variant="foil" size="sm" disabled={!draft.trim()}>
              解锁
            </Button>
          </div>
        </div>
      </form>

      <div class="vault-sheet-footer">
        <Button variant="ghost" block onClick={openJournalBackup}>
          备份或恢复手账数据
        </Button>
      </div>
    </BottomSheet>
  );
}
