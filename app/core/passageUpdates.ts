// Discovering shared revisions while a passage is open (SPEC §9): one read at a time, every 10 s while the tab is visible and the
// browser online, with an immediate catch-up on return. After 5 minutes in which no read showed anything new, the wait doubles up to
// 60 s; a newer data_version (anyone's change or the member's own save), the window gaining focus or a return brings it back to 10 s,
// and while a meeting is on it stays there: people listening to a call touch nothing, and what they read is being voted on.
// The editor checks the shared snapshot: nothing about the passage, the selection or the draft is sent. Framework-neutral; the browser
// supplies `WatchEnv`.
export type WatchEnv = {
  visible: () => boolean;
  online: () => boolean;
  /** Call `back` when the tab becomes visible or the browser comes back online, `focus` when the window gains focus; returns what removes the listeners. */
  listen: (back: () => void, focus: () => void) => () => void;
};

const POLL_MS = 10_000;
const QUIET_MS = 5 * 60_000;
const IDLE_POLL_MS = 60_000;

const watchers = new Set<() => void>();
let newest = 0;
let meeting = false;

/** Every read that learns the instance's `data_version` reports it here: a newer one means the record moved, so every watcher is at 10 s again. */
export function noteVersion(version: number): void {
  if (!(version > newest)) return;
  newest = version;
  for (const wake of watchers) wake();
}

/** Whether a meeting of the set on screen is on, as the members' line knows it. Its end counts as a change: the pace slows only later. */
export function meetingOn(on: boolean): void {
  if (on === meeting) return;
  meeting = on;
  for (const wake of watchers) wake();
}

const browserEnv = (): WatchEnv => ({
  visible: () => document.visibilityState === "visible",
  online: () => navigator.onLine,
  listen: (back, focus) => {
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    window.addEventListener("focus", focus);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
      window.removeEventListener("focus", focus);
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
  let quietSince = Date.now();
  let pace = POLL_MS;
  const schedule = () => {
    clearTimeout(timer);
    pace = meeting || Date.now() - quietSince < QUIET_MS ? POLL_MS : Math.min(pace * 2, IDLE_POLL_MS);
    if (!closed) timer = setTimeout(tick, pace);
  };
  // Only a backed-off timer is restarted: restarting a 10 s one on every change could keep putting the next read off.
  const wake = () => {
    quietSince = Date.now();
    if (pace > POLL_MS && !inFlight) schedule();
  };
  watchers.add(wake);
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
    quietSince = Date.now();
    if (!closed && !inFlight && env.visible() && env.online()) {
      clearTimeout(timer);
      void run();
    }
  }, wake); // focus alone (a click back into a visible window) asks for no read, only the 10 s pace
  schedule();
  return () => {
    closed = true;
    clearTimeout(timer);
    watchers.delete(wake);
    stopListening();
  };
}
