export function createCleanupLifecycle(task) {
  let active = null;
  let stopped = false;

  return {
    run() {
      if (stopped) return Promise.resolve({ skipped: true });
      if (active) return active;
      active = Promise.resolve().then(task).finally(() => { active = null; });
      return active;
    },
    async stopAndWait(timeoutMs = 8_000) {
      stopped = true;
      if (!active) return true;
      let timeout;
      const finished = await Promise.race([
        active.then(() => true, () => true),
        new Promise((resolve) => { timeout = setTimeout(() => resolve(false), timeoutMs); }),
      ]);
      clearTimeout(timeout);
      return finished;
    },
    stopScheduling() { stopped = true; },
    get active() { return Boolean(active); },
  };
}
