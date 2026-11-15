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

// Memory-only Worker comment reconciliation (never persisted: no localStorage/
// sessionStorage here). confirmedUrls holds receipt urls not yet seen in the
// shared snapshot; readbackProposals holds the read-back proposal to splice
// over an older shared snapshot. Comments match by url only.
import type { ProposalProjection } from "./read";
import type { Proposal } from "./snapshot";

const confirmedUrls = new Map<string, Set<string>>();
const readbackProposals = new Map<string, { documents: Record<string, string>; proposal: Proposal }>();

const confirmKey = (setId: string, number: number): string => `${setId}:${number}`;

function setOf(snap: Snapshot, setId: string) {
  return snap.sets.find((s) => s.id === setId);
}

function baseCompatible(documents: Record<string, string>, docShas: Array<{ id: string; sha: string }>): boolean {
  return docShas.every((d) => documents[d.id] === d.sha);
}

export function recordConfirmedComment(setId: string, number: number, url: string): void {
  const k = confirmKey(setId, number);
  let urls = confirmedUrls.get(k);
  if (!urls) {
    urls = new Set();
    confirmedUrls.set(k, urls);
  }
  urls.add(url);
}

/** Splice a read-back proposal into the in-memory snapshot; generatedAt untouched. False when base.sha mismatches. */
export function applyProposalReadback(proj: ProposalProjection): boolean {
  const snap = snapshot.get();
  if (!snap) return false;
  const setSnap = setOf(snap, proj.set);
  if (!setSnap) return false;
  if (!baseCompatible(proj.documents, setSnap.documents.map((d) => ({ id: d.id, sha: d.base.sha })))) return false;
  readbackProposals.set(confirmKey(proj.set, proj.proposal.number), { documents: proj.documents, proposal: proj.proposal });
  snapshot.set({
    ...snap,
    sets: snap.sets.map((s) =>
      s.id !== proj.set
        ? s
        : { ...s, proposals: s.proposals.map((q) => (q.number === proj.proposal.number ? proj.proposal : q)) },
    ),
  });
  return true;
}

/** Load the shared snapshot, drop confirmed urls it now contains, and re-merge still-unshared read-backs (same base.sha only). */
export async function refreshSharedSnapshot(loader: () => Promise<Snapshot> = loadSnapshot): Promise<Snapshot> {
  const fresh = await loader();
  for (const [k, urls] of confirmedUrls) {
    const i = k.lastIndexOf(":");
    const prop = setOf(fresh, k.slice(0, i))?.proposals.find((q) => q.number === Number(k.slice(i + 1)));
    if (!prop) continue;
    const present = new Set(prop.comments.map((c) => c.url));
    for (const u of [...urls]) if (present.has(u)) urls.delete(u);
    if (urls.size === 0) {
      confirmedUrls.delete(k);
      readbackProposals.delete(k);
    }
  }
  const merged: Snapshot = {
    ...fresh,
    sets: fresh.sets.map((s) => ({
      ...s,
      proposals: s.proposals.map((q) => {
        const k = confirmKey(s.id, q.number);
        if (!confirmedUrls.get(k)?.size) return q;
        const rb = readbackProposals.get(k);
        if (!rb) return q;
        if (!baseCompatible(rb.documents, s.documents.map((d) => ({ id: d.id, sha: d.base.sha })))) return q;
        const present = new Set(q.comments.map((c) => c.url));
        const pending = rb.proposal.comments.filter((c) => confirmedUrls.get(k)?.has(c.url) && !present.has(c.url));
        return { ...q, comments: [...q.comments, ...pending] };
      }),
    })),
  };
  snapshot.set(merged);
  return merged;
}

export function isCommentAwaitingShared(setId: string, number: number): boolean {
  return (confirmedUrls.get(confirmKey(setId, number))?.size ?? 0) > 0;
}

export function hasUndisplayedConfirmedComment(setId: string, proposal: Proposal): boolean {
  const urls = confirmedUrls.get(confirmKey(setId, proposal.number));
  if (!urls || urls.size === 0) return false;
  const present = new Set(proposal.comments.map((c) => c.url));
  for (const u of urls) if (!present.has(u)) return true;
  return false;
}

export type CommentFormState = { body: string; mode: "idle" | "awaiting" | "unrefreshed" | "uncertain" };

// Per-proposal comment form state, memory-only like the receipt maps above.
// Proposal.svelte remounts on every proposal navigation ({#key r.id} in
// App.svelte), so drafts and receipt outcomes live here — keyed by proposal
// number — instead of in the component. Never leaks one proposal's state
// onto another; returning to a proposal restores its reconciled state.
const commentForms = new Map<string, CommentFormState>();

export function getCommentForm(setId: string, number: number): CommentFormState {
  const k = confirmKey(setId, number);
  let form = commentForms.get(k);
  if (!form) {
    form = { body: "", mode: "idle" };
    commentForms.set(k, form);
  }
  return form;
}
