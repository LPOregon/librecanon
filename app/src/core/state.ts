// Framework-neutral app state (step 2 of the Svelte migration). Nanostores
// atoms: React reads them through useStore, Svelte through $atom. This module
// never imports React; window use is framework-neutral.
import { atom } from "nanostores";
import { setInstanceRepo, type Limits } from "./api";
import { parseHash, type Route } from "./route";
import type { Selection } from "./select";
import { loadSnapshot, type Snapshot } from "./snapshot";

export const route = atom<Route>({ kind: "picker" });
export const snapshot = atom<Snapshot | null>(null);
export const joined = atom(0);
export const selection = atom<Selection>({ ids: [], blanks: {} });
export const rateLimit = atom<Limits>({ remaining: 5000, resetAt: 0, blockedUntil: 0 });

let started = false;

/** Set the route inside a same-document view transition when the browser
 *  supports it; otherwise a plain set. Reduced motion is handled in CSS
 *  (ui.css disables view-transition animation), so no JS check is needed.
 *  No tick() here: core never imports Svelte; the transition captures the
 *  microtask-flushed DOM update on its next frame. */
export function setRoute(next: Route): void {
  type Doc = Document & { startViewTransition?: (cb: () => void) => void };
  const d = globalThis.document as Doc | undefined;
  if (typeof d?.startViewTransition === "function") d.startViewTransition(() => route.set(next));
  else route.set(next);
}

/** Boot the app once: route tracking and snapshot load. */
 export function init(): Promise<void> {
   if (started) return Promise.resolve();
   started = true;
   route.set(parseHash(window.location.hash || "#/"));
  window.addEventListener("hashchange", () => setRoute(parseHash(window.location.hash || "#/")));
  return loadSnapshot().then((snap) => {
    setInstanceRepo(snap.repo.owner, snap.repo.name);
    snapshot.set(snap);
    // `#/` with a single set goes straight to that set.
    const only = snap.sets.length === 1 ? snap.sets[0] : undefined;
    if (only && route.get().kind === "picker") {
      window.location.hash = `#/${only.id}`;
    }
  });
}
