import { openTicketPreview } from "../stores/fanJournal";
import type { TicketImageResult } from "./ticketCanvas";

export type TicketSaveOutcome = "shared" | "cancelled" | "preview" | "download" | "failed";

type ShareCapableNavigator = Navigator & {
  canShare?: (data: ShareData) => boolean;
  share?: (data: ShareData) => Promise<void>;
};

function prefersPreview(): boolean {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(pointer: coarse)").matches;
  }
  return typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;
}

// 三层降级：系统分享 → 票根预览（长按保存）→ 桌面下载。
// 用户取消系统分享面板会抛 AbortError，这里静默返回，绝不当作失败提示。
export async function saveTicketImage(result: TicketImageResult): Promise<TicketSaveOutcome> {
  const nav = typeof navigator !== "undefined" ? (navigator as ShareCapableNavigator) : null;
  let file: File | null = null;
  if (typeof File !== "undefined") {
    try {
      file = new File([result.blob], result.fileName, { type: result.blob.type || "image/png" });
    } catch {
      file = null;
    }
  }

  if (nav && file && typeof nav.share === "function" && typeof nav.canShare === "function") {
    try {
      if (nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: "發發的放映室 · 纪念票根" });
        return "shared";
      }
    } catch (error) {
      const name = error && typeof error === "object" ? (error as { name?: string }).name : "";
      if (name === "AbortError") {
        return "cancelled";
      }
      // 分享面板不可用时继续走后面的降级路径。
    }
  }

  if (prefersPreview()) {
    openTicketPreview(result.dataUrl, result.fileName);
    return "preview";
  }

  try {
    if (typeof document === "undefined" || typeof URL === "undefined"
      || typeof URL.createObjectURL !== "function") {
      return "failed";
    }
    const url = URL.createObjectURL(result.blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = result.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // 已释放或环境不支持时忽略。
      }
    }, 1500);
    return "download";
  } catch {
    return "failed";
  }
}
