#!/usr/bin/env node
"use strict";

const fs = require("fs");
const { maskProxy, nodeOriginCheck } = require("../src/server/services/node-upstream-client");

function parseArgs(argv) {
  const args = {
    limit: 20,
    proxyFile: "",
    proxies: [],
    searchOrigin: process.env.SEARCH_ORIGIN || "https://tskscn.com",
    timeoutMs: Number(process.env.NODE_ORIGIN_TIMEOUT_MS || process.env.UPSTREAM_REQUEST_TIMEOUT_MS || 25000),
    insecureTls: !/^(0|false)$/i.test(process.env.NODE_SEARCH_INSECURE_TLS || "1"),
  };

  for (let index = 2; index < argv.length; index += 1) {
    const current = argv[index];
    const next = argv[index + 1];

    if (current === "--limit") {
      args.limit = Number(next || args.limit);
      index += 1;
    } else if (current === "--proxy-file") {
      args.proxyFile = next || "";
      index += 1;
    } else if (current === "--proxy") {
      if (next) {
        args.proxies.push(next);
      }
      index += 1;
    } else if (current === "--origin") {
      args.searchOrigin = next || args.searchOrigin;
      index += 1;
    } else if (current === "--timeout-ms") {
      args.timeoutMs = Number(next || args.timeoutMs);
      index += 1;
    } else if (current === "--strict-tls") {
      args.insecureTls = false;
    } else if (current === "--insecure-tls") {
      args.insecureTls = true;
    }
  }

  return args;
}

function loadProxyItems(proxyFile, explicitProxies) {
  const items = explicitProxies.map((proxy) => ({ proxy, name: proxy }));

  if (proxyFile) {
    const payload = JSON.parse(fs.readFileSync(proxyFile, "utf8"));
    const rawItems = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.candidates)
        ? payload.candidates
        : Array.isArray(payload.proxies)
          ? payload.proxies
          : [];

    for (const item of rawItems) {
      if (typeof item === "string") {
        items.push({ proxy: item, name: item });
      } else if (item && typeof item.proxy === "string") {
        items.push({ ...item, name: String(item.name || item.proxy) });
      }
    }
  }

  const seen = new Set();
  return items.filter((item) => {
    if (!item.proxy || seen.has(item.proxy)) {
      return false;
    }

    seen.add(item.proxy);
    return true;
  });
}

async function main() {
  const args = parseArgs(process.argv);
  const items = loadProxyItems(args.proxyFile, args.proxies).slice(0, Math.max(1, args.limit));

  if (items.length === 0) {
    throw new Error("没有代理可测，请传 --proxy 或 --proxy-file");
  }

  for (const item of items) {
    const label = item.name || maskProxy(item.proxy);

    try {
      const result = await nodeOriginCheck({
        proxy: item.proxy,
        searchOrigin: args.searchOrigin,
        timeoutMs: args.timeoutMs,
        insecureTls: args.insecureTls,
        initialCookie: process.env.UPSTREAM_INITIAL_COOKIE || "",
      });
      console.log(JSON.stringify({ proxy: item.proxy, name: label, mode: "status-200", ...result }, null, 2));
    } catch (error) {
      console.log(
        JSON.stringify(
          {
            proxy: item.proxy,
            name: label,
            mode: "status-200",
            ok: false,
            message: error.message,
          },
          null,
          2,
        ),
      );
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
