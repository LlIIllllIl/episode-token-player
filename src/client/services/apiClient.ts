export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  keepalive?: boolean;
  /** SSE 等流式接口需要原始 Response，跳过 JSON 解析与超时计时器。 */
  rawResponse?: boolean;
}

export class ApiError extends Error {
  readonly statusCode: number;
  readonly retryAfterSeconds: number;
  readonly payload: unknown;

  constructor(message: string, statusCode: number, payload?: unknown, retryAfterSeconds = 0) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.payload = payload;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const DEFAULT_TIMEOUT_MS = 20000;

export type TokenReader = () => string;

export function createApiClient(getToken: TokenReader) {
  return async function apiRequest<T = unknown>(
    path: string,
    options: ApiRequestOptions = {},
  ): Promise<T> {
    const controller = new AbortController();
    const timeoutMs = options.rawResponse ? 0 : (options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const timer = timeoutMs > 0
      ? globalThis.setTimeout(() => controller.abort(new DOMException("请求超时", "TimeoutError")), timeoutMs)
      : null;
    const externalAbort = () => controller.abort(options.signal?.reason);
    if (options.signal) {
      if (options.signal.aborted) {
        controller.abort(options.signal.reason);
      } else {
        options.signal.addEventListener("abort", externalAbort, { once: true });
      }
    }

    try {
      const headers: Record<string, string> = {
        accept: "application/json",
      };
      const token = getToken();
      if (token) {
        headers.authorization = `Bearer ${encodeURIComponent(token)}`;
      }
      const init: RequestInit = {
        method: options.method || "GET",
        headers,
        signal: controller.signal,
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
      };
      if (options.keepalive) {
        init.keepalive = true;
      }
      if (options.body !== undefined) {
        headers["content-type"] = "application/json";
        init.body = JSON.stringify(options.body);
      }

      const response = await fetch(path, init);
      if (options.rawResponse) {
        if (!response.ok) {
          const text = await response.text().catch(() => "");
          let data: unknown = null;
          try {
            data = text ? JSON.parse(text) : null;
          } catch {
            data = null;
          }
          const message = (data as { message?: string } | null)?.message
            || `请求失败（${response.status}）`;
          const retryAfter = Number(response.headers.get("retry-after") || 0);
          throw new ApiError(message, response.status, data, Number.isFinite(retryAfter) ? retryAfter : 0);
        }
        return response as T;
      }
      const text = await response.text();
      let data: unknown = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      if (!response.ok) {
        const message = (data as { message?: string } | null)?.message
          || `请求失败（${response.status}）`;
        const retryAfter = Number(response.headers.get("retry-after") || 0);
        throw new ApiError(message, response.status, data, Number.isFinite(retryAfter) ? retryAfter : 0);
      }
      return data as T;
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      if (options.signal?.aborted) {
        throw error instanceof Error ? error : new DOMException("请求已取消", "AbortError");
      }
      if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new ApiError("网络请求超时，请稍后重试", 0, null);
      }
      throw new ApiError("暂时无法连接服务器，请稍后重试", 0, null);
    } finally {
      if (timer !== null) {
        globalThis.clearTimeout(timer);
      }
      options.signal?.removeEventListener("abort", externalAbort);
    }
  };
}

export function buildImportPath(detailUrl: string, sourceId?: string, dramaName?: string): string {
  const params = new URLSearchParams({ detailUrl });
  if (sourceId) {
    params.set("sourceId", sourceId);
  }
  if (dramaName) {
    params.set("dramaName", dramaName);
  }
  return `/api/import?${params.toString()}`;
}

export function errorStatusCode(error: unknown): number {
  return error instanceof ApiError ? error.statusCode : 0;
}
