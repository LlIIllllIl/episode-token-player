import { useEffect, useState } from "preact/hooks";
import { History, Play, RotateCcw } from "lucide-preact";
import { resolveResumePrompt, resumePrompt } from "../../stores/player";
import { formatMediaTime } from "../../utils/time";

export function ResumePrompt() {
  const prompt = resumePrompt.value;
  const [remaining, setRemaining] = useState(5);

  useEffect(() => {
    if (!prompt) {
      return undefined;
    }
    const tick = () => {
      setRemaining(Math.max(0, Math.ceil((prompt.expiresAt - Date.now()) / 1000)));
    };
    tick();
    const timer = globalThis.setInterval(tick, 200);
    return () => globalThis.clearInterval(timer);
  }, [prompt]);

  if (!prompt) {
    return null;
  }

  const timeText = formatMediaTime(prompt.progressSeconds);

  return (
    <section
      class="resume-prompt"
      role="region"
      aria-label="继续观看"
      aria-live="polite"
    >
      <span class="resume-prompt-icon" aria-hidden="true">
        <History size={17} strokeWidth={1.5} />
      </span>
      <div class="resume-prompt-copy">
        <strong class="numeric">上次看到 {timeText}</strong>
        <span class="resume-prompt-countdown numeric">
          {remaining > 0 ? `${remaining}s 后续播` : "续播中…"}
        </span>
      </div>
      <div class="resume-prompt-actions">
        <button
          type="button"
          class="resume-prompt-btn is-ghost"
          onClick={() => resolveResumePrompt(0)}
        >
          <RotateCcw size={15} strokeWidth={1.5} aria-hidden="true" />
          从头
        </button>
        <button
          type="button"
          class="resume-prompt-btn is-primary"
          aria-label={`从 ${timeText} 续播`}
          onClick={() => resolveResumePrompt(prompt.progressSeconds)}
        >
          <Play size={15} strokeWidth={1.5} aria-hidden="true" />
          续播
        </button>
      </div>
    </section>
  );
}
