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

const FILTERS: Array<{ id: LyricFilter; label: string }> = [
  { id: "mixed", label: "双担混战" },
  { id: "sulong", label: "汪苏泷专场" },
  { id: "pangbao", label: "林俊杰专场" },
];

export function LyricChallengeGame() {
  const question = currentLyricQuestion.value;
  const feedback = lyricFeedback.value;
  const streak = lyricStreak.value;
  const best = lyricBestStreak.value;

  return (
    <section class="concert-module lyric-module" aria-labelledby="lyric-title">
      <div class="section-head">
        <div>
          <p class="eyebrow">LYRIC CHALLENGE</p>
          <h2 id="lyric-title">歌词接龙 · 听词猜曲</h2>
        </div>
        <div class="lyric-scores">
          <span class="state-chip">
            <Flame size={13} strokeWidth={1.5} aria-hidden="true" />
            连击 {streak}
          </span>
          <span class="state-chip">
            <Trophy size={13} strokeWidth={1.5} aria-hidden="true" />
            最高 {best}
          </span>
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
            <span class="badge">
              <Music2 size={12} strokeWidth={1.5} aria-hidden="true" />
              {question.type === "title" ? "看歌词猜歌名" : "歌词接龙填空"}
            </span>
            <span class="badge is-sm">{question.artist === "sulong" ? "汪苏泷" : "林俊杰"}</span>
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
              <strong>{feedback.correct ? `连击 +1 · 答对了！` : "这次差一点，答案已经亮出来"}</strong>
              <p>
                《{question.songTitle}》 · {question.note}
              </p>
              <Button variant="ghost" size="sm" onClick={advanceLyric}>
                下一题
                <ArrowRight size={15} strokeWidth={1.5} aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <p class="lyric-hint">答对累计连击，达到 5 连可点亮「金曲词库王」星章。</p>
          )}
        </div>
      ) : (
        <p class="concert-empty-line">题库正在校准星轨，稍后再来。</p>
      )}
    </section>
  );
}
