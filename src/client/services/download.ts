/** 同源 Blob 下载；生成后延迟释放对象 URL，兼容 iOS 的下载接管时序。 */
export function downloadBlob(blob: Blob, fileName: string): boolean {
  if (typeof document === "undefined" || typeof URL === "undefined"
    || typeof URL.createObjectURL !== "function") {
    return false;
  }
  let url = "";
  try {
    url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } catch {
    return false;
  } finally {
    if (url) {
      globalThis.setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // 已释放或环境不支持时忽略。
        }
      }, 1500);
    }
  }
}

export function downloadTextFile(
  content: string,
  fileName: string,
  type = "application/json",
): boolean {
  try {
    return downloadBlob(new Blob([content], { type }), fileName);
  } catch {
    return false;
  }
}
