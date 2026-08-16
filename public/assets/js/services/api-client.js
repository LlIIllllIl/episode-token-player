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

    const response = await fetch(path, {
      method: options.method || "GET",
      headers,
      body,
      cache: "no-store",
      signal: options.signal,
    });

    if (options.rawResponse) {
      return response;
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok || data.ok === false) {
      throw new Error(data.message || "请求失败");
    }

    return data;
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
