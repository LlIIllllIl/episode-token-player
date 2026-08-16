const MASCOT_MESSAGES = Object.freeze({
  sulong: ["叶子真香", "找到好片啦", "一起开捞吧"],
  pangbao: ["胖宝陪你看", "坐好啦", "下一集"],
});

const reactionTimers = new WeakMap();

function showMascotReaction(button) {
  const mascot = button.dataset.mascot;
  const messages = MASCOT_MESSAGES[mascot];
  const speech = button.querySelector(".mascot-speech");

  if (!messages || !speech) {
    return;
  }

  const currentIndex = Number(button.dataset.messageIndex || 0);
  const nextIndex = currentIndex % messages.length;
  button.dataset.messageIndex = String(nextIndex + 1);
  speech.textContent = messages[nextIndex];

  button.classList.remove("is-reacting");
  void button.offsetWidth;
  button.classList.add("is-reacting");
  speech.classList.add("is-visible");
  button.dispatchEvent(new CustomEvent("mascot:react", {
    bubbles: true,
    detail: { mascot },
  }));

  window.clearTimeout(reactionTimers.get(button));
  reactionTimers.set(button, window.setTimeout(() => {
    button.classList.remove("is-reacting");
    speech.classList.remove("is-visible");
  }, 1800));
}

export function mountMascotInteractions(root = document) {
  root.querySelectorAll("[data-mascot]").forEach((button) => {
    button.addEventListener("click", () => {
      showMascotReaction(button);
      button.dispatchEvent(new CustomEvent("mascot:chat-request", {
        bubbles: true,
        detail: { mascot: button.dataset.mascot },
      }));
    });
  });
}
