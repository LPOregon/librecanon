// Framework-neutral app state (step 2 of the Svelte migration). Nanostores
// atoms: React reads them through useStore, Svelte through $atom. This module
// never imports React; window/sessionStorage use is framework-neutral.
import { atom } from "nanostores";
import { ACCESS_CHANGED_KEY, checkGenerations } from "./access";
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

/** Boot the app once: route tracking, snapshot load, generation check. */
export function init(): Promise<void> {
  if (started) return Promise.resolve();
  started = true;
  route.set(parseHash(window.location.hash || "#/"));
  window.addEventListener("hashchange", () => route.set(parseHash(window.location.hash || "#/")));
  return loadSnapshot().then((snap) => {
    setInstanceRepo(snap.repo.owner, snap.repo.name);
    snapshot.set(snap);
    // `#/` with a single set goes straight to that set.
    const only = snap.sets.length === 1 ? snap.sets[0] : undefined;
    if (only && route.get().kind === "picker") {
      window.location.hash = `#/${only.id}`;
    }
    // Generation check on load and regained focus: rotation routes to Join (§10).
    const checkAll = () => {
      void checkGenerations(
        snap.sets.map((s) => s.id),
        (changed) => {
          try {
            sessionStorage.setItem(ACCESS_CHANGED_KEY, "1");
          } catch {
            /* ignore */
          }
          window.location.hash = snap.sets.length === 1 ? "#/join" : `#/${changed}/join`;
        },
      );
    };
    checkAll();
    window.addEventListener("focus", checkAll);
  });
}
