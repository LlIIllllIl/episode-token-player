#!/usr/bin/env python3
"""通过 curl_cffi 访问源站，并为单个代理出口持久保存会话。"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import traceback
import urllib.parse
from typing import Any

from curl_cffi import requests


CHROME_ACCEPT = (
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,"
    "image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7"
)


class UpstreamError(Exception):
    def __init__(self, message: str, code: str = "EUPSTREAM") -> None:
        super().__init__(message)
        self.code = code


def normalize_proxy(raw_proxy: str) -> tuple[str, bool]:
    if not raw_proxy:
        return "", True

    parsed = urllib.parse.urlsplit(raw_proxy)
    if parsed.scheme not in {"http", "https"}:
        raise UpstreamError("代理仅支持 http:// 或 https://", "EPROXY_CONFIG")

    query = urllib.parse.parse_qs(parsed.query)
    insecure = (query.get("insecure") or [""])[0].lower() in {"1", "true"}
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, "", "", "")), not insecure


class UpstreamWorker:
    def __init__(self) -> None:
        self.search_origin = os.environ.get("SEARCH_ORIGIN", "https://tskscn.com").rstrip("/")
        self.impersonate = os.environ.get("UPSTREAM_CURL_IMPERSONATE", "chrome142").strip() or "chrome142"
        self.initial_cookie = os.environ.get("UPSTREAM_INITIAL_COOKIE", "").strip()
        self.node_binary = os.environ.get("NODE_BINARY", "node")
        try:
            configured_retries = int(os.environ.get("UPSTREAM_CDN_CHALLENGE_RETRIES", "2"))
        except ValueError:
            configured_retries = 2
        self.challenge_retries = max(1, min(3, configured_retries))
        self.sessions: dict[str, Any] = {}

    def get_session(self, proxy: str) -> Any:
        key = proxy or "direct"
        if key not in self.sessions:
            session = requests.Session(impersonate=self.impersonate)
            session.max_redirects = 5
            self.seed_initial_cookie(session)
            self.sessions[key] = session
        return self.sessions[key]

    def seed_initial_cookie(self, session: Any) -> None:
        host = urllib.parse.urlsplit(self.search_origin).hostname or ""
        for part in self.initial_cookie.split(";"):
            if "=" not in part:
                continue
            name, value = part.split("=", 1)
            session.cookies.set(name.strip(), value.strip(), domain=host, path="/")

    @staticmethod
    def build_headers(referer: str) -> dict[str, str]:
        headers = {
            "accept": CHROME_ACCEPT,
            "accept-language": "zh-CN,zh;q=0.9",
            "cache-control": "no-cache",
            "pragma": "no-cache",
            "priority": "u=0, i",
            "sec-ch-ua": '"Google Chrome";v="142", "Chromium";v="142", "Not_A Brand";v="99"',
            "sec-ch-ua-mobile": "?0",
            "sec-ch-ua-platform": '"macOS"',
            "sec-fetch-dest": "document",
            "sec-fetch-mode": "navigate",
            "sec-fetch-site": "same-origin" if referer else "none",
            "sec-fetch-user": "?1",
            "upgrade-insecure-requests": "1",
        }
        if referer:
            headers["referer"] = referer
        return headers

    def solve_cdndefend_cookie(self, html: str) -> str:
        script_match = re.search(r"<script[^>]*>([\s\S]*?)</script>", html, re.I)
        if not script_match:
            raise UpstreamError("CDN 验证页缺少可执行脚本", "ECDNDEFEND")

        # 禁止动态代码生成，仅提供挑战脚本计算 Cookie 所需的最小浏览器对象。
        node_code = r'''
const fs = require("fs");
const vm = require("vm");
const script = fs.readFileSync(0, "utf8");
let cookie = "";
const sandbox = {
  document: {
    set cookie(value) { cookie = String(value || ""); },
    get cookie() { return cookie; }
  },
  location: { reload() {} },
  setTimeout() {},
  clearTimeout() {},
  console: { log() {}, warn() {}, error() {} }
};
sandbox.window = sandbox;
const context = vm.createContext(sandbox, {
  codeGeneration: { strings: false, wasm: false }
});
vm.runInContext(script, context, { timeout: 3000 });
if (typeof sandbox.onload === "function") {
  vm.runInContext("window.onload()", context, { timeout: 3000 });
}
process.stdout.write(String(cookie || "").split(";")[0]);
'''
        try:
            result = subprocess.run(
                [self.node_binary, "--disallow-code-generation-from-strings", "-e", node_code],
                input=script_match.group(1),
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=6,
                check=False,
            )
        except (OSError, subprocess.TimeoutExpired) as error:
            raise UpstreamError(f"CDN 验证执行失败：{error}", "ECDNDEFEND") from error

        cookie_pair = result.stdout.strip()
        if result.returncode != 0 or "=" not in cookie_pair:
            message = result.stderr.strip() or "没有生成验证 Cookie"
            raise UpstreamError(f"CDN 验证失败：{message}", "ECDNDEFEND")
        return cookie_pair

    @staticmethod
    def set_cookie_pair(session: Any, raw_url: str, cookie_pair: str) -> None:
        name, value = cookie_pair.split("=", 1)
        host = urllib.parse.urlsplit(raw_url).hostname or ""
        session.cookies.set(name.strip(), value.strip(), domain=host, path="/")

    def request_once(
        self,
        url: str,
        proxy: str,
        referer: str,
        deadline: float,
        challenge_attempts: int = 0,
        seen_challenge_cookies: set[str] | None = None,
    ) -> dict[str, Any]:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise UpstreamError("目标请求超时", "ETIMEDOUT")

        clean_proxy, verify = normalize_proxy(proxy)
        session = self.get_session(clean_proxy)
        try:
            response = session.get(
                url,
                headers=self.build_headers(referer),
                proxy=clean_proxy or None,
                verify=verify,
                timeout=max(0.2, remaining),
                allow_redirects=True,
            )
        except Exception as error:  # curl_cffi 的异常类型会随底层错误变化
            raise UpstreamError(f"代理连接失败：{error}", "EPROXY_CONNECT") from error

        body = response.text
        is_challenge = response.status_code == 850 or re.search(r"cdndefend_js_cookie|Protected by cdndefend", body, re.I)
        if is_challenge:
            if challenge_attempts >= self.challenge_retries:
                raise UpstreamError("CDN 浏览器验证未通过", "ECDNDEFEND")
            cookie_pair = self.solve_cdndefend_cookie(body)
            seen_cookies = seen_challenge_cookies or set()
            if cookie_pair in seen_cookies:
                raise UpstreamError("CDN 浏览器验证未通过", "ECDNDEFEND")
            self.set_cookie_pair(session, str(response.url), cookie_pair)
            return self.request_once(
                url,
                clean_proxy,
                referer,
                deadline,
                challenge_attempts + 1,
                {*seen_cookies, cookie_pair},
            )

        if response.status_code == 702 or re.search(r"访问代码:\s*702|触发防火墙规则", body, re.I):
            rule_match = re.search(r"触发防火墙规则\((\d+)\)", body, re.I)
            rule_text = f"，规则 {rule_match.group(1)}" if rule_match else ""
            raise UpstreamError(f"目标站防火墙拦截请求（HTTP 702{rule_text}）", "EUPSTREAM_WAF")
        if response.status_code in {403, 429}:
            raise UpstreamError(f"目标站拒绝请求：HTTP {response.status_code}", "EUPSTREAM_WAF")
        if response.status_code >= 500:
            raise UpstreamError(f"目标站暂时不可用：HTTP {response.status_code}", "EUPSTREAM")

        return {
            "statusCode": response.status_code,
            "finalUrl": str(response.url),
            "body": body,
        }

    def fetch(self, url: str, proxy: str, options: dict[str, Any]) -> dict[str, Any]:
        timeout_ms = max(1000, int(options.get("timeoutMs") or 12000))
        referer = str(options.get("referer") or "")
        return self.request_once(url, proxy, referer, time.monotonic() + timeout_ms / 1000)


def write_response(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def main() -> int:
    worker = UpstreamWorker()
    # Node 侧只有收到 ready 才会发送真实请求；这里不访问根地址，也不触发任何上游探测。
    write_response({"type": "ready", "protocol": 1})
    for line in sys.stdin:
        request: dict[str, Any] = {}
        if not line.strip():
            continue
        try:
            request = json.loads(line)
            url = str(request.get("url") or "")
            if not url:
                raise UpstreamError("缺少请求 URL", "EBADREQUEST")
            options = request.get("options") if isinstance(request.get("options"), dict) else {}
            data = worker.fetch(url, str(request.get("proxy") or ""), options)
            write_response({"id": request.get("id"), "ok": True, **data})
        except UpstreamError as error:
            write_response({"id": request.get("id"), "ok": False, "code": error.code, "message": str(error)})
        except Exception as error:  # worker 边界统一返回，详细堆栈仅写 stderr
            traceback.print_exc(file=sys.stderr)
            write_response({"id": request.get("id"), "ok": False, "code": "EWORKER", "message": str(error)})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
