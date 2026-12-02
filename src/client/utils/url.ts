/**
 * 仅放行 http/https 外链，避免动态数据里的 javascript:/data: 进入 href。
 */
export function safeExternalUrl(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    return "";
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? raw : "";
  } catch {
    return "";
  }
}
