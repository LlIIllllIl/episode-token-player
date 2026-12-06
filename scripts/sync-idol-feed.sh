#!/usr/bin/env bash
# 调用站内同步接口，拉取所有已启用的动态订阅源。
# 由 systemd timer 触发，也可手动执行：
#   bash scripts/sync-idol-feed.sh                           # 同步全部启用源
#   bash scripts/sync-idol-feed.sh --exclude-formats apify   # 仅同步非 Apify 源（每小时定时器）
#   bash scripts/sync-idol-feed.sh --formats apify           # 仅同步 Apify 源（每 2 小时定时器）
#
# 安全约定：
# - 不 source .runtime.env，避免把配置当作 shell 脚本执行；
# - Token 不进入 curl 的 argv，而是通过 curl --config - 从 stdin 读取；
# - 环境变量缺失时（本地手动执行），用 node + dotenv 读取 .runtime.env。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
ENV_FILE="${ENV_FILE:-$APP_DIR/.runtime.env}"
NODE_BIN="${NODE_BIN:-node}"

if ! command -v "$NODE_BIN" >/dev/null 2>&1; then
  echo "找不到 node（可通过 NODE_BIN 指定绝对路径），无法调用同步接口" >&2
  exit 1
fi

FORMATS_CSV=""
EXCLUDE_FORMATS_CSV=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --formats)
      if [[ $# -lt 2 ]]; then
        echo "--formats 缺少参数值" >&2
        exit 2
      fi
      FORMATS_CSV="$2"
      shift 2
      ;;
    --exclude-formats)
      if [[ $# -lt 2 ]]; then
        echo "--exclude-formats 缺少参数值" >&2
        exit 2
      fi
      EXCLUDE_FORMATS_CSV="$2"
      shift 2
      ;;
    *)
      echo "不支持的参数：$1" >&2
      exit 2
      ;;
  esac
done

# node 读取环境变量（或 .runtime.env），并生成不含明文 Token 的 curl 配置。
CONFIG_JS=$(cat <<'NODE'
const path = require("node:path");
const appDir = process.argv[1];
const envFile = process.argv[2];
const formatsCsv = process.argv[3] || "";
const excludeFormatsCsv = process.argv[4] || "";

// systemd 会通过 EnvironmentFile 注入变量；本地手动执行时再回退到 dotenv。
// dotenv 默认不覆盖已有变量，因此这里只在任一必需变量缺失时读取。
if (!process.env.PLAYER_TOKEN || !process.env.HOST || !process.env.PORT) {
  try {
    // quiet: dotenv v17 默认会向 stdout 打印注入提示，会污染 curl 配置流。
    require(path.join(appDir, "node_modules", "dotenv")).config({ path: envFile, quiet: true });
  } catch (error) {
    // dotenv 缺失或文件不可读时保持原环境，随后给出明确的 Token 缺失提示。
  }
}

const token = process.env.PLAYER_TOKEN || "";
if (!token) {
  console.error("PLAYER_TOKEN 未配置，无法调用同步接口");
  process.exit(1);
}

let host = process.env.HOST || "127.0.0.1";
if (host === "" || host === "0.0.0.0" || host === "::" || host === "[::]") {
  host = "127.0.0.1";
}
// 裸 IPv6 地址必须加方括号才能拼进 URL。
if (host.includes(":") && !host.startsWith("[")) {
  host = "[" + host + "]";
}
const port = process.env.PORT || "3000";
const url = "http://" + host + ":" + port + "/api/idol-feed/sync";
const encoded = encodeURIComponent(token);

const payload = {};
const parseCsv = (raw) => raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const formats = parseCsv(formatsCsv);
const excludeFormats = parseCsv(excludeFormatsCsv);
if (formats.length > 0) {
  payload.formats = formats;
}
if (excludeFormats.length > 0) {
  payload.excludeFormats = excludeFormats;
}
const lines = [
  "url = " + JSON.stringify(url),
  "header = " + JSON.stringify("Authorization: Bearer " + encoded),
  "header = \"Content-Type: application/json\"",
  "data = " + JSON.stringify(JSON.stringify(payload)),
  ""
];
process.stdout.write(lines.join("\n"));
NODE
)

# node 校验接口响应：ok 必须为 true，且不允许任何订阅源处于 error 状态。
PARSE_JS=$(cat <<'NODE'
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  raw += chunk;
});
process.stdin.on("end", () => {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    console.error("同步接口返回的不是合法 JSON：" + raw.slice(0, 200));
    process.exit(2);
  }
  if (!data || data.ok !== true) {
    console.error("同步接口返回失败：" + String((data && data.message) || "unknown error"));
    process.exit(1);
  }
  const results = Array.isArray(data.results) ? data.results : [];
  const failed = results.filter((item) => item && item.status === "error");
  if (failed.length > 0) {
    console.error("以下订阅源同步失败：");
    for (const item of failed) {
      console.error("- " + String(item.sourceId || "unknown") + ": " + String(item.error || "unknown error"));
    }
    process.exit(1);
  }
  const okCount = results.filter((item) => item && item.status === "ok").length;
  console.log("同步成功：" + okCount + "/" + results.length + " 个订阅源正常");
});
NODE
)

echo "==> $(date '+%Y-%m-%dT%H:%M:%S%z') 开始同步动态订阅源"

# 先由 node 生成 curl 配置：配置缺失时直接退出 1，避免把空配置喂给 curl 产生误导报错。
CURL_CONFIG="$("$NODE_BIN" -e "$CONFIG_JS" "$APP_DIR" "$ENV_FILE" "$FORMATS_CSV" "$EXCLUDE_FORMATS_CSV")"

set +e
RESPONSE="$(printf '%s\n' "$CURL_CONFIG" \
  | curl --config - \
    --fail-with-body --silent --show-error \
    --max-time 300 --connect-timeout 10 --retry 3 --retry-connrefused)"
CURL_STATUS=$?
set -e
unset CURL_CONFIG

printf '%s\n' "$RESPONSE"

# 即使 HTTP 状态失败也尝试解析响应体，输出接口返回的具体原因。
PARSE_STATUS=0
if [[ -n "$RESPONSE" ]]; then
  printf '%s' "$RESPONSE" | "$NODE_BIN" -e "$PARSE_JS" || PARSE_STATUS=$?
fi

if [[ "$CURL_STATUS" -ne 0 ]]; then
  echo "==> 同步请求失败（curl exit ${CURL_STATUS}）" >&2
  exit "$CURL_STATUS"
fi
if [[ -z "$RESPONSE" ]]; then
  echo "==> 同步接口未返回内容" >&2
  exit 2
fi
if [[ "$PARSE_STATUS" -ne 0 ]]; then
  exit "$PARSE_STATUS"
fi

echo "==> $(date '+%Y-%m-%dT%H:%M:%S%z') 同步完成"
