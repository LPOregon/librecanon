// What the proposal screen derives from the snapshot alone: which statuses a role may set, which decisions a reconsideration
// reopens, which amendments still await folding. Pure: the screen and its sheets call these with the same inputs.
import { droppedByReopening, isDecided, standingDecision } from "./decision";
import { effectiveText, ownParent } from "./edit/draft";
import { fmtDate } from "./format";
import { articlesTouched, mergeDocument, subUnitOf } from "./compute";
import { unitWords } from "./edit/sections";
import { touchesHunk } from "./edit/selection";
import { editsOf, type Edit } from "./merge/difflib";
import { mergeEdits, splitlines } from "./merge/merge";
import { conflictMap } from "./report";
import {
  recorders,
  type SetSnapshot,
  type SnapProposal,
  type StateEvent,
  type StatusDef,
  type StatusEntry,
  type Visibility,
} from "./snapshot";

/** The statuses `role` may set on `p`, split into ordinary ones and decided ones (SPEC §5). */
export function eligibleStatuses(
  set: SetSnapshot,
  p: SnapProposal | undefined,
  role: string | undefined,
): { all: StatusDef[]; eligible: StatusDef[]; decided: StatusDef[] } {
  const kind = p?.parentId ? "amendment" : "proposal";
  const all = set.config.statuses.filter(
    (s) =>
      s.applies_to.includes(kind) && (!p?.minorityReport || s.in_package !== true) && role !== undefined && recorders(s).includes(role),
  );
  return { all, eligible: all.filter((s) => s.decided !== true), decided: all.filter((s) => s.decided === true) };
}

/** The date an open, undecided proposal was last held over to, with the reason; null once something later happened to it (SPEC §5). */
export function heldOver(set: SetSnapshot, p: SnapProposal): { to: string; note?: string | undefined } | null {
  const last = standingState(p).at(-1);
  if (p.state !== "open" || isDecided(set, p) || last?.event !== "held-over" || !last.to) return null;
  // Opening the vote again, or reopening, takes it up: an earlier hold no longer holds it.
  const votes = [
    ...(p.considerationHistory ?? []).filter((e) => e.action === "begin"),
    ...(p.statusHistory ?? []).filter((e) => e.reconsiders !== undefined),
  ];
  return votes.some((e) => Number(e.id) > Number(last.id)) ? null : { to: last.to, note: last.note };
}

/** What a hold reads as: still ahead, or its day reached and the proposal back on the list (SPEC §5). */
export const heldWords = (to: string, today = new Date().toLocaleDateString("en-CA")): string =>
  to > today ? `Held over until ${fmtDate(to)}` : `Back on the list since ${fmtDate(to)}`;

/** `heldOver` while its date is still ahead; from the day itself the proposal is back on the list (SPEC §5). */
export function heldNow(set: SetSnapshot, p: SnapProposal, today = new Date().toLocaleDateString("en-CA")): ReturnType<typeof heldOver> {
  const held = heldOver(set, p);
  return held && held.to > today ? held : null;
}

/** Before the committee at its next call: open and undecided, and either under consideration or held over to a date. */
export function onForNextCall(set: SetSnapshot, p: SnapProposal): boolean {
  if (p.state !== "open" || isDecided(set, p)) return false;
  if (p.locked) return true;
  for (let q: SnapProposal | undefined = p; q; q = ownParent(set, q)) {
    if (heldOver(set, q)) return true;
  }
  return false;
}

/** Decisions above this amendment that reconsidering it reopens too, nearest first (SPEC §5). */
export function reopensAbove(set: SetSnapshot, p: SnapProposal | undefined): Array<{ id: string; decision: number }> {
  const out: Array<{ id: string; decision: number }> = [];
  for (let q = p ? ownParent(set, p) : undefined; q; q = ownParent(set, q)) {
    const d = standingDecision(set, q);
    if (d) out.push({ id: q.id, decision: Number(d.id) });
  }
  return out;
}

/** What each reopened decision stops counting for, so the chair sees it before confirming. */
export const dropsOf = (set: SetSnapshot, ids: string[]) =>
  ids
    .map((id) => ({ id, drops: ((q) => (q ? droppedByReopening(set, q) : []))(set.proposals.find((x) => x.id === id)) }))
    .filter((x) => x.drops.length);

/** Amendments the wording does not yet hold (SPEC §5): adopted ones still to fold, and those not decided. */
export function foldState(set: SetSnapshot, children: SnapProposal[]): { unfolded: SnapProposal[]; undecided: SnapProposal[] } {
  const foldable = (c: SnapProposal) => {
    const def = set.config.statuses.find((x) => x.id === c.status);
    return isDecided(set, c) && def?.enables_fold === true && def.applies_to.includes("amendment");
  };
  return {
    unfolded: children.filter((c) => c.state === "open" && foldable(c)),
    undecided: children.filter((c) => c.state === "open" && !isDecided(set, c)),
  };
}

export const decidedTitle = (e: StatusEntry): string => (e.date ? `Wording decided ${fmtDate(e.date)}` : "Wording decided");

/** "ballot 3", or the name alone when it already says so ("Email ballot 3"). */
export const ballotLabel = (name: string): string => (/^\d+$/.test(name) ? `ballot ${name}` : name);

export const histMeta = (s: StatusEntry): string[] => {
  const out: string[] = [];
  if (s.by) out.push(s.by);
  if (s.date) out.push(fmtDate(s.date));
  if (s.ballot) out.push(ballotLabel(s.ballot));
  return out;
};

export const STATE_WORDS: Record<Exclude<StateEvent["event"], "fold">, string> = {
  withdraw: "Withdrawn",
  restore: "Restored",
  "cycle-closed": "Closed with the cycle",
  "held-over": "Held over",
  "hold-undone": "Hold-over taken back",
};

export const stateWords = (p: SnapProposal, event: StateEvent["event"]): string =>
  event === "fold" ? `Folded into #${p.parentId}` : STATE_WORDS[event];

/** `p.stateHistory` without any hold-over that was taken back, or the taking back: what stands. */
export function standingState(p: SnapProposal): StateEvent[] {
  const undone = new Set(p.stateHistory.flatMap((e) => (e.undoes === undefined ? [] : [e.undoes])));
  return p.stateHistory.filter((e) => e.event !== "hold-undone" && !undone.has(e.id));
}

/** The newest event recorded on `proposals`: the highest row id, so a date the recorder chose cannot reorder it. Every kind of event counts. */
export function latestRecorded(
  set: SetSnapshot,
  proposals: readonly SnapProposal[],
): { p: SnapProposal; id: number; label: string; date?: string } | undefined {
  let last: { p: SnapProposal; id: number; label: string; date?: string } | undefined;
  for (const p of proposals) {
    const add = (e: { id: string; date?: string }, label: string) => {
      if (Number(e.id) > (last?.id ?? 0)) last = { p, id: Number(e.id), label, ...(e.date && { date: e.date }) };
    };
    for (const e of p.statusHistory) add(e, set.config.statuses.find((s) => s.id === e.status)?.label ?? e.status);
    for (const e of p.considerationHistory)
      add(e, { begin: "Vote opened", release: "Vote closed without a result", agree: "Wording agreed" }[e.action]);
    for (const e of p.stateHistory) add(e, stateWords(p, e.event));
    for (const e of p.placementHistory ?? []) add(e, "Placement vote");
    for (const e of [...p.statusHistory, ...(p.placementHistory ?? [])]) for (const c of e.corrections ?? []) add(c, "Count corrected");
  }
  return last;
}

/** The title of a document in the set, or its id when the set does not list it. */
export const docTitle = (set: SetSnapshot, docId: string): string => set.config.documents.find((d) => d.id === docId)?.title ?? docId;

/** What `q` changes against its parent's wording, per document: the wording a fold would write into the parent (SPEC §5). */
export function againstParent(set: SetSnapshot, q: SnapProposal, parent: SnapProposal) {
  return set.documents.flatMap((def) => {
    if (q.behind?.result === "conflict" && !(q.edits[def.id] ?? []).length) return [];
    const base = splitlines(effectiveText(set, parent, def.id));
    const edits = editsOf(base, splitlines(effectiveText(set, q, def.id)));
    return edits.length
      ? [
          {
            def,
            base,
            result: mergeEdits(base, [[q.id, edits]]),
            touched: articlesTouched(base, edits, subUnitOf(set.config.documents.find((c) => c.id === def.id)?.structure)),
          },
        ]
      : [];
  });
}

/** Who can read what is posted here, by the site's visibility (SPEC §15). A redacted site hides names from members too. */
export const readersLine = (visibility: Visibility | undefined): string =>
  visibility === "private"
    ? "Only people on this site’s sign-in list can read this, with your name."
    : visibility === "redacted"
      ? "Anyone can read this, without your name."
      : "Anyone can read this, with your name.";
/** The question before a comment is withdrawn (SPEC §9). */
export const withdrawAsk = (visibility: Visibility | undefined): string =>
  visibility === "private"
    ? "Withdraw this comment? It stays in the record, marked withdrawn by author, and cannot be edited."
    : "Withdraw this comment? Its words are hidden while anyone can read this site, it stays marked withdrawn by author, and this cannot be undone.";
/** What withdrawing a comment does to its words, for the line under a comment box (SPEC §9). */
export const withdrawLine = (visibility: Visibility | undefined): string =>
  visibility === "private"
    ? "You can withdraw it, but it stays readable."
    : "You can withdraw it, which hides its words while anyone can read this site.";

const isHeading = (line: string): boolean => /^#{2,3} /.test(line);

/** What `edits` do to the place they change, as the end of "Conflicts with #x, which …" (SPEC §5). */
function doing(base: string[], edits: Edit[], words: ReturnType<typeof unitWords>): string {
  const filled = (i: number) => !!base[i]?.trim();
  const body = (i: number) => filled(i) && !isHeading(base[i]!);
  if (edits.every(([from, to]) => from === to)) {
    const [at, , added] = edits[0]!;
    let before = at - 1;
    while (before >= 0 && !filled(before)) before--;
    if (before >= 0 && isHeading(base[before]!)) return "adds after this heading";
    // Between two lines of one paragraph the addition changes that paragraph; it does not follow it.
    if (body(at - 1) && body(at) && !isHeading(added[0] ?? "")) return "rewrites this paragraph";
    return "adds after this paragraph";
  }
  const gone = new Set<number>();
  for (const [from, to] of edits) for (let i = from; i < to; i++) if (filled(i)) gone.add(i);
  // Each paragraph a changed line belongs to, by its first line.
  const paragraphs = new Set<number>();
  for (const i of gone) {
    if (!body(i)) continue;
    let first = i;
    while (body(first - 1)) first--;
    paragraphs.add(first);
  }
  const these = paragraphs.size > 1 ? "these paragraphs" : paragraphs.size ? "this paragraph" : "this heading";
  if (!edits.every(([, , added]) => added.every((line) => !line.trim()))) return `rewrites ${these}`;
  // A struck heading takes its unit's name only when nothing under it is left.
  for (const i of [...gone].sort((a, b) => a - b)) {
    const level = /^(#{2,3}) /.exec(base[i]!)?.[1]!.length;
    if (!level) continue;
    let end = i + 1;
    while (end < base.length && !(isHeading(base[end]!) && base[end]!.indexOf(" ") <= level)) end++;
    if (base.slice(i, end).every((line, n) => !line.trim() || gone.has(i + n)))
      return `strikes this ${level === 2 ? words.top : words.sub}`;
  }
  for (const first of paragraphs) for (let i = first; body(i); i++) if (!gone.has(i)) return `rewrites ${these}`;
  return paragraphs.size ? `strikes ${these}` : "rewrites this heading";
}

/** What `other` does where it cannot pass with `id`, in every document and place they collide. */
export function clashWords(set: SetSnapshot, id: string, other: string): string {
  const theirs = set.proposals.find((q) => q.id === other);
  const said = set.documents.flatMap((d) => {
    const base = splitlines(d.base.text);
    const words = unitWords(set.config.documents.find((c) => c.id === d.id)?.structure);
    return mergeDocument(set, d.id, [id, other]).segments.flatMap((s) => {
      if (s.kind !== "conflict") return [];
      const [start, end] = s.base;
      const here = ((theirs?.edits[d.id] ?? []) as unknown as Edit[]).filter((e) => touchesHunk(e, { start, end }));
      return here.length ? [doing(base, here, words)] : [];
    });
  });
  return [...new Set(said)].join(" and ");
}

/** Where a proposal changes the text: each heading unit it touches, and each point it adds at (two new units there have no heading in common). */
function placesOf(set: SetSnapshot, p: SnapProposal): string[] {
  return set.documents.flatMap((d) => {
    const written = p.behind?.written?.[d.id];
    const edits = (written?.edits ?? p.edits[d.id] ?? []) as unknown as Edit[];
    return [
      ...articlesTouched(splitlines(written?.base ?? d.base.text), edits).map((t) => `${d.id}|${t.article}|${t.section}`),
      // A line number in the text it was written on names no place in today's.
      ...(written ? [] : edits.filter(([from, to]) => from === to).map(([from]) => `${d.id}|+${from}`)),
    ];
  });
}

/** What the chair may tick as competing with `p` (SPEC §5): open proposals that change the same place, and whatever is already ticked. */
export function competingChoices(set: SetSnapshot, p: SnapProposal, ticked: readonly string[]): SnapProposal[] {
  const mine = new Set(placesOf(set, p));
  const clashing = new Set(conflictMap(set, p.id).get(p.id));
  return set.proposals.filter(
    (x) =>
      x.id !== p.id &&
      !x.parentId &&
      (ticked.includes(x.id) || (x.state === "open" && (clashing.has(x.id) || placesOf(set, x).some((place) => mine.has(place))))),
  );
}
