import { useEffect, useRef, useState } from "preact/hooks";
import { LogOut, Music2, NotebookTabs, Sparkles } from "lucide-preact";
import { vibrate } from "../../services/haptics";
import { sound } from "../../services/soundEngine";
import { authStatus, logout } from "../../stores/auth";
import {
  effectsEnabled,
  era,
  eraOptions,
  nickname,
  quietMode,
  setEffectsEnabled,
  setEra,
  setNickname,
  setQuietMode,
  setSoundEnabled,
  soundEnabled,
} from "../../stores/era";
import { openVault } from "../../stores/concert";
import { closeSheet, isSheetOpen } from "../../stores/sheets";
import { openVodSourceSheet } from "../../stores/vodSources";
import { setRoute } from "../../stores/router";
import { confirmAction, dispatchBurst, showToast } from "../../stores/ui";
import { eraConsoleCapabilities } from "../../utils/eraConsole";
import { BottomSheet } from "../primitives/BottomSheet";
import { Button } from "../primitives/Button";

export function EraConsoleSheet() {
  const open = isSheetOpen("era-console");
  const currentEra = era.value;
  const [draftNickname, setDraftNickname] = useState(nickname.value);
  const vaultTapsRef = useRef(0);
  const capabilities = eraConsoleCapabilities(authStatus.value);

  useEffect(() => {
    if (open) {
      setDraftNickname(nickname.value);
      vaultTapsRef.current = 0;
    }
  }, [open]);

  const commitNickname = () => {
    setNickname(draftNickname);
  };

  const handleClose = () => {
    commitNickname();
    closeSheet("era-console");
  };

  const handleEraChange = (nextEra: typeof currentEra) => {
    if (nextEra === currentEra) {
      return;
    }
    const wasSoundOn = soundEnabled.value;
    setEra(nextEra);
    vibrate("tap");
    if (wasSoundOn && !quietMode.value) {
      sound.chime();
    }
    dispatchBurst("sparkle");
  };

  const handleVaultTap = () => {
    vaultTapsRef.current += 1;
    if (vaultTapsRef.current < 5) {
      return;
    }
    vaultTapsRef.current = 0;
    vibrate("heartbeat");
    dispatchBurst("sparkle");
    commitNickname();
    showToast("The Vault 的暗门听见了第五次心跳，星章秘库已开启", "ok", {
      durationMs: 3200,
    });
    // 连点彩蛋直接进入星章秘库，替换当前控台浮层。
    openVault();
  };

  const handleLogout = async () => {
    const confirmed = await confirmAction({
      title: "退出放映室",
      message: "退出后需要重新输入通行暗号，本机的纪元与昵称偏好会保留。",
      confirmLabel: "退出登录",
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    commitNickname();
    closeSheet("era-console");
    logout();
  };

  return (
    <BottomSheet
      open={open}
      title="星光时代控台"
      subtitle="切换 Era 宇宙、灯效与本机昵称"
      onClose={handleClose}
      tall
    >
      <div class="era-console">
        <div class="section-head">
          <button
            type="button"
            class="era-console-title"
            aria-label="星光时代控台标题"
            onClick={handleVaultTap}
          >
            <Music2 size={16} strokeWidth={1.5} aria-hidden="true" />
            <span class="eyebrow">ERA UNIVERSE</span>
          </button>
          <span class="state-chip">{eraOptions.length} 套时代</span>
        </div>

        <div class="era-wheel" role="group" aria-label="选择时代主题">
          {eraOptions.map((option) => {
            const checked = option.id === currentEra;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={checked ? "true" : "false"}
                class="era-option"
                data-era-preview={option.id}
                style={{ "--era-swatch": option.swatch } as Record<string, string>}
                onClick={() => handleEraChange(option.id)}
              >
                <span class="era-name">{option.name}</span>
                <span class="era-sub">{option.englishName}</span>
                <span class="era-sub">{option.tagline}</span>
              </button>
            );
          })}
        </div>

        <div class="starlight-card is-soft era-settings">
          <div class="switch-row">
            <span class="switch-copy">
              <strong>纯净观影模式</strong>
              <small>收起舞台光束、陪看浮球与营业互动，只留剧情。</small>
            </span>
            <button
              type="button"
              class="switch"
              role="switch"
              aria-checked={quietMode.value ? "true" : "false"}
              aria-label="纯净观影模式"
              onClick={() => {
                setQuietMode(!quietMode.value);
                vibrate("tap");
              }}
            />
          </div>
          <hr class="divider" />
          <div class="switch-row">
            <span class="switch-copy">
              <strong>聚光灯与粒子动效</strong>
              <small>关闭后将停用星光粒子、票根反光与 Era 扫光。</small>
            </span>
            <button
              type="button"
              class="switch"
              role="switch"
              aria-checked={effectsEnabled.value ? "true" : "false"}
              aria-label="聚光灯与粒子动效"
              onClick={() => {
                setEffectsEnabled(!effectsEnabled.value);
                vibrate("tap");
              }}
            />
          </div>
          <hr class="divider" />
          <div class="switch-row">
            <span class="switch-copy">
              <strong>舞台微音效</strong>
              <small>全部由 Web Audio 现场合成，不加载外链音频。</small>
            </span>
            <button
              type="button"
              class="switch"
              role="switch"
              aria-checked={soundEnabled.value ? "true" : "false"}
              aria-label="舞台微音效"
              onClick={() => {
                setSoundEnabled(!soundEnabled.value);
                vibrate("tap");
                if (!soundEnabled.value) {
                  return;
                }
                sound.pop();
              }}
            />
          </div>
        </div>

        <label class="field">
          <span class="field-label">本机昵称 · 最多 16 字</span>
          <input
            class="input"
            type="text"
            maxLength={16}
            value={draftNickname}
            placeholder="發發"
            onInput={(event) => setDraftNickname(event.currentTarget.value)}
            onBlur={commitNickname}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
          />
        </label>

        {capabilities.canManageSources || capabilities.canConfigureIdols ? (
          <div class="list-stack">
            {capabilities.canManageSources ? (
              <button
                type="button"
                class="list-row"
                onClick={() => {
                  commitNickname();
                  openVodSourceSheet();
                }}
              >
                <span class="row-icon" aria-hidden="true"><Sparkles size={18} strokeWidth={1.5} /></span>
                <span class="row-copy">
                  <strong>VOD 片源管理</strong>
                  <small>增删片源、启停与优先级调整</small>
                </span>
                <span class="row-arrow" aria-hidden="true">›</span>
              </button>
            ) : null}
            {capabilities.canConfigureIdols ? (
              <button
                type="button"
                class="list-row"
                onClick={() => {
                  commitNickname();
                  closeSheet("era-console");
                  setRoute("feed");
                  showToast("在动态流右上角管理偶像与订阅源", "ok");
                }}
              >
                <span class="row-icon" aria-hidden="true"><NotebookTabs size={18} strokeWidth={1.5} /></span>
                <span class="row-copy">
                  <strong>偶像与动态配置</strong>
                  <small>多偶像档案、站内录入与 RSS 订阅源</small>
                </span>
                <span class="row-arrow" aria-hidden="true">›</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {capabilities.showGuestHint ? (
          <p class="era-guest-hint">登录后即可管理片源、偶像阵容与同步动态。</p>
        ) : null}

        {capabilities.canLogout ? (
          <Button variant="danger" block onClick={handleLogout}>
            <LogOut size={17} strokeWidth={1.5} aria-hidden="true" />
            退出放映室
          </Button>
        ) : null}

        <p class="era-note">
          纪元、纯净模式与音效偏好仅保存在本机；连点控台标题五次，可试听 Vault 的暗门回声。
        </p>
      </div>
    </BottomSheet>
  );
}
