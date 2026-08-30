"use strict";

const path = require("path");
const { spawn } = require("child_process");
const { NodeUpstreamError } = require("./node-upstream-client");

const WORKER_PROTOCOL_VERSION = 1;

function abortedError() {
  return new NodeUpstreamError("代理请求已取消", "EABORT");
}

class CurlCffiWorker {
  constructor(config, proxy, spawnImpl) {
    this.config = config;
    this.proxy = proxy;
    this.spawnImpl = spawnImpl || spawn;
    this.child = null;
    this.closed = false;
    this.stdoutBuffer = "";
    this.stderrBuffer = "";
    this.current = null;
    // 已被调用方取消、但 worker 仍在串行处理的请求；响应到达后按 id 丢弃。
    this.abandoned = new Map();
    this.nextId = 1;
    this.queue = Promise.resolve();
    this.ready = false;
    this.readyPromise = null;
    this.readyResolve = null;
    this.readyReject = null;
    this.readyTimer = null;
    this.readyTimeoutMs = Math.max(100, Number(config.upstreamWorkerReadyTimeoutMs || 5000));
  }

  ensureProcess() {
    if (this.child || this.closed) {
      return;
    }

    const workerPath = path.join(this.config.rootDir, "src/server/python/upstream_worker.py");
    const child = this.spawnImpl(this.config.upstreamPythonPath || "python3", [workerPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        NODE_BINARY: process.execPath,
        SEARCH_ORIGIN: this.config.searchOrigin,
        UPSTREAM_CURL_IMPERSONATE: this.config.upstreamCurlImpersonate || "chrome142",
        UPSTREAM_INITIAL_COOKIE: this.config.upstreamInitialCookie || "",
        UPSTREAM_CDN_CHALLENGE_RETRIES: String(this.config.upstreamCdnChallengeRetries || 2),
      },
    });

    this.child = child;
    this.stdoutBuffer = "";
    this.stderrBuffer = "";
    this.ready = false;
    this.readyPromise = new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    // 没有调用方继续等待时也要消费拒绝，避免 worker 异步退出造成未处理 Promise。
    this.readyPromise.catch(() => {});
    this.readyTimer = setTimeout(() => {
      const error = new NodeUpstreamError("curl_cffi worker ready 握手超时", "EWORKER_READY_TIMEOUT");
      this.rejectReady(error);
      this.killChild("SIGKILL");
    }, this.readyTimeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.handleStdout(chunk));
    child.stderr.on("data", (chunk) => {
      this.stderrBuffer = `${this.stderrBuffer}${chunk}`.slice(-4000);
    });
    child.on("error", (error) => this.handleExit(child, error));
    child.on("exit", (code, signal) => {
      const detail = this.stderrBuffer.trim();
      const suffix = detail ? `：${detail}` : signal ? `：signal ${signal}` : `：exit ${code}`;
      this.handleExit(child, new NodeUpstreamError(`curl_cffi worker 已退出${suffix}`, "EWORKER_EXIT"));
    });
  }

  handleStdout(chunk) {
    this.stdoutBuffer += chunk;
    let lineEnd = this.stdoutBuffer.indexOf("\n");

    while (lineEnd >= 0) {
      const line = this.stdoutBuffer.slice(0, lineEnd).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(lineEnd + 1);
      if (line) {
        this.handleLine(line);
      }
      lineEnd = this.stdoutBuffer.indexOf("\n");
    }
  }

  handleLine(line) {
    let payload;
    try {
      payload = JSON.parse(line);
    } catch {
      const error = new NodeUpstreamError("curl_cffi worker 返回了无效 JSON", "EWORKER_PROTOCOL");
      if (!this.ready) {
        this.rejectReady(error);
      }
      this.failCurrent(error, true);
      return;
    }

    if (payload?.type === "ready") {
      if (this.ready) {
        const error = new NodeUpstreamError("curl_cffi worker 重复发送 ready 握手", "EWORKER_PROTOCOL");
        this.failCurrent(error, false);
        this.killChild("SIGKILL");
        return;
      }
      if (payload.protocol !== WORKER_PROTOCOL_VERSION) {
        const error = new NodeUpstreamError("curl_cffi worker 协议版本不兼容", "EWORKER_PROTOCOL");
        this.rejectReady(error);
        this.killChild("SIGKILL");
        return;
      }
      this.resolveReady();
      return;
    }

    if (!this.ready) {
      const error = new NodeUpstreamError("curl_cffi worker 未完成 ready 握手", "EWORKER_PROTOCOL");
      this.rejectReady(error);
      this.killChild("SIGKILL");
      return;
    }

    if (!this.current || payload.id !== this.current.id) {
      // 竞速落败后被取消的请求：worker 跑完保住出口 Session 的 Cookie，响应直接丢弃。
      this.settleAbandoned(payload.id);
      return;
    }

    if (payload.ok) {
      this.finishCurrent(null, {
        statusCode: payload.statusCode,
        finalUrl: payload.finalUrl,
        body: payload.body,
      });
      return;
    }

    this.finishCurrent(new NodeUpstreamError(payload.message || "curl_cffi 请求失败", payload.code || "EUPSTREAM"));
  }

  settleAbandoned(id) {
    const entry = this.abandoned.get(id);
    if (!entry) {
      return;
    }
    clearTimeout(entry.watchdog);
    this.abandoned.delete(id);
  }

  clearAbandoned() {
    for (const entry of this.abandoned.values()) {
      clearTimeout(entry.watchdog);
    }
    this.abandoned.clear();
  }

  handleExit(child, error) {
    if (this.child !== child) {
      return;
    }

    this.child = null;
    this.clearAbandoned();
    const wasReady = this.ready;
    this.ready = false;
    if (!wasReady) {
      this.rejectReady(error);
    }
    this.failCurrent(error, false);
  }

  resolveReady() {
    if (this.ready) {
      return;
    }

    this.ready = true;
    clearTimeout(this.readyTimer);
    this.readyTimer = null;
    const resolve = this.readyResolve;
    this.readyResolve = null;
    this.readyReject = null;
    this.readyPromise = null;
    resolve?.();
  }

  rejectReady(error) {
    clearTimeout(this.readyTimer);
    this.readyTimer = null;
    const reject = this.readyReject;
    this.readyResolve = null;
    this.readyReject = null;
    this.readyPromise = null;
    this.ready = false;
    reject?.(error);
  }

  waitUntilReady(signal) {
    if (this.ready) {
      return Promise.resolve();
    }
    if (signal?.aborted) {
      return Promise.reject(abortedError());
    }
    const readyPromise = this.readyPromise;
    if (!readyPromise) {
      return Promise.reject(new NodeUpstreamError("curl_cffi worker 未启动", "EWORKER_EXIT"));
    }
    if (!signal) {
      return readyPromise;
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(abortedError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      readyPromise.then(
        () => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          resolve();
        },
        (error) => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          reject(error);
        },
      );
    });
  }

  finishCurrent(error, value) {
    const current = this.current;
    if (!current) {
      return;
    }

    this.current = null;
    clearTimeout(current.timer);
    current.signal?.removeEventListener("abort", current.onAbort);
    if (error) {
      current.reject(error);
    } else {
      current.resolve(value);
    }
  }

  killChild(signal) {
    const child = this.child;
    if (!child) {
      return;
    }

    this.child = null;
    this.clearAbandoned();
    if (!this.ready) {
      this.rejectReady(new NodeUpstreamError("curl_cffi worker 已停止", "EWORKER_EXIT"));
    }
    child.kill(signal);
  }

  failCurrent(error, restartWorker) {
    this.finishCurrent(error);
    if (restartWorker) {
      this.killChild("SIGKILL");
    }
  }

  request(rawUrl, options = {}) {
    const execute = () => this.requestNow(rawUrl, options);
    const result = this.queue.then(execute, execute);
    this.queue = result.catch(() => {});
    return result;
  }

  async requestNow(rawUrl, options) {
    if (this.closed) {
      return Promise.reject(new NodeUpstreamError("curl_cffi worker 已关闭", "EWORKER_CLOSED"));
    }
    if (options.signal?.aborted) {
      return Promise.reject(abortedError());
    }

    this.ensureProcess();
    await this.waitUntilReady(options.signal);
    if (this.closed) {
      throw new NodeUpstreamError("curl_cffi worker 已关闭", "EWORKER_CLOSED");
    }
    if (options.signal?.aborted) {
      throw abortedError();
    }

    const id = this.nextId++;
    const timeoutMs = Math.max(1000, Number(options.timeoutMs || 12000));

    return new Promise((resolve, reject) => {
      // 取消只解除调用方等待：worker 串行跑完该请求以保留出口 Session 的 Cookie。
      const onAbort = () => {
        if (this.current?.id !== id) {
          return;
        }

        const deadlineMs = Date.now() + timeoutMs + 3000;
        // 看门狗兜底：被弃请求始终没有响应说明 worker 已卡死，仍需回收进程。
        const watchdog = setTimeout(() => {
          const entry = this.abandoned.get(id);
          if (!entry || entry.watchdog !== watchdog) {
            return;
          }
          this.abandoned.delete(id);
          console.warn("curl_cffi worker 处理已取消请求时无响应，回收该 worker");
          this.killChild("SIGKILL");
        }, timeoutMs + 3000);
        this.abandoned.set(id, { watchdog, deadlineMs });
        this.finishCurrent(abortedError());
      };
      // worker 串行处理：在途已取消请求要先排空，硬超时须把这段排队时间计入，
      // 否则会提前 SIGKILL 仍在正常工作的 worker。
      let queuedDrainMs = 0;
      for (const pending of this.abandoned.values()) {
        queuedDrainMs = Math.max(queuedDrainMs, pending.deadlineMs - Date.now());
      }
      const timer = setTimeout(
        () => this.failCurrent(new NodeUpstreamError("curl_cffi worker 响应超时", "ETIMEDOUT"), true),
        Math.max(0, queuedDrainMs) + timeoutMs + 3000,
      );
      this.current = { id, onAbort, reject, resolve, signal: options.signal, timer };
      options.signal?.addEventListener("abort", onAbort, { once: true });

      const payload = JSON.stringify({
        id,
        url: rawUrl,
        proxy: this.proxy,
        options: {
          referer: options.referer || "",
          timeoutMs,
        },
      });
      this.child.stdin.write(`${payload}\n`, (error) => {
        if (error) {
          this.failCurrent(new NodeUpstreamError(`写入 curl_cffi worker 失败：${error.message}`, "EWORKER_IO"), true);
        }
      });
    });
  }

  close() {
    this.closed = true;
    this.failCurrent(new NodeUpstreamError("curl_cffi worker 已关闭", "EWORKER_CLOSED"), false);
    this.rejectReady(new NodeUpstreamError("curl_cffi worker 已关闭", "EWORKER_CLOSED"));
    this.killChild("SIGTERM");
  }

  retire() {
    this.closed = true;
    if (!this.current && !this.ready) {
      this.rejectReady(new NodeUpstreamError("curl_cffi worker 已关闭", "EWORKER_CLOSED"));
    }
    void this.queue.finally(() => {
      this.killChild("SIGTERM");
    });
  }

  async prewarm() {
    if (this.closed) {
      throw new NodeUpstreamError("curl_cffi worker 已关闭", "EWORKER_CLOSED");
    }
    this.ensureProcess();
    await this.waitUntilReady();
    return this.proxy || "";
  }
}

function createCurlCffiClient(config, { spawnImpl } = {}) {
  const workers = new Map();

  function getWorker(proxy) {
    const key = proxy || "direct";
    if (!workers.has(key)) {
      workers.set(key, new CurlCffiWorker(config, proxy, spawnImpl));
    }
    return workers.get(key);
  }

  return {
    requestText(rawUrl, options = {}) {
      return getWorker(options.proxy || "").request(rawUrl, options);
    },
    prewarm(proxies = []) {
      const values = (Array.isArray(proxies) ? proxies : [proxies])
        .map((item) => typeof item === "string" ? item : item?.proxy || "")
        .map((proxy) => String(proxy || "").trim())
        .filter((proxy, index, items) => items.indexOf(proxy) === index);
      return Promise.all(values.map((proxy) => getWorker(proxy).prewarm()));
    },
    reset(proxy = null) {
      if (proxy !== null) {
        const key = proxy || "direct";
        workers.get(key)?.retire();
        workers.delete(key);
        return;
      }

      for (const worker of workers.values()) {
        worker.retire();
      }
      workers.clear();
    },
    close() {
      for (const worker of workers.values()) {
        worker.close();
      }
      workers.clear();
    },
  };
}

module.exports = {
  createCurlCffiClient,
};
