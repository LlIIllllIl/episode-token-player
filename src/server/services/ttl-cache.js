"use strict";

function createTtlCache({ ttlMs, staleTtlMs = 0, maxSize = 200 }) {
  const store = new Map();
  const pending = new Map();

  function now() {
    return Date.now();
  }

  function trim() {
    while (store.size > maxSize) {
      store.delete(store.keys().next().value);
    }
  }

  function get(key) {
    const item = store.get(key);

    if (!item) {
      return null;
    }

    if (item.expiresAt <= now()) {
      // 过期但仍在 stale 窗口内的条目保留在 store 中，仅供 remember 的 SWR 回旧值；
      // 普通 get 与无 stale 配置的缓存行为不变：过期即删。
      if (staleTtlMs <= 0 || item.staleExpiresAt <= now()) {
        store.delete(key);
      }
      return null;
    }

    return item.value;
  }

  function set(key, value) {
    const expiresAt = now() + ttlMs;
    store.delete(key);
    store.set(key, {
      value,
      expiresAt,
      staleExpiresAt: expiresAt + Math.max(0, staleTtlMs),
    });
    trim();
    return value;
  }

  async function remember(key, loader) {
    const currentTime = now();
    const item = store.get(key);

    if (item && item.expiresAt > currentTime) {
      return item.value;
    }

    // SWR：值刚过期但仍在 stale 窗口内时，立即返回旧值，不等后台刷新；
    // 刷新单飞，失败时旧值保留在 store 中，下次访问会再次尝试。
    if (item && staleTtlMs > 0 && item.staleExpiresAt > currentTime) {
      if (!pending.has(key)) {
        const refresh = Promise.resolve()
          .then(loader)
          .then((value) => set(key, value))
          .finally(() => pending.delete(key));
        pending.set(key, refresh);
        void refresh.catch(() => {});
      }

      return item.value;
    }

    if (pending.has(key)) {
      return pending.get(key);
    }

    const task = Promise.resolve()
      .then(loader)
      .then((value) => set(key, value))
      .finally(() => pending.delete(key));

    pending.set(key, task);
    return task;
  }

  // 用于丢弃「这次加载虽然成功、但结果不可信」的条目。典型场景：上游降级后
  // 返回了一个合法的空结果，如果留在缓存里，真实数据恢复前用户会一直看到空。
  function remove(key) {
    store.delete(key);
    return true;
  }

  return {
    get,
    remember,
    remove,
    set,
  };
}

module.exports = {
  createTtlCache,
};
