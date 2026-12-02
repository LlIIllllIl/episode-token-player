import { useEffect, useRef } from "preact/hooks";
import { token } from "../../stores/api";
import { aiChatEnabled } from "../../stores/auth";
import { openChat } from "../../stores/chat";
import {
  closeCompanionSheet,
  companionDuty,
  companionWhispers,
  currentEpisodeKey,
  getCurrentEpisodeMoods,
  getEpisodeMoodCount,
  pushCompanionWhisper,
  resetCompanionWhispers,
  setCompanionDuty,
  triggerCompanionCall,
  type CompanionDuty,
} from "../../stores/companion";
import {
  bookmarksForEpisode,
  FAN_MOOD_META,
  FAN_MOOD_ORDER,
  formatBookmarkClock,
  issueTicket,
  removeBookmark,
  type FanMood,
} from "../../stores/fanJournal";
import {
  currentIndex,
  dramaName,
  episodes,
  getCurrentPlaybackTime,
  playbackPhase,
  seekToSeconds,
  sourceDetail,
  surfaceMode,
} from "../../stores/player";

const DUTY_OPTIONS: ReadonlyArray<{ id: CompanionDuty; label: string; emoji: string }> = Object.freeze([
  { id: "sulong", label: "素龙", emoji: "⚡" },
  { id: "pangbao", label: "胖宝", emoji: "☕" },
  { id: "dual", label: "双宝轮班", emoji: "💗" },
]);

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function LeafIcon() {
  return (
    <svg class="companion-call-leaf" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20 4C12 4 5 7 4 14c-.4 2.6 1.2 5 4 5 7 0 10-7 12-15Z" fill="none" stroke="#49a86b" stroke-width="2" stroke-linejoin="round" />
      <path d="M7 17c2-4 5-7 9-9" fill="none" stroke="#49a86b" stroke-width="2" stroke-linecap="round" />
    </svg>
  );
}

export interface CompanionPanelProps {
  variant?: "sheet" | "desktop";
}

export function CompanionPanel({ variant = "sheet" }: CompanionPanelProps) {
  const duty = companionDuty.value;
  const surface = surfaceMode.value;
  const episode = episodes.value[currentIndex.value];
  const detailUrl = sourceDetail.value?.detailUrl || "";
  const bookmarks = surface === "video" ? bookmarksForEpisode(detailUrl, currentIndex.value) : [];
  const whispers = companionWhispers.value;
  const showTitle = dramaName.value || sourceDetail.value?.dramaName || "";
  const episodeTitle = episode?.title || "";
  const canChat = Boolean(token.value && aiChatEnabled.value);
  const phase = playbackPhase.value;

  const previousPhaseRef = useRef<string>(phase);
  const episodeKey = currentEpisodeKey();

  useEffect(() => {
    resetCompanionWhispers();
  }, [episodeKey]);

  useEffect(() => {
    const previous = previousPhaseRef.current;
    previousPhaseRef.current = phase;
    let heatTimer: ReturnType<typeof setTimeout> | null = null;
    let pauseTimer: ReturnType<typeof setTimeout> | null = null;
    if (phase === "resolving" || phase === "importing") {
      heatTimer = setTimeout(() => {
        pushCompanionWhisper("灯牌先举好，马上开场啦");
      }, 3000);
    }
    if (phase === "ready" && (previous === "playing" || previous === "countdown")) {
      pauseTimer = setTimeout(() => {
        pushCompanionWhisper("先歇一会儿，进度我帮你看着");
      }, 12000);
    }
    return () => {
      if (heatTimer !== null) {
        clearTimeout(heatTimer);
      }
      if (pauseTimer !== null) {
        clearTimeout(pauseTimer);
      }
    };
  }, [phase]);

  const handlePunchTicket = () => {
    if (!showTitle) {
      return;
    }
    issueTicket({
      dramaName: showTitle,
      episodeTitle: episodeTitle || "整部剧",
      companion: duty,
      moodCounts: getCurrentEpisodeMoods(),
    });
  };

  const handleOpenChat = () => {
    if (!canChat) {
      return;
    }
    const timeSeconds = surface === "video" ? getCurrentPlaybackTime() : null;
    closeCompanionSheet();
    openChat(
      duty === "pangbao" ? "pangbao" : "sulong",
      true,
      {
        dramaName: showTitle,
        episodeTitle,
        progressText: timeSeconds !== null ? `看到 ${formatClock(timeSeconds)}` : "",
      },
      duty === "dual" ? "dual_theater" : "single",
    );
  };

  return (
    <section class="companion-panel" data-variant={variant} aria-label="陪看席">
      <div class="companion-duty" role="group" aria-label="值班搭子">
        {DUTY_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            class={`companion-duty-option${duty === option.id ? " is-active" : ""}`}
            aria-pressed={duty === option.id}
            onClick={() => setCompanionDuty(option.id)}
          >
            <span aria-hidden="true">{option.emoji}</span>
            <span>{option.label}</span>
          </button>
        ))}
      </div>

      <div class="companion-call-grid" role="group" aria-label="应援打 Call">
        {FAN_MOOD_ORDER.map((mood: FanMood) => {
          const meta = FAN_MOOD_META[mood];
          const count = getEpisodeMoodCount(mood);
          return (
            <button
              key={mood}
              type="button"
              class="companion-call"
              data-mood={mood}
              onClick={() => triggerCompanionCall(mood)}
            >
              <span class="companion-call-head">
                {mood === "leaf" ? <LeafIcon /> : <span class="companion-call-emoji" aria-hidden="true">{meta.emoji}</span>}
                <span class="companion-call-label">{meta.label}</span>
              </span>
              <span class="companion-call-count">{count > 0 ? `本集 ×${count}` : "点我应援"}</span>
            </button>
          );
        })}
      </div>

      <div class="companion-whisper-flow" aria-live="polite">
        {whispers.length > 0 ? (
          whispers.map((whisper) => (
            <p key={whisper.id} class="companion-whisper">{whisper.text}</p>
          ))
        ) : (
          <p class="companion-whisper is-empty">双宝在屏幕边坐好啦，随时接住你的反应。</p>
        )}
      </div>

      {surface === "video" ? (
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
                      onClick={() => {
                        seekToSeconds(bookmark.timeSeconds);
                      }}
                    >
                      <span class="companion-bookmark-time">{formatBookmarkClock(bookmark.timeSeconds)}</span>
                      <span class="companion-bookmark-mood" aria-hidden="true">{meta.emoji}</span>
                      <span class="companion-bookmark-label">{bookmark.label}</span>
                    </button>
                    <button
                      type="button"
                      class="companion-bookmark-remove"
                      aria-label={`删除 ${formatBookmarkClock(bookmark.timeSeconds)} 的时间点`}
                      onClick={() => removeBookmark(bookmark.id)}
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p class="companion-bookmark-empty">看到高能或泪目的瞬间，点一下上面的打 Call 键，就能把时间点收进本集书签。</p>
          )}
        </div>
      ) : (
        <p class="companion-fallback-note">
          这个播放源读不到时间点，打 Call 会变成心情贴纸，一样收进本集票根。
        </p>
      )}

      <div class="companion-actions">
        <button type="button" class="btn btn-primary companion-action" onClick={handlePunchTicket}>
          🎫 打孔存票根
        </button>
        {canChat ? (
          <button type="button" class="btn btn-ghost companion-action" onClick={handleOpenChat}>
            💬 带着这集找 TA 聊
          </button>
        ) : null}
      </div>

      <p class="companion-disclaimer">
        素龙 & 胖宝为受公开舞台形象启发的 AI 应援搭子，非本人或团队
      </p>
    </section>
  );
}
