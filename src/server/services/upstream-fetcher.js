"use strict";

const { NodeUpstreamError, requestText } = require("./node-upstream-client");

function createUpstreamError(message, code = "EUPSTREAM") {
  return new NodeUpstreamError(message, code);
}

function errorMessage(error) {
  return String(error?.message || error || "");
}

function createNodeUpstreamFetcher(config, dependencies = {}) {
  const requestTextImpl = dependencies.requestText || requestText;
  const timeoutMs = Number(config.upstreamRequestTimeoutMs || process.env.UPSTREAM_REQUEST_TIMEOUT_MS || 25000);
  const insecureTls = !/^(0|false)$/i.test(
    String(config.upstreamNodeInsecureTls ?? process.env.UPSTREAM_NODE_INSECURE_TLS ?? "1"),
  );

  async function requestOnce(rawUrl, options = {}) {
    if (options.signal?.aborted) {
      throw createUpstreamError("上游请求已取消", "EABORT");
    }

    const requestTimeoutMs = Math.max(1000, Number(options.timeoutMs || timeoutMs));

    try {
      return await requestTextImpl(rawUrl, {
        timeoutMs: requestTimeoutMs,
        insecureTls,
        signal: options.signal,
      });
    } catch (error) {
      if (error instanceof NodeUpstreamError) {
        throw error;
      }
      throw createUpstreamError(`上游直连失败：${errorMessage(error)}`);
    }
  }

  async function fetchText(rawUrl, options = {}) {
    return requestOnce(rawUrl, options);
  }

  return {
    fetchText,
  };
}

function createUpstreamFetcher(config) {
  return createNodeUpstreamFetcher(config);
}

module.exports = {
  createNodeUpstreamFetcher,
  createUpstreamFetcher,
};
