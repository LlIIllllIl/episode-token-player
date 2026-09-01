// 上/下集按钮必须注入到 <media-player> 内部：全屏时它是全屏元素，外部 DOM
// 一律不可见（旧版 .quick-controls 放在播放器外面，全屏下就用不了）。
// vidstack default layout 没有官方插槽——SlotManager 只在 customIcons 时启用，
// 服务于图标替换。好在 vidstack 全程不用 attachShadow，light DOM 可直接注入。
// 小屏与大屏是两套模板，切换时整树重渲染会冲掉注入，故用 MutationObserver 自愈。
const NAV_ATTR = "data-etp-episode-nav";

// 与 vidstack 图标一致的 32×32 viewBox + 纯填充路径，配合 .vds-icon 继承尺寸。
const PREV_ICON = '<path d="M9.333 7.333a1 1 0 0 1 2 0v17.334a1 1 0 0 1-2 0V7.333Zm13.802-.29a1 1 0 0 1 1.532.844v16.226a1 1 0 0 1-1.532.845l-12.05-8.113a1 1 0 0 1 0-1.69l12.05-8.112Z"/>';
const NEXT_ICON = '<path d="M22.667 7.333a1 1 0 0 1 2 0v17.334a1 1 0 0 1-2 0V7.333Zm-13.802-.29a1 1 0 0 1 1.532.844v16.226a1 1 0 0 1-1.532.845l12.05-8.113a1 1 0 0 0 0-1.69L8.865 7.043Z"/>';

function createNavButton({ role, label, icon, onClick }) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "vds-button etp-episode-nav";
  button.setAttribute(NAV_ATTR, role);
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = `<svg class="vds-icon" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">${icon}</svg>`;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!button.disabled) {
      onClick();
    }
  });
  return button;
}

export function mountPlayerEpisodeControls(player, { onPrev, onNext } = {}) {
  if (!player) {
    return { sync() {}, dispose() {} };
  }

  const prevButton = createNavButton({
    role: "prev",
    label: "上一集",
    icon: PREV_ICON,
    onClick: () => onPrev?.(),
  });
  const nextButton = createNavButton({
    role: "next",
    label: "下一集",
    icon: NEXT_ICON,
    onClick: () => onNext?.(),
  });

  let view = { hasPrev: false, hasNext: false };
  let disposed = false;

  function applyState() {
    prevButton.disabled = !view.hasPrev;
    nextButton.disabled = !view.hasNext;
    prevButton.setAttribute("aria-disabled", String(!view.hasPrev));
    nextButton.setAttribute("aria-disabled", String(!view.hasNext));
  }

  function inject() {
    if (disposed) {
      return;
    }

    const playButton = player.querySelector("media-play-button");
    const group = playButton?.closest("media-controls-group");
    if (!group) {
      // 播放器模块尚未加载或布局未渲染；observer 会在它出现后再次调用。
      return;
    }

    // 播放键被 <media-tooltip> 包着，锚点要取控制条的那个直接子节点。
    const anchor = [...group.children].find((child) => child.contains(playButton));
    if (!anchor) {
      return;
    }

    // 必须严格幂等：observer 回调由自身的 insertBefore 再次触发，任何
    // 「已就位仍重插」的写法都会变成无限自激循环。判据是与锚点的相邻关系，
    // 不能用 previousElementSibling === null——小屏布局的播放键前面还有 spacer。
    if (anchor.previousElementSibling !== prevButton) {
      group.insertBefore(prevButton, anchor);
    }
    if (anchor.nextElementSibling !== nextButton) {
      group.insertBefore(nextButton, anchor.nextSibling);
    }
    applyState();
  }

  // 模板重渲染会整体替换子节点，childList + subtree 才能覆盖两套布局的切换。
  const observer = new MutationObserver(() => inject());
  observer.observe(player, { childList: true, subtree: true });
  inject();

  return {
    sync(next = {}) {
      view = {
        hasPrev: Boolean(next.hasPrev),
        hasNext: Boolean(next.hasNext),
      };
      applyState();
      inject();
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      prevButton.remove();
      nextButton.remove();
    },
  };
}
