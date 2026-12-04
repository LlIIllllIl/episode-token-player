import { ArrowRight, Flame, Music2, Trophy } from "lucide-preact";
import {
  advanceLyric,
  answerLyric,
  currentLyricQuestion,
  lyricBestStreak,
  lyricFeedback,
  lyricFilter,
  lyricStreak,
  setLyricFilter,
} from "../../stores/concert";
import type { LyricFilter } from "../../stores/concert";
import { Button } from "../primitives/Button";

const STREAK_GOAL = 5;

const FILTERS: Array<{ id: LyricFilter; label: string }> = [
  { id: "mixed", label: "双担混战" },
  { id: "sulong", label: "汪苏泷" },
  { id: "pangbao", label: "林俊杰" },
];

export function LyricChallengeGame() {
  const question = currentLyricQuestion.value;
  const feedback = lyricFeedback.value;
  const streak = lyricStreak.value;
  const best = lyricBestStreak.value;
  const reachedGoal = best >= STREAK_GOAL;

  return (
    <section class="concert-module lyric-module" aria-labelledby="lyric-title">
      <div class="section-head">
        <h2 id="lyric-title">歌词接龙</h2>
        <div class="lyric-scores">
          <span
            class="state-chip numeric"
            aria-label={reachedGoal ? `当前连击 ${streak}` : `当前连击 ${streak} / ${STREAK_GOAL}，达成 5 连点亮金曲词库王星章`}
          >
            <Flame size={13} strokeWidth={1.5} aria-hidden="true" />
            {reachedGoal ? `连击 ${streak}` : `${streak}/${STREAK_GOAL}`}
          </span>
          {best > 0 ? (
            <span class="state-chip numeric" aria-label={`最高连击 ${best}`}>
              <Trophy size={13} strokeWidth={1.5} aria-hidden="true" />
              {best}
            </span>
          ) : null}
        </div>
      </div>

      <div class="lyric-filter-row" role="group" aria-label="歌词题库范围">
        {FILTERS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            class={`lyric-filter-chip${lyricFilter.value === entry.id ? " is-active" : ""}`}
            aria-pressed={lyricFilter.value === entry.id ? "true" : "false"}
            onClick={() => setLyricFilter(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {question ? (
        <div class="lyric-question-card">
          <div class="lyric-question-head">
            <span class="lyric-question-type">
              <Music2 size={13} strokeWidth={1.6} aria-hidden="true" />
              {question.type === "title" ? "猜歌名" : "接下句"}
            </span>
          </div>
          <p class="lyric-question-prompt">{question.prompt}</p>

          <div class="lyric-options" role="group" aria-label="选择答案">
            {question.options.map((option, index) => {
              const isCorrect = Boolean(feedback) && index === question.answerIndex;
              const isWrong = Boolean(feedback) && feedback?.selected === index && !feedback.correct;
              return (
                <button
                  key={option}
                  type="button"
                  class={`lyric-option${isCorrect ? " is-correct" : ""}${isWrong ? " is-wrong" : ""}`}
                  disabled={Boolean(feedback)}
                  onClick={() => answerLyric(index)}
                >
                  <span class="lyric-option-key" aria-hidden="true">{String.fromCharCode(65 + index)}</span>
                  {option}
                </button>
              );
            })}
          </div>

          {feedback ? (
            <div class={`lyric-feedback${feedback.correct ? " is-correct" : " is-wrong"}`} role="status" aria-live="polite">
              <strong>{feedback.correct ? "答对了 · 连击 +1" : `答案：《${question.songTitle}》`}</strong>
              <p>
                《{question.songTitle}》 · {question.note}
              </p>
              <Button variant="ghost" size="sm" onClick={advanceLyric}>
                下一题
                <ArrowRight size={15} strokeWidth={1.5} aria-hidden="true" />
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <p class="concert-empty-line">暂无题目</p>
      )}
    </section>
  );
}
