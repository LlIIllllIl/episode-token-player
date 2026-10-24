export function showAutoplayCountdown({
  duration = 5, nextEpisodeTitle = "下一集", onComplete, onCancel,
  root = document, container = root.body,
}) {
  const panel = root.createElement("div");
  panel.className = "autoplay-countdown is-visible";
  panel.setAttribute("role", "status");
  const text = root.createElement("p");
  const skip = root.createElement("button");
  const cancelButton = root.createElement("button");
  skip.type = cancelButton.type = "button";
  skip.textContent = "立即播放";
  cancelButton.textContent = "取消";
  skip.className = cancelButton.className = "autoplay-countdown-cancel";
  panel.append(text, skip, cancelButton);
  container.append(panel);
  const deadline = Date.now() + Math.max(1, Number(duration) || 5) * 1000;
  let settled = false;
  let timer;
  function close() {
    if (settled) return false;
    settled = true;
    clearInterval(timer);
    root.removeEventListener("keydown", onKeydown);
    panel.remove();
    return true;
  }
  function complete() { if (close()) onComplete?.(); }
  function cancel() { if (close()) onCancel?.(); }
  function onKeydown(event) {
    if (event.key === "Escape") { event.preventDefault(); cancel(); }
  }
  function update() {
    const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    text.textContent = `${seconds} 秒后播放：${nextEpisodeTitle}`;
    if (seconds === 0) complete();
  }
  skip.addEventListener("click", complete);
  cancelButton.addEventListener("click", cancel);
  root.addEventListener("keydown", onKeydown);
  timer = setInterval(update, 250);
  update();
  return { cancel, close };
}

export function getNextEpisode(currentIndex, episodes) {
  if (!Number.isSafeInteger(currentIndex) || currentIndex < 0 || !Array.isArray(episodes)) return null;
  const index = currentIndex + 1;
  const episode = episodes[index];
  return episode ? { index, title: episode.title || `第 ${episode.number || index + 1} 集`, number: episode.number } : null;
}
