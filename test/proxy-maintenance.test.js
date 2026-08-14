"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const MAINTENANCE_SCRIPT = path.join(PROJECT_ROOT, "scripts", "refresh-mihomo-provider.sh");

function writeExecutable(file, content) {
  fs.writeFileSync(file, content, { mode: 0o755 });
}

function createHarness(t, { currentProvider, downloadedProvider, mihomoExit = 0, selectorExit = 0 }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "episode-mihomo-maintenance-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const binDir = path.join(root, "bin");
  const providerFile = path.join(root, "providers", "igg.yaml");
  const downloadFile = path.join(root, "download.yaml");
  const configFile = path.join(root, "episode-config.yaml");
  const checkFile = path.join(root, "provider-last-check");
  const selectorLog = path.join(root, "selector.log");
  const selectionFile = path.join(root, "episode-selection.json");
  const restoreSnapshot = path.join(root, "restore-snapshot.json");
  fs.mkdirSync(path.dirname(providerFile), { recursive: true });
  fs.mkdirSync(binDir);
  fs.writeFileSync(providerFile, currentProvider);
  fs.writeFileSync(downloadFile, downloadedProvider);
  fs.writeFileSync(configFile, "rules:\n  - MATCH,DIRECT\n");
  fs.writeFileSync(selectionFile, '{"hedgeNodes":["old-node"]}\n');

  const curlBinary = path.join(binDir, "curl");
  const mihomoBinary = path.join(binDir, "mihomo");
  const selectorCommand = path.join(binDir, "selector");
  const flockBinary = path.join(binDir, "flock");
  const systemctlBinary = path.join(binDir, "systemctl");

  writeExecutable(
    curlBinary,
    `#!/usr/bin/env bash
set -euo pipefail
output=""
previous=""
for argument in "$@"; do
  if [[ "$previous" == "-o" ]]; then output="$argument"; fi
  previous="$argument"
done
if [[ -n "$output" ]]; then
  cp "$FAKE_DOWNLOAD_FILE" "$output"
fi
`,
  );
  writeExecutable(mihomoBinary, `#!/usr/bin/env bash\nexit "${mihomoExit}"\n`);
  writeExecutable(
    selectorCommand,
    `#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_SELECTOR_LOG"
if [[ "$*" == *"--restore-state"* ]]; then
  cp "$FAKE_SELECTION_FILE" "$FAKE_RESTORE_SNAPSHOT"
  exit 0
fi
if [[ "${selectorExit}" != "0" ]]; then
  printf '%s\n' '{"hedgeNodes":["new-node"]}' > "$FAKE_SELECTION_FILE"
fi
exit "${selectorExit}"
`,
  );
  writeExecutable(flockBinary, "#!/usr/bin/env bash\nexit 0\n");
  writeExecutable(systemctlBinary, "#!/usr/bin/env bash\nexit 0\n");

  function run() {
    return spawnSync("bash", [MAINTENANCE_SCRIPT], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
      timeout: 5000,
      env: {
        ...process.env,
        CURL_BINARY: curlBinary,
        FAKE_DOWNLOAD_FILE: downloadFile,
        FAKE_SELECTION_FILE: selectionFile,
        FAKE_SELECTOR_LOG: selectorLog,
        FAKE_RESTORE_SNAPSHOT: restoreSnapshot,
        FLOCK_BINARY: flockBinary,
        MIHOMO_API_WAIT_SECONDS: "1",
        MIHOMO_BINARY: mihomoBinary,
        MIHOMO_CONFIG_FILE: configFile,
        MIHOMO_HOME: root,
        MIHOMO_PROVIDER_FILE: providerFile,
        MIHOMO_PROVIDER_OWNER: "",
        MIHOMO_REFRESH_CHECK_FILE: checkFile,
        MIHOMO_REFRESH_LOCK_FILE: path.join(root, "refresh.lock"),
        MIHOMO_SELECTOR_COMMAND: selectorCommand,
        MIHOMO_SELECTOR_LOCK_FILE: path.join(root, "selector.lock"),
        MIHOMO_SELECTION_FILE: selectionFile,
        MIHOMO_SERVICE_NAME: "fake-mihomo.service",
        MIHOMO_SUBSCRIPTION_URL: "https://subscription.invalid/provider",
        SYSTEMCTL_BINARY: systemctlBinary,
      },
    });
  }

  return { checkFile, providerFile, restoreSnapshot, run, selectionFile, selectorLog };
}

const PROVIDER_A = "proxies:\n  - name: node-a\n    type: http\n    server: 127.0.0.1\n    port: 8080\n";
const PROVIDER_B = "proxies:\n  - name: node-b\n    type: http\n    server: 127.0.0.2\n    port: 8080\n";

test("订阅未变化时仍执行严格目标站验证并记录成功时间", (t) => {
  const harness = createHarness(t, { currentProvider: PROVIDER_A, downloadedProvider: PROVIDER_A });

  const result = harness.run();

  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(harness.checkFile), true);
  assert.match(fs.readFileSync(harness.selectorLog, "utf8"), /--require-verified/);
});

test("候选 provider 无法被 Mihomo 加载时自动恢复旧文件", (t) => {
  const harness = createHarness(t, {
    currentProvider: PROVIDER_A,
    downloadedProvider: PROVIDER_B,
    mihomoExit: 1,
  });

  const result = harness.run();

  assert.notEqual(result.status, 0);
  assert.equal(fs.readFileSync(harness.providerFile, "utf8"), PROVIDER_A);
  assert.equal(fs.readFileSync(harness.selectionFile, "utf8"), '{"hedgeNodes":["old-node"]}\n');
  assert.equal(fs.readFileSync(harness.restoreSnapshot, "utf8"), '{"hedgeNodes":["old-node"]}\n');
  assert.equal(fs.existsSync(harness.checkFile), false);
});

test("新 provider 未通过目标站验证时回滚且不更新时间戳", (t) => {
  const harness = createHarness(t, {
    currentProvider: PROVIDER_A,
    downloadedProvider: PROVIDER_B,
    selectorExit: 1,
  });

  const result = harness.run();

  assert.notEqual(result.status, 0);
  assert.equal(fs.readFileSync(harness.providerFile, "utf8"), PROVIDER_A);
  assert.equal(fs.readFileSync(harness.selectionFile, "utf8"), '{"hedgeNodes":["old-node"]}\n');
  assert.equal(fs.readFileSync(harness.restoreSnapshot, "utf8"), '{"hedgeNodes":["old-node"]}\n');
  assert.equal(fs.existsSync(harness.checkFile), false);
});
