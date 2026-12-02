/**
 * 仅放行 http/https 外链，避免动态数据里的 javascript:/data: 进入 href。
 * 带账号凭据（user:pass@host）的地址同样拒绝，防止钓鱼式伪装链接。
 */
export function safeExternalUrl(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    return "";
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "";
    }
    if (parsed.username || parsed.password) {
      return "";
    }
    return raw;
  } catch {
    return "";
  }
}
