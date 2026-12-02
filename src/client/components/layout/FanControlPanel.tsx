import { useRef, useState } from "preact/hooks";
import { playFanSound } from "../../features/fanSound";
import { aiChatEnabled, authStatus } from "../../stores/auth";
import { token } from "../../stores/api";
import { openChat } from "../../stores/chat";
import {
  dutyMascot,
  emitFanBurst,
  FAN_THEME_META,
  FAN_THEME_ORDER,
  fanPanelOpen,
  fanPrefs,
  markEggFound,
  setFanNickname,
  setFanTheme,
  setLightStrip,
  setQuietMode,
  setSoundEnabled,
  type FanTheme,
} from "../../stores/fan";
import { showToast } from "../../stores/toast";

const THEME_EMOJI: Record<FanTheme, string> = {
  dual: "💗",
  sulong: "⚡",
  pangbao: "🌌",
  midnight: "🌙",
};

const SWITCHES = [
  {
    key: "quietMode",
    label: "纯净观影模式",
    hint: "收起台词条与营业台，只看片",
  },
  {
    key: "lightStrip",
    label: "演唱会流光灯带",
    hint: "粉紫灯带缓缓流动",
  },
  {
    key: "soundEnabled",
    label: "舞台微音效",
    hint: "撕票、递叶子的小声音",
  },
] as const;

export interface FanControlPanelProps {
  variant?: "sheet" | "popover";
}

export function FanControlPanel({ variant = "sheet" }: FanControlPanelProps) {
  const prefs = fanPrefs.value;
  const guest = authStatus.value !== "authenticated";
  const kickerClicksRef = useRef(0);
  const [kickerHint, setKickerHint] = useState("");

  const toggle = (key: (typeof SWITCHES)[number]["key"]) => {
    if (key === "quietMode") {
      setQuietMode(!prefs.quietMode);
    } else if (key === "lightStrip") {
      setLightStrip(!prefs.lightStrip);
    } else {
      setSoundEnabled(!prefs.soundEnabled);
    }
    void playFanSound("stamp_thud");
  };

  const handleKickerClick = () => {
    kickerClicksRef.current += 1;
    if (kickerClicksRef.current < 5) {
      return;
    }
    kickerClicksRef.current = 0;
    markEggFound("light-console");
    setKickerHint("双宝悄悄比了个心");
    showToast("灯控台彩蛋：双宝给你比了个心", "ok");
    emitFanBurst({
      palette: ["#ff4f9a", "#9567c7", "#ffd166"],
      shape: "star",
      count: 26,
    });
  };

  return (
    <section class="fan-panel" data-variant={variant} aria-label="应援灯控台">
      <button type="button" class="fan-panel-kicker" onClick={handleKickerClick}>
        <span>双宝灯控台</span>
        <small>{kickerHint || "连点五次有惊喜"}</small>
      </button>

      <div class="fan-theme-grid" role="group" aria-label="应援主题">
        {FAN_THEME_ORDER.map((theme) => {
          const meta = FAN_THEME_META[theme];
          const active = prefs.theme === theme;
          return (
            <button
              key={theme}
              type="button"
              class={`fan-theme-option${active ? " is-active" : ""}`}
              data-theme-option={theme}
              aria-pressed={active}
              onClick={() => {
                setFanTheme(theme);
                void playFanSound("cheer_pop");
              }}
            >
              <span class="fan-theme-emoji" aria-hidden="true">{THEME_EMOJI[theme]}</span>
              <span class="fan-theme-copy">
                <strong>{meta.label}</strong>
                <small>{meta.hint}</small>
              </span>
            </button>
          );
        })}
      </div>

      <div class="fan-switch-list">
        {SWITCHES.map((item) => {
          const checked = Boolean(prefs[item.key]);
          return (
            <button
              key={item.key}
              type="button"
              class={`fan-switch${checked ? " is-on" : ""}`}
              role="switch"
              aria-checked={checked}
              onClick={() => toggle(item.key)}
            >
              <span class="fan-switch-copy">
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
              <span class="fan-switch-track" aria-hidden="true">
                <span class="fan-switch-thumb" />
              </span>
            </button>
          );
        })}
      </div>

      <label class="fan-nickname-field">
        <span>本机昵称</span>
        <input
          type="text"
          class="field-input fan-nickname-input"
          maxLength={16}
          autoComplete="off"
          enterKeyHint="done"
          placeholder="發發"
          value={prefs.nickname}
          onInput={(event) => setFanNickname(event.currentTarget.value)}
        />
      </label>

      {guest ? (
        <p class="fan-panel-note">
          游客也能先开深夜模式护眼，登录后双宝会来打招呼。
        </p>
      ) : null}

      {token.value && aiChatEnabled.value ? (
        <button
          type="button"
          class="btn btn-ghost fan-panel-chat"
          onClick={() => {
            fanPanelOpen.value = false;
            openChat(dutyMascot.value, true);
          }}
        >
          💬 和双宝聊两句
        </button>
      ) : null}
    </section>
  );
}
