import type { ComponentType } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Coffee, Droplet, MessageCircleHeart, Sparkles, Trash2, Zap } from "lucide-preact";
import { FAN_MOOD_META } from "../../config/fanContent";
import { aiChatEnabled } from "../../stores/auth";
import {
  companionDuty,
  companionMood,
  companionWhispers,
  pushCompanionWhisper,
  resetCompanionWhispers,
  setCompanionDuty,
  type CompanionDuty,
} from "../../stores/companion";
import {
  bookmarksForCurrentEpisode,
  currentEpisode,
  detailUrl,
  moodCountsForCurrentEpisode,
  openChatForCurrentEpisode,
  playbackPhase,
  punchEpisodeTicket,
  removeBookmarkFromEpisode,
  seekToSeconds,
  surfaceMode,
  triggerCompanionCall,
} from "../../stores/player";
import { token } from "../../stores/session";
import { formatMediaTime } from "../../utils/time";
import { CoffeeCupIcon, LeafIcon, TicketFoilIcon } from "../icons";
import type { FanMood } from "../../types";

const MOOD_ORDER: readonly FanMood[] = ["volt", "coffee", "leaf", "tissue"];

const DUTY_OPTIONS: ReadonlyArray<{
  id: CompanionDuty;
  label: string;
  Icon: ComponentType<{ size?: number; strokeWidth?: number }>;
}> = [
  { id: "sulong", label: "素龙", Icon: Zap },
  { id: "pangbao", label: "胖宝", Icon: Coffee },
  { id: "dual", label: "双宝", Icon: Sparkles },
];

const MOOD_ICONS: Record<FanMood, ComponentType<{ size?: number; strokeWidth?: number }>> = {
  volt: Zap,
  coffee: CoffeeCupIcon,
  leaf: LeafIcon,
  tissue: Droplet,
};

export function CompanionPanel() {
  const duty = companionDuty.value;
  const whispers = companionWhispers.value;
  const episode = currentEpisode.value;
  const currentDetailUrl = detailUrl.value;
  const videoMode = surfaceMode.value === "video";
  const bookmarks = bookmarksForCurrentEpisode();
  const counts = moodCountsForCurrentEpisode();
  const canChat = aiChatEnabled.value && Boolean(token.value);
  const activeMood = companionMood.value;
  const phase = playbackPhase.value;
  const previousPhaseRef = useRef(phase);
  const episodeKey = `${currentDetailUrl}::${episode?.number ?? 0}`;

  useEffect(() => {
    resetCompanionWhispers();
  }, [episodeKey]);

  useEffect(() => {
    const previous = previousPhaseRef.current;
    previousPhaseRef.current = phase;
    let loadingTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
    let pauseTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
    if (phase === "resolving" || phase === "importing") {
      loadingTimer = globalThis.setTimeout(() => {
        pushCompanionWhisper("灯牌先举好，马上开场啦。");
      }, 3_000);
    }
    if (phase === "ready" && (previous === "playing" || previous === "countdown")) {
      pauseTimer = globalThis.setTimeout(() => {
        pushCompanionWhisper("先歇一会儿，进度我帮你看着。");
      }, 12_000);
    }
    return () => {
      if (loadingTimer !== null) {
        globalThis.clearTimeout(loadingTimer);
      }
      if (pauseTimer !== null) {
        globalThis.clearTimeout(pauseTimer);
      }
    };
  }, [phase]);

  if (!episode) {
    return <p class="companion-empty">选择剧集后开启陪看</p>;
  }

  const visibleWhispers = whispers.filter((whisper) => whisper.id !== 1).slice(-5);

  return (
    <section class="companion-panel" aria-label="星光陪看">
      <div class="companion-duty" role="group" aria-label="值班搭子">
        {DUTY_OPTIONS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            class={`companion-duty-option${duty === id ? " is-active" : ""}`}
            aria-pressed={duty === id ? "true" : "false"}
            onClick={() => setCompanionDuty(id)}
          >
            <Icon size={15} strokeWidth={1.5} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div class="companion-call-grid" role="group" aria-label="应援打 Call">
        {MOOD_ORDER.map((mood) => {
          const meta = FAN_MOOD_META[mood];
          const Icon = MOOD_ICONS[mood];
          const count = counts[mood];
          return (
            <button
              key={mood}
              type="button"
              class={`companion-call${activeMood === mood ? " is-active" : ""}`}
              data-mood={mood}
              aria-label={count > 0 ? `${meta.label}（${meta.shortLabel}），本集 ${count} 次` : `${meta.label}（${meta.shortLabel}）`}
              onClick={() => triggerCompanionCall(mood)}
            >
              <span class="companion-call-icon" aria-hidden="true">
                <Icon size={18} strokeWidth={1.5} />
              </span>
              <span class="companion-call-label">{meta.label}</span>
              {count > 0 ? <span class="companion-call-count numeric">×{count}</span> : null}
            </button>
          );
        })}
      </div>

      <div class="companion-whisper-flow" aria-live="polite">
        {visibleWhispers.map((whisper) => (
          <p key={whisper.id} class={`companion-whisper is-${whisper.speaker}`}>
            <span>{whisper.speaker === "dual" ? "双宝" : whisper.speaker === "sulong" ? "素龙" : "胖宝"}</span>
            {whisper.text}
          </p>
        ))}
      </div>

      {videoMode && bookmarks.length > 0 ? (
        <div class="companion-bookmarks">
          <h3 class="companion-bookmarks-title">高能时间点</h3>
          <ul class="companion-bookmark-list">
            {bookmarks.map((bookmark) => {
              const meta = FAN_MOOD_META[bookmark.mood];
              const Icon = MOOD_ICONS[bookmark.mood];
              const timeText = formatMediaTime(bookmark.seconds);
              return (
                <li key={bookmark.id} class="companion-bookmark-item">
                  <button
                    type="button"
                    class="companion-bookmark-jump"
                    aria-label={`跳到 ${timeText} · ${meta.label}`}
                    onClick={() => seekToSeconds(bookmark.seconds)}
                  >
                    <span class="companion-bookmark-icon" data-mood={bookmark.mood} aria-hidden="true">
                      <Icon size={14} strokeWidth={1.6} />
                    </span>
                    <span class="companion-bookmark-time numeric">{timeText}</span>
                    <span class="companion-bookmark-meta">{meta.label}</span>
                  </button>
                  <button
                    type="button"
                    class="companion-bookmark-remove"
                    aria-label={`删除 ${timeText} 的时间点`}
                    onClick={() => removeBookmarkFromEpisode(bookmark.id)}
                  >
                    <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div class="companion-actions">
        <button type="button" class="companion-action is-primary" onClick={punchEpisodeTicket}>
          <TicketFoilIcon size={17} strokeWidth={1.5} />
          打孔存票根
        </button>
        {canChat ? (
          <button
            type="button"
            class="companion-action is-ghost"
            aria-label="带着这集找 AI 搭子聊"
            onClick={openChatForCurrentEpisode}
          >
            <MessageCircleHeart size={17} strokeWidth={1.5} aria-hidden="true" />
            聊这一集
          </button>
        ) : null}
      </div>

      <p class="companion-disclaimer">AI 角色 · 非本人</p>
    </section>
  );
}
