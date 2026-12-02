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

  return (
    <section
      class="resume-prompt"
      role="dialog"
      aria-label="继续观看"
      aria-live="polite"
    >
      <span class="resume-prompt-icon" aria-hidden="true">
        <History size={18} strokeWidth={1.5} />
      </span>
      <div class="resume-prompt-copy">
        <strong>上次看到 {formatMediaTime(prompt.progressSeconds)}</strong>
        <span>{remaining > 0 ? `${remaining} 秒后自动从这里续播` : "马上为你续播…"}</span>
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
          onClick={() => resolveResumePrompt(prompt.progressSeconds)}
        >
          <Play size={15} strokeWidth={1.5} aria-hidden="true" />
          从 {formatMediaTime(prompt.progressSeconds)} 续播
        </button>
      </div>
    </section>
  );
}
