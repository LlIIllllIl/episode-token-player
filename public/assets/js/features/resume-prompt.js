export function shouldShowResumePrompt(recentPlay, currentEpisodeIndex, sourceId = recentPlay?.sourceId) {
  if (!recentPlay || recentPlay.episodeIndex !== currentEpisodeIndex
    || String(recentPlay.sourceId) !== String(sourceId)) return false;
  const progress = Number(recentPlay.progressSeconds);
  const duration = Number(recentPlay.durationSeconds);
  return Number.isFinite(progress) && Number.isFinite(duration) && duration > 0
    && progress >= 10 && progress / duration > 0.05 && progress / duration < 0.95
    && duration - progress > 30;
}

export function showResumePrompt({ progressSeconds, onResume, onRestart, root = document }) {
  const previousFocus = root.activeElement;
  const overlay = root.createElement("div");
  overlay.className = "resume-prompt-overlay is-visible";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "resume-prompt-title");
  const dialog = root.createElement("div");
  dialog.className = "resume-prompt-dialog";
  const title = root.createElement("h3");
  title.id = "resume-prompt-title";
  title.className = "resume-prompt-title";
  title.textContent = "继续观看";
  const text = root.createElement("p");
  text.className = "resume-prompt-message";
  const minutes = Math.floor(progressSeconds / 60);
  const seconds = String(Math.floor(progressSeconds % 60)).padStart(2, "0");
  text.textContent = `上次看到 ${minutes}:${seconds}，要继续播放吗？`;
  const actions = root.createElement("div");
  actions.className = "resume-prompt-actions";
  const restart = root.createElement("button");
  restart.type = "button";
  restart.className = "resume-prompt-button resume-prompt-button-secondary";
  restart.textContent = "从头播放";
  const resume = root.createElement("button");
  resume.type = "button";
  resume.className = "resume-prompt-button resume-prompt-button-primary";
  resume.textContent = "继续播放";
  actions.append(restart, resume);
  dialog.append(title, text, actions);
  overlay.append(dialog);
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    overlay.remove();
    if (previousFocus?.isConnected) previousFocus.focus?.();
  }
  function choose(callback) {
    if (closed) return;
    close();
    callback?.();
  }
  restart.addEventListener("click", () => choose(onRestart));
  resume.addEventListener("click", () => choose(() => onResume?.(progressSeconds)));
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      choose(() => onResume?.(progressSeconds));
    } else if (event.key === "Tab") {
      event.preventDefault();
      (root.activeElement === resume ? restart : resume).focus();
    }
  });
  root.body.append(overlay);
  resume.focus();
  return { close };
}
