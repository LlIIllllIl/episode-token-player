export * from "./auth";
export * from "./catalog";
export * from "./idol";
export * from "./feed";
export * from "./fan";
export * from "./chat";

export interface ToastItem {
  id: number;
  message: string;
  tone: "ok" | "warn" | "error";
}
