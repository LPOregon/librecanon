// Discovering shared revisions while a passage is open (SPEC §9; #49): one read at a time, every 10 s while the tab is visible and the
// browser online, with an immediate catch-up on return. It reads the whole snapshot like any screen: nothing about the passage, the
// selection or the draft is sent. Framework-neutral; the browser supplies `WatchEnv`.
export type WatchEnv = {
  visible: () => boolean;
  online: () => boolean;
  /** Call `fn` when the tab becomes visible or the browser comes back online; returns what removes the listener. */
  listen: (fn: () => void) => () => void;
};

export const POLL_MS = 10_000;

export const browserEnv = (): WatchEnv => ({
  visible: () => document.visibilityState === "visible",
  online: () => navigator.onLine,
  listen: (fn) => {
    document.addEventListener("visibilitychange", fn);
    window.addEventListener("online", fn);
    return () => {
      document.removeEventListener("visibilitychange", fn);
      window.removeEventListener("online", fn);
    };
  },
});

/**
 * Run `read` on the schedule above. `read` is told, through `alive`, whether the watcher is still wanted when its answer arrives, so a
 * response that outlives the editor is dropped. A failed read is retried on the next schedule. Returns the function that stops it.
 */
export function watchPassage(read: (alive: () => boolean) => Promise<unknown>, env: WatchEnv = browserEnv()): () => void {
  let closed = false;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => !closed;
  const schedule = () => {
    clearTimeout(timer);
    if (!closed) timer = setTimeout(tick, POLL_MS);
  };
  const run = async () => {
    if (inFlight || closed) return;
    inFlight = true;
    try {
      await read(alive);
    } catch {
      /* transient: the next schedule tries again */
    } finally {
      inFlight = false;
      schedule();
    }
  };
  // Paused while hidden or offline: the listener below resumes it, so no timer runs for nothing.
  function tick() {
    if (env.visible() && env.online()) void run();
  }
  const stopListening = env.listen(() => {
    if (!closed && !inFlight && env.visible() && env.online()) {
      clearTimeout(timer);
      void run();
    }
  });
  schedule();
  return () => {
    closed = true;
    clearTimeout(timer);
    stopListening();
  };
}
