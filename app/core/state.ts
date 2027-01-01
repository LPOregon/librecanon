// Framework-neutral app state: nanostores atoms, read through `$atom` in Svelte. This module never imports Svelte.
// The snapshot is the Worker's `GET /api/snapshot`; a write is followed by `refreshSnapshot()`, never by patching it by hand.
import { atom } from "nanostores";
import { setZone, today } from "./format";
import type { Review } from "./importPdf/review";
import { noteVersion } from "./passageUpdates";
import { hashFor, parseHash, screenOf, type Route } from "./route";
import type { Selection } from "./select";
import { isWorkerSnapshot, loadSnapshot, type Snapshot } from "./snapshot";
import { SnapshotRefused } from "./snapshotRefused";

export const route = atom<Route>({ kind: "picker" });
export const snapshot = atom<Snapshot | null>(null);
/** Today's date in the instance's zone, for what a page left open must change by itself at midnight. */
export const day = atom(today());
export const checkDay = (): void => day.set(today());
// The first to hear of a new record, so the zone is set before any screen draws from it.
snapshot.subscribe((held) => {
  setZone(held?.organization?.timeZone);
  checkDay();
});
/** Each ruleset's last accepted Proposals/Combined selection, so other screens (Text, Proposal) can carry it; the route owns the live value (SPEC §8). */
export const remembered = atom<Record<string, Selection>>({});

/**
 * The Proposals list as the reader left it, per set. In memory only: it belongs to this tab and whoever is signed in, and goes at sign-out or
 * a change of account. `row` is the proposal whose row they left by.
 */
export type ListView = { filter: string; query: string; section: string; cycle?: string | undefined; row?: string | undefined };
export const LIST_VIEW: ListView = { filter: "all", query: "", section: "" };
export const AWAITING_DECISION = "@pending";
/** The list filter for proposals with suggested wording nobody has taken up yet (committee roles only). */
export const AWAITING_PICKUP = "@pickup";
/** List filters over the same rows (SPEC §8): the reader's own proposals and the amendments to them, the decided ones by decision date,
 * the next meeting's agenda (and what is held over past it), and what changed since this browser last saw it. */
export const MINE = "@mine";
export const DECIDED = "@decided";
export const NEXT_CALL = "@next";
export const UPDATED = "@updated";
export const HELD = "@held";
/** The proposals that go with others, each group under its own heading (SPEC §8). */
export const GOES = "@goes";
export const listViews = atom<Record<string, ListView>>({});
export function patchListView(set: string, patch: Partial<ListView>): void {
  listViews.set({ ...listViews.get(), [set]: { ...(listViews.get()[set] ?? LIST_VIEW), ...patch } });
}
// The list comes back as it was left only from a proposal: once any other screen, or another set's list, is shown it starts unfiltered, in the
// current cycle (a past year is visited, not stayed in).
route.listen((next) => {
  if (next.kind === "proposal" || !Object.keys(listViews.get()).length) return;
  const view = next.kind === "set" ? listViews.get()[next.set] : undefined;
  listViews.set(next.kind === "set" && view ? { [next.set]: view } : {});
});
/** The set whose list the top bar is opening, until the next route is accepted. */
let atTop: string | undefined;
/**
 * The top bar's "Proposals" was pressed away from the list: it opens at its top, in the current cycle, with the search and filters as they
 * were. "← Proposals" and Back keep the cycle and the row left by.
 */
export function openListAtTop(set: string): void {
  if (route.get().kind === "set") return; // already on it: the shell scrolls to the top, and the reader stays where they are
  atTop = set;
  if (listViews.get()[set]) patchListView(set, { cycle: undefined, row: undefined });
}
/** The proposals a move from a proposal page to Combined added to the reader's selection ("Read in context"), for Combined to say once. */
export const readInto = atom<{ set: string; ids: string[] } | null>(null);

/** The route of a screen just entered by in-app navigation, so the shell can move focus there; never set by the first load. */
export const arrived = atom<Route | null>(null);
/** The document last read on Text, by set, when it is not the set's first: links back to Text name it. In memory only. */
export const lastDoc = atom<Readonly<Record<string, string | undefined>>>({});
/** Text at the document last read. The link names it, so an address without a document always means the first and Back works. */
export const textRoute = (set: string, last: Readonly<Record<string, string | undefined>>): Route => {
  const doc = last[set];
  return { kind: "text", set, ...(doc && { doc }) };
};
/** How a route was reached. "quiet": the first load, or an edit of the URL in place. "push": a new history entry. "traverse": Back or Forward. */
type How = "quiet" | "push" | "traverse";
// Positions are relative to a run of known entries. A legacy entry starts a new run because its distance is unknown.
const newHistoryRun = () => crypto.getRandomValues(new Uint32Array(2)).join("-");
let historyRun: string | undefined;
let position = 0;
let returningFrom: number | undefined;
const entry = () => {
  // The Worker imports this module too. Generate the first run ID only when the browser writes history.
  historyRun ??= newHistoryRun();
  return { librecanon: true, historyRun, position };
};
let allowTraversal: (() => boolean) | undefined;

export function guardTraversal(allow: () => boolean): () => void {
  allowTraversal = allow;
  return () => {
    if (allowTraversal === allow) allowTraversal = undefined;
  };
}

let started = false;
/** The URL the route was last asked to follow, synchronously (the route atom itself updates inside a view transition). */
let followed = "";

function accept(next: Route, how: How): void {
  if (next.kind === "combine" && !next.glance && route.get().kind === "proposal") {
    const had = remembered.get()[next.set]?.ids ?? [];
    const ids = next.sel.ids.filter((id) => !had.includes(id));
    if (ids.length) readInto.set({ set: next.set, ids });
  }
  if (next.kind === "set" || (next.kind === "combine" && !next.glance))
    remembered.set({ ...remembered.get(), [next.set]: next.sel ?? { ids: [], blanks: {} } });
  followed = hashFor(next);
  const prev = route.get();
  if (
    next.kind === "set" &&
    next.filter === "pending" &&
    (prev.kind !== "set" || prev.set !== next.set || prev.filter !== next.filter) &&
    !(how === "traverse" && listViews.get()[next.set]?.filter === AWAITING_DECISION)
  ) {
    listViews.set({ ...listViews.get(), [next.set]: { ...LIST_VIEW, filter: AWAITING_DECISION } });
  }
  const entering = how !== "quiet" && screenOf(prev) !== screenOf(next);
  if (entering) {
    // Returning from a proposal that was not opened from a row (a shared link): its own row is the place to come back to.
    if (prev.kind === "proposal" && next.kind === "set" && prev.set === next.set && next.set !== atTop && !listViews.get()[next.set]?.row)
      patchListView(next.set, { row: prev.id });
    // A screen opened forward starts at its top, before it renders, so its own scrolling still wins. Back keeps the browser's.
    if (how === "push") window.scrollTo({ top: 0, behavior: "instant" });
  }
  atTop = undefined;
  route.set(next);
  if (entering) arrived.set(next);
  rereadRecord();
}

/** Accept a parsed route inside a same-document view transition when the browser
 *  supports it; otherwise at once. Reduced motion is handled in CSS
 *  (ui.css disables view-transition animation), so no JS check is needed.
 *  No tick() here: core never imports Svelte; the transition captures the
 *  microtask-flushed DOM update on its next frame. */
function setRoute(next: Route, how: How): void {
  type Doc = Document & { startViewTransition?: (cb: () => void) => void };
  const d = globalThis.document as Doc | undefined;
  if (typeof d?.startViewTransition === "function") d.startViewTransition(() => accept(next, how));
  else accept(next, how);
}

/** The one in-app navigation: URL and route change together. A selection edit on the same screen uses "replace"; no transition. */
export function navigate(next: Route, mode: "push" | "replace" = "push"): void {
  if (returningFrom !== undefined) return;
  // A late "replace" from a screen already being left (a snapshot refresh mid-transition) must not overwrite the URL that screen was left for.
  if (mode === "replace" && followed) {
    const cur = parseHash(followed);
    if (cur.kind !== next.kind || ("set" in cur && "set" in next && cur.set !== next.set)) return;
  }
  const url = hashFor(next);
  // Compare canonical forms: the browser percent-encodes characters such as `>` in the fragment.
  if (hashFor(parseHash(window.location.hash || "#/")) !== url) {
    if (mode === "push") position++;
    window.history[mode === "push" ? "pushState" : "replaceState"](entry(), "", url);
  }
  accept(next, mode === "push" ? "push" : "quiet");
}

/** Boot the app once: route tracking and snapshot load. */
export function init(): Promise<void> {
  if (started) return Promise.resolve();
  started = true;
  const initial = window.history.state;
  if (initial?.librecanon === true && typeof initial.historyRun === "string" && Number.isSafeInteger(initial.position)) {
    historyRun = initial.historyRun;
    position = initial.position;
  }
  window.history.replaceState(entry(), "");
  accept(parseHash(window.location.hash || "#/"), "quiet");
  // hashchange and popstate both fire on most traversals; the second finds the route already current and does nothing.
  const follow = () => {
    const state = window.history.state;
    const seen = state?.librecanon === true;
    let next = parseHash(window.location.hash || "#/");
    if (seen && state.historyRun === historyRun && Number.isSafeInteger(state.position)) {
      const destination = state.position as number;
      if (returningFrom !== undefined) {
        if (destination === position) returningFrom = undefined;
        else if (destination !== returningFrom) {
          returningFrom = destination;
          window.history.go(position - destination);
        }
        return;
      }
      if (destination !== position && hashFor(next) !== followed && allowTraversal?.() === false) {
        returningFrom = destination;
        window.history.go(position - destination);
        return;
      }
      position = destination;
    } else {
      returningFrom = undefined;
      if (seen) {
        historyRun = newHistoryRun();
        position = 0;
      } else position++;
      window.history.replaceState(entry(), "");
    }
    // With one set the picker has nothing to choose: replace it (Back must not bounce off it) with the set's text.
    const only = next.kind === "picker" ? singleSet() : undefined;
    if (only) {
      next = { kind: "text", set: only.id };
      window.history.replaceState(entry(), "", hashFor(next));
    }
    const url = hashFor(next);
    if (url === followed) return; // the route is set inside a view transition, so it can lag the event that asked for it
    followed = url;
    setRoute(next, seen ? "traverse" : "push");
  };
  window.addEventListener("hashchange", follow);
  window.addEventListener("popstate", follow);
  window.addEventListener("focus", rereadRecord);
  return refreshSnapshot().then(leavePicker);
}

/** With one set the picker has nothing to choose: once the record is read, go on to the set's text. */
export function leavePicker(): void {
  const only = singleSet();
  // The route can lag the URL it was asked to follow, so the URL decides. Replaced, as in follow: Back must not bounce off `#/`.
  if (only && parseHash(followed).kind === "picker") {
    const next: Route = { kind: "text", set: only.id };
    window.history.replaceState(entry(), "", hashFor(next));
    followed = hashFor(next);
    setRoute(next, "quiet");
  }
}

/** The one set of an instance that has exactly one: `#/` goes straight to it. */
const singleSet = () => {
  const sets = snapshot.get()?.sets ?? [];
  return sets.length === 1 ? sets[0] : undefined;
};

/** Reads are numbered as they begin: the record held says which read published it, so an older read of another audience cannot undo it. */
let seq = 0;
let heldSeq = 0;
/** Bumped when earlier reads must be discarded (a refusal, or a change of who the record is shown to). */
let generation = 0;
let anonymous = false;
const readSnapshot = (held?: Snapshot): Promise<Snapshot> => (anonymous ? loadSnapshot(held, "omit") : loadSnapshot(held));

/** The Worker (401/403) or Access (a redirect to its login) confirmed this session may no longer read the record: nothing read before may be shown again. */
function revoke(): void {
  generation++;
  snapshot.set(null);
  accessRefused.set(true);
}

/**
 * Drop identity-bound state and invalidate earlier reads. After sign-out, read without the Access cookie until sign-in succeeds.
 */
export function forgetRecord(): void {
  anonymous = true;
  // The list's search and filters and the Combined selection are the person's own.
  listViews.set({});
  remembered.set({});
  commentForms.clear();
  hiddenChanges.set({});
  textDraft.set(null);
  setUpDraft.set(null);
  textComment.set(null);
  commentPosted.set(null);
  commentRev.set(commentRev.get() + 1);
  revoke();
}

export function resumeRecordAccess(): boolean {
  if (!anonymous) return false;
  anonymous = false;
  generation++;
  return true;
}

/** Read the snapshot again, after a write or on demand. `/api/snapshot` is read-after-write consistent and never cached for a private instance. */
export async function refreshSnapshot(loader: () => Promise<Snapshot> = readSnapshot, checkedPrivate = false): Promise<Snapshot> {
  const recovery = writeRecovery.get();
  const mine = ++seq;
  const started = generation;
  let fresh: Snapshot;
  try {
    fresh = await loader();
  } catch (e) {
    if (started === generation && e instanceof SnapshotRefused) {
      revoke(); // with nothing held too: an earlier read still out must not show what this session may no longer read
    }
    throw e;
  }
  if (started !== generation) throw new Error("snapshot read began before access changed");
  const accepted = snapshot.get();
  if (accepted && fresh.revision < accepted.revision) return accepted;
  snapshot.set(fresh);
  noteVersion(fresh.revision);
  heldSeq = mine;
  accessRefused.set(false);
  // An accepted read is the "check the record" an open recovery asks for (SPEC §7), unless a write is in flight or the recovery
  // changed while this read was out (it may predate that write's outcome).
  if (recovery !== "pending" && writeRecovery.get() === recovery && (!privateRecovery || checkedPrivate)) {
    writeRecovery.set(null);
    privateRecovery = undefined;
    clearCommentRecovery();
  }
  return fresh;
}

/** True after the Worker (401/403) or Access (a redirect to its login) confirmed this session may no longer read the record: the shell says so and tries again (`tryRecord`). */
export const accessRefused = atom(false);

/**
 * A read the editor makes in the background. Unlike `refreshSnapshot` it never reads or clears a write recovery and never
 * acknowledges a comment recovery: it only learns what others shared. Returns `updated`, `same` (nothing new for this audience),
 * `stale` (older than what is held, begun before a refusal or audience change, or `alive()` went false) or `refused`; a failed
 * read throws and is the caller's to retry. A refusal removes the shared record from memory: nothing read earlier may be shown again.
 */
export async function readPassively(
  loader: (held?: Snapshot) => Promise<Snapshot> = readSnapshot,
  alive: () => boolean = () => true,
): Promise<"updated" | "same" | "stale" | "refused"> {
  const mine = ++seq;
  const started = generation;
  let fresh: Snapshot;
  try {
    fresh = await loader(snapshot.get() ?? undefined);
  } catch (e) {
    if (!(e instanceof SnapshotRefused)) throw e;
    if (started !== generation || !alive()) return "stale";
    revoke();
    return "refused";
  }
  if (started !== generation || !alive()) return "stale";
  const held = snapshot.get();
  if (held && fresh.revision < held.revision) return "stale";
  if (held && fresh.revision === held.revision) {
    if (fresh.visibility === held.visibility) return "same";
    // Another audience's view of the same revision: only a read begun after the one held may replace it.
    if (mine < heldSeq) return "stale";
    generation++;
  }
  snapshot.set(fresh);
  noteVersion(fresh.revision);
  heldSeq = mine;
  accessRefused.set(false);
  return "updated";
}

let rereadAt = -Infinity;
/**
 * An open tab's own read, on a route change and on window focus, so a screen that never reads for itself does not keep last year's
 * text. At most one every 30 seconds; conditional on the ETag, so an unchanged record costs a 304. A failed read waits for the next.
 */
function rereadRecord(): void {
  if (!isWorkerSnapshot(snapshot.get()) || Date.now() - rereadAt < 30_000) return;
  rereadAt = Date.now();
  void readPassively().catch(() => {});
}

/**
 * Whether the browser may write, app-wide so it survives a screen remount or a closed sheet: `pending` (a write is in flight),
 * `uncertain` (the last write's result is unknown) or `refresh` (it was saved but the record could not be read). Writes stay off
 * while it is set; `saveWrite` clears `pending`, and only an accepted snapshot read clears the other two.
 */
export const writeRecovery = atom<null | "pending" | "uncertain" | "refresh">(null);
/** What the write with no answer was, for the banner; null when it was not one proposal's. Read only while `writeRecovery` is "uncertain". */
export const unconfirmedWrite = atom<{ set: string; number: number; doing: string } | null>(null);
let privateRecovery: (() => Promise<unknown>) | undefined;

export function setPrivateRecovery(read?: () => Promise<unknown>): void {
  privateRecovery = read;
}

export async function checkWriteRecord(): Promise<Snapshot> {
  const started = generation;
  const read = privateRecovery;
  if (read) await read();
  if (started !== generation) throw new Error("record check began before access changed");
  return refreshSnapshot(readSnapshot, read === privateRecovery);
}

// `refreshPending`: the comment was saved but the snapshot read failed; only a read is offered.
type CommentFormState = {
  body: string;
  /** The proposal's words this comment is about. */ quote?: string | undefined;
  mode: "idle" | "sending" | "uncertain";
  refreshPending: boolean;
};

// Per-proposal comment form state. Memory-only for a sent or unconfirmed comment; text still being typed also sits in this tab's sessionStorage
// (`setCommentDraft`, SPEC §20). Proposal.svelte remounts
// on every proposal navigation ({#key r.id} in App.svelte), so a draft and an unconfirmed send live here, keyed by set and number,
// and never leak onto another proposal.
const commentForms = new Map<string, CommentFormState>();

/** Bumped whenever a comment form's mode or flag changes, so a mounted screen (a new instance after navigation) re-reads it. */
export const commentRev = atom(0);
/** Set id → proposals the reader has hidden from the Text screen. This visit only. */
export const hiddenChanges = atom<Record<string, readonly string[]>>({});

/** The one change being typed on the Text screen (SPEC §9). `text` is one paragraph's wording; the rest is what it was read from. */
export type TextDraft = {
  owner: string;
  set: string;
  doc: string;
  /** The paragraph in adopted lines. */
  start: number;
  end: number;
  /** The proposal typed on; null for the adopted text. */
  target: { id: string; revision: number } | null;
  mode: "new" | "edit" | "agree" | "suggest" | "amend" | "idea";
  /** Set from the first Propose until it is answered, so pressing again cannot file twice (SPEC §7). */
  filingKey?: string;
  /** The adopted text when the field opened, and its sha: the change is hashed against it, so a newer text is refused. */
  adopted: string;
  baseSha: string;
  /** The text the paragraph was read from (adopted, or the proposal's wording), and where in it. */
  writtenOn: string;
  span: [number, number];
  initial: string;
  /** The person's own open suggestion on these lines, which the field started from. */
  suggested?: string;
  text: string;
  /** Typed by the person; null follows the wording. */
  title: string | null;
  reason: string;
};
/** The comment being written on the adopted text (SPEC §9); mirrored in this tab's sessionStorage by src/textComment.ts. */
export type TextComment = {
  /** `activityOwner` of whoever is writing it. */
  owner: string;
  set: string;
  doc: string;
  start: number;
  end: number;
  baseSha: string;
  quote?: string;
  ideaId: string;
  body: string;
  /** Posted with no answer yet. */
  sent?: boolean;
  /** An earlier version of these words is on the record, so posting adds another comment. */
  again?: boolean;
};
export const textComment = atom<TextComment | null>(null);
/** A comment just saved, until the Text screen says so: the screen it was sent from may be gone by then. */
export const commentPosted = atom<{ comment: TextComment; toast: Promise<string>; here: boolean } | null>(null);
export const textDraft = atom<TextDraft | null>(null);

/**
 * A set being made from a PDF (SPEC §15): in memory only, so that leaving the page for another keeps it and a reload does not. It goes when
 * the set is made, by Start over, and at sign-out or a change of person (`forgetRecord`).
 * `idTyped`: the address no longer follows the name. `checked`: what the admin ticked as looked at, as it read then.
 * `sent`: a create whose answer is not known yet, with the config (`canon`) and the texts as the Worker stores them. `taken`: an address found in use.
 */
export type SetUpDraft = Review & {
  touched: boolean;
  idTyped: boolean;
  checked: { pages: string; words: string };
  sent?: { id: string; config: string | undefined; texts: Record<string, string> } | undefined;
  taken?: string | undefined;
  /** Why the last create was refused. Here, so that it is still said to someone who left the page while it was sent. */
  error?: string | undefined;
};
export const setUpDraft = atom<SetUpDraft | null>(null);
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

/** The tab's unsent comments, one entry per owner, set and proposal. Held in `sessionStorage`: a reload keeps them, sign-out and closing the tab clear them (SPEC §20). */
export const COMMENT_DRAFTS = "librecanon:comment-drafts";

const commentDraftKey = (owner: string, setId: string, number: number, part: "quote"[] = []): string =>
  JSON.stringify([owner, setId, number, ...part]);

export function readCommentDrafts(): Record<string, string> {
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(COMMENT_DRAFTS) ?? "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * The comment text the person is typing, kept in memory and, with `store`, in this tab's session so a reload does not lose it.
 * `store` is false for text a reload must not bring back: an unconfirmed send (the record check comes first, SPEC §20) and a reply
 * (the stored text would lose whom it answers). With no owner nothing is stored or brought back: the next person would be shown it.
 * Does not bump `commentRev`: typing must not re-run the field's effect.
 */
export function setCommentDraft(owner: string | undefined, setId: string, number: number, body: string, store = true): void {
  getCommentForm(setId, number).body = body;
  if (owner) storeCommentDraft(commentDraftKey(owner, setId, number), store ? body : "");
}
export function storeCommentDraft(key: string, text: string | undefined): void {
  try {
    const drafts = readCommentDrafts();
    if (text) drafts[key] = text;
    else delete drafts[key];
    sessionStorage.setItem(COMMENT_DRAFTS, JSON.stringify(drafts));
  } catch {
    /* A full or blocked store leaves the open draft usable. */
  }
}

/** Any comment typed and not posted, open or stored before a reload. Quoted words alone, or an opened box, are not one. */
export function hasUnsentComment(): boolean {
  if ([...commentForms.values()].some((form) => form.body.trim())) return true;
  try {
    return Object.entries(readCommentDrafts()).some(([key, text]) => {
      if (key.endsWith(',"quote"]')) return false;
      // The comment on adopted text is stored whole (src/textComment.ts).
      const body: unknown = key.endsWith(',"text"]') ? (JSON.parse(text) as Partial<TextComment> | null)?.body : text;
      return typeof body === "string" && body.trim() !== "";
    });
  } catch {
    return false; // not an entry this app wrote
  }
}

/** The words the comment is about, kept beside its draft in the same way; undefined takes them off. */
export function setCommentQuote(owner: string | undefined, setId: string, number: number, quote: string | undefined, store = true): void {
  if (owner) storeCommentDraft(commentDraftKey(owner, setId, number, ["quote"]), store ? quote : undefined);
  patchCommentForm(setId, number, { quote });
}

/** After a reload the form is empty: bring back this tab's draft for this owner and proposal. */
export function restoreCommentDraft(owner: string | undefined, setId: string, number: number): void {
  if (!owner) return;
  const form = getCommentForm(setId, number);
  const stored = readCommentDrafts()[commentDraftKey(owner, setId, number)];
  if (!form.body && typeof stored === "string") form.body = stored;
  const quote = readCommentDrafts()[commentDraftKey(owner, setId, number, ["quote"])];
  // Announced, unlike the body: the form shows and sends the quote it reads through `commentRev`.
  if (form.quote === undefined && typeof quote === "string") patchCommentForm(setId, number, { quote });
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
