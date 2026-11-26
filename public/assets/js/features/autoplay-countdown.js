const RING_RADIUS = 26;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function showAutoplayCountdown({
  duration = 5, nextEpisodeTitle = "下一集", onComplete, onCancel,
  root = document, container = root.body,
}) {
  const totalSeconds = Math.max(1, Number(duration) || 5);
  const totalMs = totalSeconds * 1000;
  const panel = root.createElement("div");
  panel.className = "autoplay-countdown is-visible";
  panel.setAttribute("role", "status");
  panel.setAttribute("data-no-gesture", "true");

  const content = root.createElement("div");
  content.className = "autoplay-countdown-content";

  const ring = root.createElement("div");
  ring.className = "autoplay-countdown-ring";
  ring.setAttribute("aria-hidden", "true");
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = root.createElementNS ? root.createElementNS(svgNs, "svg") : root.createElement("svg");
  svg.setAttribute("viewBox", "0 0 60 60");
  const bgCircle = root.createElementNS ? root.createElementNS(svgNs, "circle") : root.createElement("circle");
  bgCircle.setAttribute("class", "autoplay-countdown-ring-bg");
  bgCircle.setAttribute("cx", "30");
  bgCircle.setAttribute("cy", "30");
  bgCircle.setAttribute("r", String(RING_RADIUS));
  const progressCircle = root.createElementNS ? root.createElementNS(svgNs, "circle") : root.createElement("circle");
  progressCircle.setAttribute("class", "autoplay-countdown-ring-progress");
  progressCircle.setAttribute("cx", "30");
  progressCircle.setAttribute("cy", "30");
  progressCircle.setAttribute("r", String(RING_RADIUS));
  progressCircle.setAttribute("stroke-dasharray", String(RING_CIRCUMFERENCE));
  progressCircle.setAttribute("stroke-dashoffset", "0");
  svg.append(bgCircle, progressCircle);
  const number = root.createElement("span");
  number.className = "autoplay-countdown-number";
  number.textContent = String(totalSeconds);
  ring.append(svg, number);

  const message = root.createElement("div");
  message.className = "autoplay-countdown-message";
  const text = root.createElement("p");
  const actions = root.createElement("div");
  actions.className = "autoplay-countdown-actions";
  const skip = root.createElement("button");
  const cancelButton = root.createElement("button");
  skip.type = cancelButton.type = "button";
  skip.textContent = "立即播放";
  cancelButton.textContent = "取消";
  skip.className = "autoplay-countdown-play";
  cancelButton.className = "autoplay-countdown-cancel";
  actions.append(skip, cancelButton);
  message.append(text, actions);
  content.append(ring, message);
  panel.append(content);
  container.append(panel);

  const deadline = Date.now() + totalMs;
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
    const remainingMs = Math.max(0, deadline - Date.now());
    const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
    const ratio = remainingMs / totalMs;
    number.textContent = String(seconds);
    progressCircle.setAttribute("stroke-dashoffset", String(RING_CIRCUMFERENCE * (1 - ratio)));
    text.textContent = `${seconds} 秒后播放：${nextEpisodeTitle}`;
    if (seconds === 0) complete();
  }
  skip.addEventListener("click", complete);
  cancelButton.addEventListener("click", cancel);
  root.addEventListener("keydown", onKeydown);
  timer = setInterval(update, 100);
  update();
  return { cancel, close };
}

export function getNextEpisode(currentIndex, episodes) {
  if (!Number.isSafeInteger(currentIndex) || currentIndex < 0 || !Array.isArray(episodes)) return null;
  const index = currentIndex + 1;
  const episode = episodes[index];
  return episode ? { index, title: episode.title || `第 ${episode.number || index + 1} 集`, number: episode.number } : null;
}
