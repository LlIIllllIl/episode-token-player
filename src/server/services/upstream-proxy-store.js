"use strict";

function normalizeProxyItem(item) {
  if (typeof item === "string") {
    const proxy = item.trim();
    return proxy ? { proxy, name: "" } : null;
  }

  if (item && typeof item.proxy === "string") {
    const proxy = item.proxy.trim();
    return proxy
      ? {
          ...item,
          proxy,
          name: String(item.name || ""),
        }
      : null;
  }

  return null;
}

function createUpstreamProxyStore({
  upstreamProxy,
  upstreamProxyRegion,
  upstreamProxyRequired,
}) {
  const fallbackProxies = String(upstreamProxy || "")
    .split(",")
    .map((proxy) => normalizeProxyItem(proxy))
    .filter(Boolean);
  function getProxies() {
    if (fallbackProxies.length === 0 && upstreamProxyRequired) {
      throw new Error(`当前没有可用${upstreamProxyRegion || ""}代理，请先运行维护脚本刷新代理`);
    }

    if (fallbackProxies.length === 0) {
      return [{ proxy: "", name: "直连" }];
    }

    return fallbackProxies;
  }

  return {
    getProxies,
  };
}

module.exports = {
  createUpstreamProxyStore,
};
