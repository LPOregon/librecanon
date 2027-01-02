// What the proposal screen derives from the snapshot alone: which statuses a role may set, which decisions a reconsideration
// reopens, which amendments still await folding. Pure: the screen and its sheets call these with the same inputs.
import { boundWording, droppedByReopening, isDecided, placedAnew, recordedBy, standingDecision } from "./decision";
import { applyEdits, effectiveText, misfit, ownParent } from "./edit/draft";
import { addDays, dayOf, fmtDate, today } from "./format";
import {
  articlesTouched,
  citeParts,
  mergeDocument,
  procedureFor,
  ruleRank,
  ruleScope,
  shortCite,
  subUnitOf,
  type Touched,
} from "./compute";
import { changesSeveral } from "./alsoHere";
import { shortTitleOf } from "./docLabel";
import { unitWords } from "./edit/sections";
import { touchesHunk } from "./edit/selection";
import { editsOf, type Edit } from "./merge/difflib";
import { mergeEdits, rebase, splitlines } from "./merge/merge";
import { COUNTED, SPELLED } from "./numberWords";
import { conflictMap, leftOut, packageList } from "./report";
import { visibleProposals } from "./select";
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
export const heldWords = (to: string, day = today()): string =>
  to > day ? `Held over until ${fmtDate(to)}` : `Back on the list since ${fmtDate(to)}`;

/** `heldOver` while its date is still ahead; from the day itself the proposal is back on the list (SPEC §5). */
export function heldNow(set: SetSnapshot, p: SnapProposal, day = today()): ReturnType<typeof heldOver> {
  const held = heldOver(set, p);
  return held && held.to > day ? held : null;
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

/** The direct amendments to `p` still open, in id order. */
export const openAmendments = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals
    .filter((c) => c.parentId === p.id && c.state === "open")
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

/** The note the close writes on an amendment whose wording is in the proposal it amends (SPEC §19). */
export const takenNote = (parent: string): string => `Its wording was taken into #${parent}.`;

/**
 * The parent whose wording holds everything this amendment changes, whatever its own state. A text imported since may have moved both off
 * what they were written on: where neither fits it any more, each is read on its own earlier text.
 */
export function takenInto(set: SetSnapshot, p: SnapProposal): string | undefined {
  const kept = takenKnown.get(p);
  if (kept?.set === set) return kept.parent;
  const parent = readTaken(set, p);
  takenKnown.set(p, { set, parent });
  return parent;
}
/** Worked out once for each proposal of a snapshot, which never changes: a list asks for every pair of rows. */
const takenKnown = new WeakMap<SnapProposal, { set: SetSnapshot; parent: string | undefined }>();
function readTaken(set: SetSnapshot, p: SnapProposal): string | undefined {
  const parent = ownParent(set, p);
  if (!parent) return undefined;
  if (p.behind?.result === "empty") return parent.id;
  if (p.behind?.result !== "conflict") {
    // Two with no edits at all hold the same words only where the text already has the parent's.
    const real = parent.behind?.result === "empty" || [p, parent].some((x) => Object.values(x.edits).some((edits) => edits.length));
    return real ? parentIncludes(set, p) : undefined;
  }
  const mine = Object.entries(p.behind.written ?? {});
  const held = mine.every(([doc, w]) => {
    const theirs = parent.behind?.written?.[doc];
    return (
      theirs &&
      rebase(splitlines(w.base), splitlines(applyEdits(theirs.base, theirs.edits)), splitlines(applyEdits(w.base, w.edits))).result ===
        "empty"
    );
  });
  return mine.length > 0 && held ? parent.id : undefined;
}

/**
 * An open, undecided amendment whose words are in its parent (SPEC §5): finished, with nothing left to decide, and counted nowhere as
 * waiting. The parent's id, else undefined. Read from the record each time, so it is open again by itself if the parent moves away. Not
 * while its vote is open, which still has to be closed.
 */
export const inParent = (set: SetSnapshot, p: SnapProposal): string | undefined =>
  p.state === "open" && !p.locked ? takenInto(set, p) : undefined;
/** Its chip, in place of the status's. */
export const inParentChip = (parent: string): string => `In #${parent}`;
/** Its page's line, in place of what its author or the chair could still do. */
export const inParentLine = (parent: string): string => `#${parent} now has this wording. Nothing is left to decide.`;

/** The direct amendments to `p` the committee has still to decide, in id order: what "N amendments to decide" and "N new amendments" count. */
export const amendmentsToDecide = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  foldState(set, openAmendments(set, p)).undecided.filter((c) => !inParent(set, c));

/** The folded line of a note for them: a single one by its title, which quotes the words it changes; "" for none. */
export function amendmentsLine(set: SetSnapshot, p: SnapProposal): string {
  const [one, ...more] = amendmentsToDecide(set, p);
  if (!one) return "";
  return more.length ? `${more.length + 1} amendments to decide` : `#${one.id}: ${one.title}`;
}

/** An amendment to settle before something else can go on, and how: decide it, withdraw it when its change is already in the wording (`empty`),
 *  fold it, or reopen one that no longer fits. */
export type First = { child: SnapProposal; why: "decide" | "empty" | "fold" | "misfit" };

/** How the undecided amendment `child` is settled: one with nothing left to change is offered no vote (SPEC §5). */
export const toSettle = (child: SnapProposal): First => ({
  child,
  why: !child.locked && child.behind?.result === "empty" ? "empty" : "decide",
});

/** What keeps the amendment `p` from being folded (SPEC §5): the deepest amendment below still to settle, or `p` itself. */
export function foldBlock(set: SetSnapshot, p: SnapProposal): First | null {
  const { unfolded, undecided } = foldState(set, openAmendments(set, p));
  const next = unfolded[0] ?? undecided[0];
  if (next) return foldBlock(set, next) ?? (unfolded[0] ? { child: next, why: "fold" } : toSettle(next));
  return isDecided(set, p) && misfit(set, p) ? { child: p, why: "misfit" } : null;
}

export const decidedTitle = (e: StatusEntry): string => (e.date ? `Wording decided ${fmtDate(e.date)}` : "Wording decided");

/** "ballot 3", or the name alone when it already says so ("Email ballot 3"). */
export const ballotLabel = (name: string): string => (/^\d+$/.test(name) ? `ballot ${name}` : name);

/** When it was recorded, on which ballot and by whom, of a decision, a placement vote or an agreement: the recorder is named as one (SPEC §5). */
export const histMeta = (s: { by?: string | undefined; date?: string | undefined; ballot?: string | undefined }): string[] =>
  [s.date && fmtDate(s.date), s.ballot && ballotLabel(s.ballot), recordedBy(s.by)].filter((part): part is string => !!part);

export const STATE_WORDS: Record<Exclude<StateEvent["event"], "fold">, string> = {
  withdraw: "Withdrawn",
  restore: "Restored",
  "cycle-closed": "Closed with the cycle",
  "held-over": "Held over",
  "hold-undone": "Hold-over taken back",
  assigned: "Assigned to a new author",
  outcome: "Outcome recorded",
  "goes-with": "Goes with changed",
};

export const stateWords = (p: SnapProposal, event: StateEvent["event"]): string =>
  event === "fold" ? `Folded into #${p.parentId}` : STATE_WORDS[event];

/** Events that change nothing of where a proposal stands: a hold-over taken back, a change of author, a later outcome, what it goes with. */
const ASIDE: ReadonlySet<StateEvent["event"]> = new Set(["hold-undone", "assigned", "outcome", "goes-with"]);
/** `p.stateHistory` without those, or any hold-over that was taken back: what stands. */
export function standingState(p: SnapProposal): StateEvent[] {
  const undone = new Set(p.stateHistory.flatMap((e) => (e.undoes === undefined ? [] : [e.undoes])));
  return p.stateHistory.filter((e) => !ASIDE.has(e.event) && !undone.has(e.id));
}

/** The highest event id on the record, 0 for none: every kind of event counts but a change of what goes with what, which moves nothing. */
export const newestEvent = (set: SetSnapshot): number => set.proposals.reduce((last, p) => Math.max(last, newestOn(p)), 0);
/** The same for one proposal. */
export function newestOn(p: SnapProposal): number {
  const votes = [...p.statusHistory, ...(p.placementHistory ?? [])];
  const state = p.stateHistory.filter((e) => e.event !== "goes-with"); // a result form open meanwhile stays current (SPEC §5)
  const all = [...votes, ...p.considerationHistory, ...state, ...votes.flatMap((v) => v.corrections ?? [])];
  return all.reduce((last, e) => Math.max(last, Number(e.id)), 0);
}

export type Latest = { p: SnapProposal; id: number; label: string; date?: string; placement?: true };

/**
 * "Latest recorded" (SPEC §8): the newest decision that was not reopened since, agreed wording or report placement that carried. By the
 * highest row id, so a date the recorder chose cannot reorder it. `placement`: `label` follows "Report order: #<id>".
 */
export function latestRecorded(set: SetSnapshot, proposals: readonly SnapProposal[]): Latest | undefined {
  let last: Latest | undefined;
  for (const p of proposals) {
    const add = (e: { id: string; date?: string }, label: string, placement?: true) => {
      if (Number(e.id) > (last?.id ?? 0))
        last = { p, id: Number(e.id), label, ...(e.date && { date: e.date }), ...(placement && { placement }) };
    };
    const reopened = new Set(p.statusHistory.map((e) => e.reconsiders));
    for (const e of p.statusHistory) {
      const def = set.config.statuses.find((s) => s.id === e.status);
      if (def?.decided && e.reconsiders === undefined && !reopened.has(e.id)) add(e, def.label);
    }
    for (const e of p.considerationHistory) if (e.action === "agree") add(e, "Wording agreed");
    for (const e of p.placementHistory ?? [])
      if (e.carried && !reopened.has(e.decision))
        add(e, { primary: "in the main report", reserve: "only if there is time", cut: "removed from the report" }[e.placement], true);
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
    ? "Only people on this site’s sign-in list can read this, with your name, while this site is private."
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

/** Each place where `other` cannot pass with `id`: where it is, cited, and what `other` does there. */
function collisions(set: SetSnapshot, id: string, other: string): { at: string; does: string }[] {
  const [mine, theirs] = [id, other].map((x) => set.proposals.find((q) => q.id === x));
  return set.documents.flatMap((d) => {
    const base = splitlines(d.base.text);
    const def = set.config.documents.find((c) => c.id === d.id);
    const words = unitWords(def?.structure);
    return mergeDocument(set, d.id, [id, other]).segments.flatMap((s) => {
      if (s.kind !== "conflict") return [];
      const [start, end] = s.base;
      const touching = (p: SnapProposal | undefined) =>
        ((p?.edits[d.id] ?? []) as unknown as Edit[]).filter((e) => touchesHunk(e, { start, end }));
      const here = touching(theirs);
      if (!here.length) return [];
      // The narrower of the two sides: where one strikes a whole article, the other's section is the place they meet.
      const [at] = [touching(mine), here]
        .map((edits) => [...new Set(articlesTouched(base, edits, subUnitOf(def?.structure)).map(placeCite))].filter(Boolean))
        .filter((cites) => cites.length)
        .sort((a, b) => a.length - b.length);
      return [{ at: at?.join(", ") ?? "", does: doing(base, here, words) }];
    });
  });
}

/** What `other` does where it cannot pass with `id`, in every document and place they collide. */
export function clashWords(set: SetSnapshot, id: string, other: string): string {
  return [...new Set(collisions(set, id, other).map((c) => c.does))].join(" and ");
}

/**
 * What follows "Conflicts with #x" (SPEC §5): ", which rewrites this paragraph". Where `id` changes several places, "this" would not say
 * which, so each is named: " at Policy 1.2, which rewrites the paragraph". "" when there is nothing to add.
 */
export function clashTail(set: SetSnapshot, id: string, other: string): string {
  const p = set.proposals.find((q) => q.id === id);
  if (!p || !changesSeveral(set, p)) {
    const does = clashWords(set, id, other);
    return does ? `, which ${does}` : "";
  }
  const byPlace = new Map<string, Set<string>>();
  for (const { at, does } of collisions(set, id, other))
    byPlace.set(at, (byPlace.get(at) ?? new Set()).add(does.replace(/\b(?:this|these)\b/, "the")));
  return [...byPlace].map(([at, does]) => `${at && ` at ${at}`}, which ${[...does].join(" and ")}`).join(", and");
}

/** The rule one document's changes are adopted by. `title`: the document's short one; `places`: the articles the rule answers for. */
export type DocumentRule = { docId: string; title: string; places: string[]; label: string; detail?: string; exceptional: boolean };

/**
 * Each changed document with its own adopting rule, strictest first (SPEC §8 "Procedure summary"). More than one rule applies where the
 * entries differ in `label` or `detail`.
 */
export function documentRules(set: SetSnapshot, changes: readonly { docId: string; base: string[]; edits: Edit[] }[]): DocumentRule[] {
  const titles = shortTitleOf(set.config.documents);
  return changes
    .filter((c) => c.edits.length > 0)
    .map(({ docId, base, edits }): DocumentRule => {
      const unit = subUnitOf(set.config.documents.find((d) => d.id === docId)?.structure);
      const { label, detail, exceptional } = procedureFor(set, docId, articlesTouched(base, edits, unit));
      return {
        docId,
        title: titles.get(docId) ?? docId,
        places: ruleScope(set, docId, base, edits),
        label,
        ...(detail && { detail }),
        exceptional: !!exceptional,
      };
    })
    .filter((r) => r.label)
    .sort((a, b) => ruleRank(set, a.label) - ruleRank(set, b.label));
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

/** "Rule 1.1", where the rule's own number says it all; else as every list cites it ("Art. VII §4"). */
export const placeCite = (t: Touched): string => {
  const { unit, num } = citeParts(t);
  return num?.includes(".") && unit !== "Section" ? `${unit} ${num}` : shortCite(t);
};

/** The places a proposal changes, cited one by one; one in conflict by the text it was written on. */
export const citesOf = (set: SetSnapshot, p: SnapProposal): string[] => [
  ...new Set(
    set.documents.flatMap((d) => {
      const written = p.behind?.written?.[d.id];
      const edits = (written?.edits ?? p.edits[d.id] ?? []) as unknown as Edit[];
      const unit = subUnitOf(set.config.documents.find((c) => c.id === d.id)?.structure);
      return articlesTouched(splitlines(written?.base ?? d.base.text), edits, unit)
        .map(placeCite)
        .filter(Boolean);
    }),
  ),
];

/**
 * "Report item N", as Reports numbers it, by id (SPEC §8). Only for what the saved report order names and the amendments printed with it: with
 * no saved order, or for an item recommended since, there is no number, since the next decision would change it.
 */
export function reportItems(set: SetSnapshot): Map<string, number> {
  const saved = new Set(Array.isArray(set.config.report_order) ? (set.config.report_order as string[]) : []);
  const named = (p: SnapProposal | undefined): boolean => !!p && (p.parentId === undefined ? saved.has(p.id) : named(ownParent(set, p)));
  return new Map(saved.size ? packageList(set).flatMap((p, i) => (named(p) ? [[p.id, i + 1] as const] : [])) : []);
}

/** "19 recommended (1 already in the adopted text)": how many of `listed` have this status, and how many of those the report no longer prints. */
export function statusCount(set: SetSnapshot, listed: readonly SnapProposal[], status: StatusDef): string {
  const held = new Set(leftOut(set).adopted.map((p) => p.id));
  const rows = visibleProposals([...listed], status.id);
  const already = rows.filter((p) => held.has(p.id)).length;
  return `${rows.length} ${status.label.toLowerCase()}${already ? ` (${already} already in the adopted text)` : ""}`;
}

/** What the chair may tick as competing with `p` (SPEC §5): open proposals that change the same place, and whatever is already ticked. */
export function competingChoices(set: SetSnapshot, p: SnapProposal, ticked: readonly string[]): SnapProposal[] {
  const mine = new Set(placesOf(set, p));
  const clashing = new Set(conflictMap(set, p.id).get(p.id));
  let top = p; // what p amends, at any depth, is not a version competing with it
  for (let up: SnapProposal | undefined; (up = set.proposals.find((q) => q.id === top.parentId));) top = up;
  return set.proposals.filter(
    (x) =>
      x.id !== top.id &&
      !x.parentId &&
      (ticked.includes(x.id) || // one it goes with since too: a tick the sheet hid could not be taken out
        (x.state === "open" &&
          !p.goesWith?.includes(x.id) && // one it goes with is no choice against it
          (clashing.has(x.id) || placesOf(set, x).some((place) => mine.has(place))))),
  );
}

type ClosedDoc = { docId: string; base: string; edits: Edit[] };

/**
 * The wording a closed proposal is read by (SPEC §5, §19): what its standing decision was taken on, on the text of that day. Without a
 * decision, or when that wording cannot be read or has since been placed on the text shown, the proposal's own.
 */
export function closedWording(set: SetSnapshot, p: SnapProposal): ClosedDoc[] {
  const decision = standingDecision(set, p);
  const kept = p.behind?.written ?? p.behind?.included;
  // Behind again with no text kept for it, its own edits are measured on a later text: the decision's wording is the better record.
  const own = decision && placedAnew(p, decision) && (!p.behind || kept);
  const bound = decision && !own ? boundWording(set, p, decision) : undefined;
  if (bound?.kind === "shown") return bound.docs.map((d) => ({ docId: d.docId, base: d.base.join("\n"), edits: d.edits }));
  const docs = set.documents
    .map((d) => ({
      docId: d.id,
      base: kept?.[d.id]?.base ?? d.base.text,
      edits: [...(kept?.[d.id]?.edits ?? p.edits[d.id] ?? [])] as Edit[],
    }))
    .filter((d) => d.edits.length > 0);
  if (docs.length) return docs;
  // Nothing of it is left to rebase (withdrawn from a vote, then taken up by the adopted text): the wording last recorded on it.
  const last = [...p.statusHistory, ...(p.considerationHistory ?? [])]
    .filter((e) => e.wording)
    .sort((a, b) => Number(b.id) - Number(a.id))[0];
  const recorded = last && boundWording(set, p, last);
  return recorded?.kind === "shown" ? recorded.docs.map((d) => ({ docId: d.docId, base: d.base.join("\n"), edits: [...d.edits] })) : [];
}

/** `edits` that fall in lines `from` to `to`, applied to those lines. */
const applied = (base: string[], edits: Edit[], from: number, to: number): string[] => {
  const out: string[] = [];
  let at = from;
  for (const [a, b, lines] of edits) {
    if (a < from || b > to) continue;
    out.push(...base.slice(at, a), ...lines);
    at = b;
  }
  return [...out, ...base.slice(at, to)];
};

/** Whether a change in the text falls where a hunk does: on its lines, or at the place it only adds at. */
const meets = ([a, b]: Edit, from: number, to: number): boolean =>
  from === to ? a <= from && from <= b : a === b ? from < a && a < to : a < to && b > from;

const NUMBER = new RegExp(`^(#+\\s+)(?:(?:\\p{L}+\\.?\\s+)?(?:\\d+(?:\\.\\d+)*|[IVXLC]+)|${COUNTED}\\s+${SPELLED})[.:]?\\s+(?=\\S)`, "u");
/** A heading without the number an import gives it: a new section is written without one. */
const unnumbered = (line: string): string => line.replace(NUMBER, "$1");

/** How often `block` stands in `lines`, blank lines at its ends aside. */
function standing(lines: string[], block: string[]): number {
  let n = 0;
  for (let i = 0; i + block.length <= lines.length; i++) if (block.every((l, k) => unnumbered(lines[i + k]!) === unnumbered(l))) n++;
  return n;
}

const trimBlank = (lines: readonly string[]): string[] => {
  const from = lines.findIndex((l) => l.trim());
  return from < 0 ? [] : lines.slice(from, lines.findLastIndex((l) => l.trim()) + 1);
};

/** Whether the adopted text holds this wording: each passage written stands in it, and each one only struck is gone. */
// shortcut: a sentence the meeting added beside the proposed one still counts as holding it; compare whole paragraphs if that is reported.
function inText(set: SetSnapshot, { docId, base, edits }: ClosedDoc): boolean {
  const text = set.documents.find((d) => d.id === docId)?.base.text;
  if (text === undefined) return false;
  const old = splitlines(base);
  const now = splitlines(text);
  return edits.every(([from, to, lines]) => {
    const written = trimBlank(lines);
    if (written.length) return standing(now, written) > standing(old, written);
    const struck = trimBlank(old.slice(from, to));
    return !struck.length || standing(now, struck) < standing(old, struck);
  });
}

/** Whether the whole of a proposal's wording (as recommended, where it was) is in the adopted text (SPEC §19). Never for wording that cannot be read. */
export const recommendedInText = (set: SetSnapshot, p: SnapProposal): boolean => {
  if (p.behind?.result === "empty") return true;
  const wording = closedWording(set, p);
  return wording.length > 0 && wording.every((d) => inText(set, d));
};

/** The wording a restated decision stood on was not kept, so there is nothing to compare. */
function unkept(set: SetSnapshot, p: SnapProposal): boolean {
  const decision = standingDecision(set, p);
  return !!decision && placedAnew(p, decision) && !!p.behind && !(p.behind.written ?? p.behind.included);
}

/** The recommended wording is not there to compare with the adopted text: its restated text was not kept, or none can be read. */
export const unreadWording = (set: SetSnapshot, p: SnapProposal): boolean =>
  p.behind?.result !== "empty" && (unkept(set, p) || closedWording(set, p).length === 0);

/** Noted "Adopted as recommended", yet the adopted text reads otherwise: said beside the note, which stays as the admin wrote it. */
export const differsFromRecommended = (set: SetSnapshot, p: SnapProposal): boolean =>
  /^adopted as recommended/i.test(closedWith(set, p)?.note ?? "") &&
  // Wording that cannot be read is not said to differ.
  !unreadWording(set, p) &&
  !recommendedInText(set, p);

/**
 * Where the text in force differs from what the committee recommended (SPEC §19), for a proposal noted as adopted or already in the text.
 * It is the text as it is now, which a later year may have changed again. A passage no longer there is left out, and so is a document
 * whose text has not changed since.
 */
export function outcomeText(set: SetSnapshot, p: SnapProposal): Array<{ docId: string; recommended: string; now: string }> {
  if (p.state !== "closed" || !/^(Adopted|Already)/i.test(closedWith(set, p)?.note ?? "")) return [];
  // Restated on a text that was not kept: against the wording as decided, later changes beside it would read as differences.
  if (unkept(set, p) || p.behind?.result === "empty") return [];
  return closedWording(set, p).flatMap(({ docId, base, edits }) => {
    if (inText(set, { docId, base, edits })) return [];
    const current = set.documents.find((d) => d.id === docId);
    const old = splitlines(base);
    const since = current ? editsOf(old, splitlines(current.base.text)) : [];
    const out: Array<{ docId: string; recommended: string; now: string }> = [];
    let done = -1;
    for (const [a, b] of edits) {
      if (a < done || (a === b && a === done)) continue; // drawn with the hunk before it
      let [from, to] = [a, b];
      // Widen to whole changes on both sides, so that the same lines are compared.
      for (let grew = true; grew;) {
        const near = [...since, ...edits].filter((e) => meets(e, from, to));
        const [low, high] = [Math.min(from, ...near.map((e) => e[0])), Math.max(to, ...near.map((e) => e[1]))];
        grew = low < from || high > to;
        [from, to] = [low, high];
      }
      done = to;
      const recommended = applied(old, edits, from, to).join("\n").trim();
      const now = applied(old, since, from, to).join("\n").trim();
      if (since.length && now !== recommended && (now || !recommended)) out.push({ docId, recommended, now });
    }
    return out;
  });
}

/** The clause `closeNote` (core/newTerm.ts) writes last. Anchored, so an admin's own words about another number link nothing. */
const CARRIED_AS = /(?:^|; )carried forward as #(\d+)$/i;

const closing = (p: SnapProposal) =>
  p.state === "closed" && !p.folded ? p.stateHistory.findLast((e) => e.event === "cycle-closed") : undefined;

/** The outcome noted at the close, without the clause that names the proposal it went on as. */
export const closeNoteText = (note: string): string => note.replace(CARRIED_AS, "");

/** What became of a proposal its cycle closed (SPEC §19): the outcome noted, or the latest one an admin recorded since (`later`), and the proposal it was carried forward as. */
export function closedWith(
  set: SetSnapshot,
  p: SnapProposal,
): { note: string; carried: SnapProposal | undefined; later?: StateEvent } | null {
  const e = closing(p);
  if (!e) return null;
  const as = Number(CARRIED_AS.exec(e.note ?? "")?.[1]);
  const carried = set.proposals.find((x) => x.number === as && x.cycle !== p.cycle);
  const later = p.stateHistory.findLast((x) => x.event === "outcome" && x.closes === e.id);
  if (later) return { note: later.note ?? "", carried, later };
  // A carried-to proposal that cannot be found is not named by its number: that is the internal one, not its letters.
  return { note: carried ? closeNoteText(e.note!) : (e.note ?? "").replace(/(carried forward) as #\d+$/i, "$1"), carried };
}

/** The closed proposal `p` was carried forward from; undefined for an origin typed by hand that only resembles one. */
export function carriedFrom(set: SetSnapshot, p: SnapProposal): SnapProposal | undefined {
  const [, number, id] = /^Carried forward from #(\d+) \(([^)]*)\), /.exec(p.origin ?? "") ?? [];
  return set.proposals.find((x) => x.number === Number(number) && x.id === id && x !== p && !!closing(x));
}

/**
 * A stored carried-forward note or origin as a person reads it: letters, never the internal numbers. The stored string keeps them
 * (`originText`, `closeNote` in core/newTerm.ts; the backup check reads them). `proposals` resolves a note's number; one it
 * does not hold is left out.
 */
export const shownCarried = (text: string, proposals: ReadonlyArray<{ number: number; id: string }> = []): string =>
  text
    .replace(/^Carried forward from #\d+ \(([^)]*)\), ([^,:]+)/, "Carried forward from #$1 ($2)")
    .replace(/((?:^|; )carried forward as #)(\d+)$/i, (_all, head: string, n: string) => {
      const id = proposals.find((x) => x.number === Number(n))?.id;
      return id === undefined ? head.slice(0, -" as #".length) : head + id;
    });

/** What a carried proposal's origin says of a hold that stood at the close (`originText`, core/newTerm.ts). */
export const HELD = "Held over with the reason “";
/** That part of an origin, a sentence of its own, or "". */
export const heldFrom = (origin: string | undefined): string => {
  const at = origin?.indexOf(HELD) ?? -1;
  if (at < 0) return "";
  const held = origin!.slice(at);
  return /[.!?]”$/.test(held) ? held : `${held}.`;
};

/** `closed` and what follows it: a colon, or a full stop before a note with a colon of its own. */
export const closedAs = (closed: string, note: string): string => `${closed}${note.includes(":") ? "." : ":"} ${note.replace(/\.$/, "")}`;

/** ", which ended: …", for one that went into its parent, folded or taken in; "" while the parent has not closed. */
function parentEnded(set: SetSnapshot, p: SnapProposal): string {
  const parent = ownParent(set, p);
  if (parent?.state === "withdrawn") return ", which was withdrawn";
  const end = parent && closedWith(set, parent);
  if (!end) return "";
  const outcome = end.note || (end.carried ? `carried forward as #${end.carried.id}` : "");
  return outcome ? `, which ended: ${outcome.replace(/\.$/, "")}` : ", which ended with no outcome recorded at the close";
}

/** Closed with the note that its wording was taken into its parent. */
export const closedTaken = (set: SetSnapshot, p: SnapProposal): boolean =>
  p.parentId !== undefined && closedWith(set, p)?.note === takenNote(p.parentId);

/** What a minority report on another decision closes as, printed or not. */
export const NO_OUTCOME = "a minority report, with no outcome of its own";

/** How a proposal its cycle closed ended, in one line (SPEC §19); "" for any other. */
export function endedWords(set: SetSnapshot, p: SnapProposal): string {
  if (p.state !== "closed") return "";
  if (p.folded) return `Folded into #${p.parentId}${parentEnded(set, p)}.`;
  const end = closedWith(set, p);
  const closedWords = `Closed with the ${p.cycle} cycle`;
  if (closedTaken(set, p)) return `${closedWords}: its wording was taken into #${p.parentId}${parentEnded(set, p)}.`;
  if (end?.note) return `${closedAs(closedWords, end.note)}.`;
  if (end?.carried) return `${closedWords}.`;
  if (p.minorityReport && p.minorityReport.for !== p.id) return `${closedWords}: ${NO_OUTCOME}.`;
  const held = p.behind?.onto === "adopted" && p.behind.result === "empty";
  return `${closedWords}. No outcome was recorded at the close.${held ? " Its wording is already in the adopted text." : ""}`;
}

/** The proposal a withdrawn one was replaced by, read from the last clause of the withdrawal that stands (SPEC §5): a restore ends it. */
export function replacedBy(set: SetSnapshot, p: SnapProposal): SnapProposal | undefined {
  const last = p.state === "withdrawn" ? p.stateHistory.findLast((e) => e.event === "withdraw") : undefined;
  const id = /(?:^|; )replaced by #([A-Za-z0-9.-]+)$/i.exec(last?.note ?? "")?.[1];
  return id === undefined ? undefined : set.proposals.find((x) => x.id === id && x !== p);
}

/** The parent's id when its wording already holds everything this amendment changes, so withdrawing the amendment takes nothing out. */
export const parentIncludes = (set: SetSnapshot, p: SnapProposal): string | undefined => {
  const parent = ownParent(set, p);
  return parent && p.behind?.result !== "conflict" && JSON.stringify([p.edits, p.blanks]) === JSON.stringify([parent.edits, parent.blanks])
    ? parent.id
    : undefined;
};

/** What the row and the chair's bar say of newly changed wording (SPEC §9), on the day it changed and the one after, in the instance's zone. A day
 *  ahead of the reader's reads as today: the record is right and their clock a little behind. */
export function rewordedWhen(p: SnapProposal, day: string): "today" | "yesterday" | null {
  if (!p.rewordedAt) return null;
  const on = dayOf(p.rewordedAt);
  return on >= day ? "today" : on === addDays(day, -1) ? "yesterday" : null;
}
