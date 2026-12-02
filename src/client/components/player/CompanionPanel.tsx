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
  { id: "dual", label: "双宝轮班", Icon: Sparkles },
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
    return <p class="companion-empty">本集信息还没就位，星幕亮起后双宝就来陪你。</p>;
  }

  return (
    <section class="companion-panel" aria-label="星光陪看席">
      <div class="companion-duty" role="group" aria-label="值班搭子">
        {DUTY_OPTIONS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            class={`companion-duty-option${duty === id ? " is-active" : ""}`}
            aria-pressed={duty === id ? "true" : "false"}
            onClick={() => setCompanionDuty(id)}
          >
            <Icon size={16} strokeWidth={1.5} />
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
              onClick={() => triggerCompanionCall(mood)}
            >
              <span class="companion-call-icon" aria-hidden="true">
                <Icon size={19} strokeWidth={1.5} />
              </span>
              <span class="companion-call-label">{meta.label}</span>
              <span class="companion-call-count">
                {count > 0 ? `本集 ×${count}` : meta.shortLabel}
              </span>
            </button>
          );
        })}
      </div>

      <div class="companion-whisper-flow" aria-live="polite">
        {whispers.slice(-5).map((whisper) => (
          <p key={whisper.id} class={`companion-whisper is-${whisper.speaker}`}>
            <span>{whisper.speaker === "dual" ? "双宝" : whisper.speaker === "sulong" ? "素龙" : "胖宝"}</span>
            {whisper.text}
          </p>
        ))}
      </div>

      {videoMode ? (
        <div class="companion-bookmarks">
          <div class="companion-bookmarks-head">
            <h3>高能时间点</h3>
            <span>{bookmarks.length > 0 ? `${bookmarks.length} 个打点` : "打 Call 自动记下"}</span>
          </div>
          {bookmarks.length > 0 ? (
            <ul class="companion-bookmark-list">
              {bookmarks.map((bookmark) => {
                const meta = FAN_MOOD_META[bookmark.mood];
                return (
                  <li key={bookmark.id} class="companion-bookmark-item">
                    <button
                      type="button"
                      class="companion-bookmark-jump"
                      onClick={() => seekToSeconds(bookmark.seconds)}
                    >
                      <span class="companion-bookmark-time numeric">{formatMediaTime(bookmark.seconds)}</span>
                      <span class="companion-bookmark-label">{meta.shortLabel}</span>
                      <span class="companion-bookmark-meta">{meta.label}</span>
                    </button>
                    <button
                      type="button"
                      class="companion-bookmark-remove"
                      aria-label={`删除 ${formatMediaTime(bookmark.seconds)} 的时间点`}
                      onClick={() => removeBookmarkFromEpisode(bookmark.id)}
                    >
                      <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p class="companion-bookmark-empty">
              看到高能或泪目的瞬间，点一下上面的打 Call 键，就能把时间点收进本集书签。
            </p>
          )}
        </div>
      ) : (
        <p class="companion-fallback-note">
          这个网页播放源读不到精确秒数，打 Call 会变成心情贴纸，一样收进本集票根。
        </p>
      )}

      <div class="companion-actions">
        <button type="button" class="companion-action is-primary" onClick={punchEpisodeTicket}>
          <TicketFoilIcon size={17} strokeWidth={1.5} />
          打孔存票根
        </button>
        {canChat ? (
          <button type="button" class="companion-action is-ghost" onClick={openChatForCurrentEpisode}>
            <MessageCircleHeart size={17} strokeWidth={1.5} aria-hidden="true" />
            带着这集找 TA 聊
          </button>
        ) : null}
      </div>

      <p class="companion-disclaimer">
        素龙 &amp; 胖宝为受公开舞台形象启发的 AI 应援搭子，非本人或团队
      </p>
    </section>
  );
}
