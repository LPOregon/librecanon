// Framework-neutral app state: nanostores atoms, read through `$atom` in Svelte. This module never imports Svelte.
// The snapshot is the Worker's `GET /api/snapshot`; a write is followed by `refreshSnapshot()`, never by patching it by hand.
import { atom } from "nanostores";
import { parseHash, type Route } from "./route";
import type { Selection } from "./select";
import { loadSnapshot, type Snapshot } from "./snapshot";

export const route = atom<Route>({ kind: "picker" });
export const snapshot = atom<Snapshot | null>(null);
export const selection = atom<Selection>({ ids: [], blanks: {} });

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
  return refreshSnapshot().then(() => {
    // `#/` with a single set goes straight to that set.
    const sets = snapshot.get()?.sets ?? [];
    const only = sets.length === 1 ? sets[0] : undefined;
    if (only && route.get().kind === "picker") {
      window.location.hash = `#/${only.id}`;
    }
  });
}

/** Read the snapshot again, after a write or on demand. `/api/snapshot` is read-after-write consistent and never cached for a private instance. */
export async function refreshSnapshot(loader: () => Promise<Snapshot> = loadSnapshot): Promise<Snapshot> {
  const recovery = writeRecovery.get();
  const fresh = await loader();
  const accepted = snapshot.get();
  if (accepted && fresh.revision < accepted.revision) return accepted;
  snapshot.set(fresh);
  // An accepted read is the "check the record" an open recovery asks for (SPEC §7), unless a write is in flight or the recovery
  // changed while this read was out (it may predate that write's outcome).
  if (recovery !== "pending" && writeRecovery.get() === recovery) {
    writeRecovery.set(null);
    clearCommentRecovery();
  }
  return fresh;
}

/**
 * Whether the browser may write, app-wide so it survives a screen remount or a closed sheet: `pending` (a write is in flight),
 * `uncertain` (the last write's result is unknown) or `refresh` (it was saved but the record could not be read). Writes stay off
 * while it is set; `saveWrite` clears `pending`, and only an accepted snapshot read clears the other two.
 */
export const writeRecovery = atom<null | "pending" | "uncertain" | "refresh">(null);

// `refreshPending`: the comment was saved but the snapshot read failed; only a read is offered.
type CommentFormState = { body: string; mode: "idle" | "sending" | "uncertain"; refreshPending: boolean };

// Per-proposal comment form state, memory-only (nothing confirmed is written to browser storage, SPEC §20). Proposal.svelte remounts
// on every proposal navigation ({#key r.id} in App.svelte), so a draft and an unconfirmed send live here, keyed by set and number,
// and never leak onto another proposal.
const commentForms = new Map<string, CommentFormState>();

/** Bumped whenever a comment form's mode or flag changes, so a mounted screen (a new instance after navigation) re-reads it. */
export const commentRev = atom(0);
export function patchCommentForm(setId: string, number: number, patch: Partial<CommentFormState>): void {
  Object.assign(getCommentForm(setId, number), patch);
  commentRev.set(commentRev.get() + 1);
}
function clearCommentRecovery(): void {
  let changed = false;
  for (const f of commentForms.values()) {
    if (f.mode === "uncertain" || f.refreshPending) changed = true;
    if (f.mode === "uncertain") f.mode = "idle";
    f.refreshPending = false;
  }
  if (changed) commentRev.set(commentRev.get() + 1);
}

export function getCommentForm(setId: string, number: number): CommentFormState {
  const k = `${setId}:${number}`;
  let form = commentForms.get(k);
  if (!form) {
    form = { body: "", mode: "idle", refreshPending: false };
    commentForms.set(k, form);
  }
  return form;
}
