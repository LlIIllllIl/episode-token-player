export function createApiClient(getToken) {
  return async function apiRequest(path, options = {}) {
    const token = getToken() || "";
    const headers = {
      Authorization: `Bearer ${encodeURIComponent(token)}`,
      ...options.headers,
    };
    let body;

    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    const controller = new AbortController();
    const abort = () => controller.abort(options.signal?.reason);
    if (!options.rawResponse) options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    // 聊天流由后端空闲超时管理；普通 JSON 请求含读取响应体总共最多 15 秒。
    const timeoutMs = options.timeoutMs ?? (options.rawResponse ? 0 : 15000);
    let timedOut = false;
    const timer = timeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs) : null;
    try {
      const response = await fetch(path, {
        method: options.method || "GET",
        headers,
        body,
        cache: "no-store",
        keepalive: Boolean(options.keepalive),
        signal: options.rawResponse ? options.signal : controller.signal,
      });
      if (options.rawResponse) return response;
      const data = await response.json().catch((error) => {
        if (controller.signal.aborted) throw error;
        return {};
      });
      if (!response.ok || data.ok === false) {
        const error = new Error(data.message || "请求失败");
        error.statusCode = response.status;
        throw error;
      }
      return data;
    } catch (error) {
      if (timedOut && !options.signal?.aborted) {
        const timeoutError = new Error("加载超时，请重试或切换播放源");
        timeoutError.name = "TimeoutError";
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
    }
  };
}

export function buildImportPath(detailUrl, sourceId = "", dramaName = "") {
  const params = new URLSearchParams({
    detailUrl: String(detailUrl || ""),
    sourceId: String(sourceId || ""),
  });
  const normalizedDramaName = String(dramaName || "").trim();

  if (normalizedDramaName) {
    params.set("dramaName", normalizedDramaName);
  }

  return `/api/import?${params.toString()}`;
}
