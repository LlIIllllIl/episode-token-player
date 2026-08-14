#!/usr/bin/env python3
"""用与线上请求一致的 curl_cffi 会话验证单个 Mihomo 节点。"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.parse
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT_DIR / "src/server/python"))

from upstream_worker import UpstreamError, UpstreamWorker  # noqa: E402


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--proxy", required=True)
    parser.add_argument("--keyword", required=True)
    parser.add_argument("--origin", default="https://tskscn.com")
    parser.add_argument("--timeout-ms", type=int, default=12000)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    origin = args.origin.rstrip("/")
    search_url = (
        f"{origin}/mobile/search/-------------.html?"
        f"wd={urllib.parse.quote(args.keyword.strip())}&submit="
    )
    worker = UpstreamWorker()
    started_at = time.monotonic()

    try:
        worker.fetch(f"{origin}/", args.proxy, {"referer": "", "timeoutMs": args.timeout_ms})
        result = worker.fetch(
            search_url,
            args.proxy,
            {"referer": f"{origin}/", "timeoutMs": args.timeout_ms},
        )
        body = str(result.get("body") or "")
        count = len(re.findall(r'class=["\'][^"\']*hl-item-div', body, re.I))
        first_match = re.search(
            r'<div[^>]*class=["\'][^"\']*hl-item-title[^"\']*["\'][\s\S]*?'
            r'<a\b[^>]*?(?:title=["\']([^"\']+)["\'])?[^>]*>([\s\S]*?)</a>',
            body,
            re.I,
        )
        first = ""
        if first_match:
            first = first_match.group(1) or re.sub(r"<[^>]+>", "", first_match.group(2)).strip()
        payload = {
            "ok": count > 0,
            "count": count,
            "first": first,
            "ms": round((time.monotonic() - started_at) * 1000),
        }
        print(json.dumps(payload, ensure_ascii=False))
        return 0 if payload["ok"] else 1
    except UpstreamError as error:
        print(
            json.dumps(
                {
                    "ok": False,
                    "code": error.code,
                    "message": str(error),
                    "ms": round((time.monotonic() - started_at) * 1000),
                },
                ensure_ascii=False,
            )
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
