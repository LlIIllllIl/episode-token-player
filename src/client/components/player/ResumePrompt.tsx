import { useEffect, useId, useRef } from "preact/hooks";
import { resolveResumePrompt, resumePrompt } from "../../stores/player";

function formatResumeTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (val: number) => String(val).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function ResumePrompt() {
  const prompt = resumePrompt.value;
  const titleId = useId();
  const resumeBtnRef = useRef<HTMLButtonElement | null>(null);
  const restartBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!prompt) {
      return undefined;
    }
    const previousFocus = document.activeElement;
    const frame = window.requestAnimationFrame(() => {
      resumeBtnRef.current?.focus({ preventScroll: true });
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        resolveResumePrompt(prompt.progressSeconds);
      } else if (event.key === "Tab") {
        event.preventDefault();
        const buttons = [restartBtnRef.current, resumeBtnRef.current];
        const index = buttons.findIndex((button) => button === document.activeElement);
        const next = index < 0 ? (event.shiftKey ? 1 : 0) : (index + (event.shiftKey ? -1 : 1) + 2) % 2;
        buttons[next]?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown, true);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [prompt]);

  if (!prompt) {
    return null;
  }

  return (
    <div class="resume-prompt-overlay">
      <section
        class="resume-prompt-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} class="resume-prompt-title">
          继续观看
        </h2>
        <p class="resume-prompt-message">
          上次看到 {formatResumeTime(prompt.progressSeconds)}，要继续播放吗？
        </p>
        <div class="resume-prompt-actions">
          <button
            ref={restartBtnRef}
            type="button"
            class="btn btn-ghost"
            onClick={() => resolveResumePrompt(0)}
          >
            从头播放
          </button>
          <button
            ref={resumeBtnRef}
            type="button"
            class="btn btn-primary"
            onClick={() => resolveResumePrompt(prompt.progressSeconds)}
          >
            继续播放
          </button>
        </div>
      </section>
    </div>
  );
}
