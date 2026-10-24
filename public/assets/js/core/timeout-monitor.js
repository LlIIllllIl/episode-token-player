export function createTimeoutMonitor(timeoutMs, onTimeout) {
  let timer = null;
  function stop() {
    clearTimeout(timer);
    timer = null;
  }
  return {
    start(context) {
      stop();
      timer = setTimeout(() => { timer = null; onTimeout(context); }, timeoutMs);
    },
    stop,
  };
}
