// 全局滚动锁：BottomSheet、公告弹窗与全屏媒体层共享同一计数器，
// 避免多个浮层先后关闭时互相覆盖 body overflow。
let lockCount = 0;
let savedOverflow = "";
let savedPaddingRight = "";

export function acquireScrollLock(): () => void {
  if (typeof document === "undefined") {
    return () => undefined;
  }
  if (lockCount === 0) {
    const body = document.body;
    savedOverflow = body.style.overflow;
    savedPaddingRight = body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      body.style.paddingRight = `${scrollbarWidth}px`;
    }
    body.classList.add("has-modal-open");
  }
  lockCount += 1;

  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0) {
      const body = document.body;
      body.style.overflow = savedOverflow;
      body.style.paddingRight = savedPaddingRight;
      body.classList.remove("has-modal-open");
    }
  };
}
