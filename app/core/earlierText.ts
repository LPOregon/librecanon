// How a proposal written on an earlier text is shown beside today's, and how it gets there (SPEC §5): the passage as it is adopted now, what
// is done next and by whom, and where a settled one stands in the text today. Pure.
import { articlesTouched, shortCite, subUnitOf } from "./compute";
import { isDecided } from "./decision";
import { adoptedNote } from "./documentChanges";
import type { DrawnBlock } from "./drawn";
import { applyEdits, effectiveText, ownParent, retypable } from "./edit/draft";
import { fmtDate } from "./format";
import { sketchOf, todaysPassages } from "./ideaPlace";
import { editsOf, type Edit } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import { closedWording } from "./proposalView";
import type { SetSnapshot, SnapProposal } from "./snapshot";

/** `cites`: where the passages stand in today's text. A passage without blocks has left it. */
export type PassageToday = { docId: string; cites: string[]; base: string[]; passages: DrawnBlock[][] };

const wordsIn = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** How much of `a` stands in `b`, by its words: 1 for all of it. */
const shared = (a: string, b: string): number => {
  const left = new Set(wordsIn(b));
  const words = wordsIn(a);
  return words.length ? words.filter((w) => left.has(w)).length / words.length : 0;
};

/**
 * A new section put in front of the passage is part of the same change of the text: where one of today's paragraphs is the passage itself,
 * by most of its words, only that one is meant.
 */
function narrowed(blocks: DrawnBlock[], base: string[], was: string): DrawnBlock[] {
  const paras = blocks.filter((b) => b.level === 0);
  if (paras.length < 2) return blocks;
  const near = paras.map((b) => shared(was, b.pieces.map((x) => base.slice(...x.base).join(" ")).join(" ")));
  const best = Math.max(...near);
  return best > 0.5 ? [paras[near.indexOf(best)]!] : blocks;
}

/** For a proposal that no longer fits, each passage it changes as it reads today: in the adopted text, or in the wording it amends. */
export function passagesToday(set: SetSnapshot, p: SnapProposal): PassageToday[] {
  const parent = ownParent(set, p);
  return Object.entries(p.behind?.result === "conflict" ? (p.behind.written ?? {}) : {}).flatMap(([docId, w]) => {
    const adopted = set.documents.find((d) => d.id === docId)?.base.text;
    if (adopted === undefined || !w.edits.length) return [];
    const now = parent ? effectiveText(set, parent, docId) : adopted;
    const text = applyEdits(w.base, w.edits);
    const from = sketchOf(p.id, w.base, text);
    const { base, passages: all } = todaysPassages({ docId, state: "changed", base: w.base, text }, now);
    const passages = all.map((blocks, i) => narrowed(blocks, base, from.base.slice(from.parts[i]!.lo, from.parts[i]!.hi).join(" ")));
    const lines = passages.flatMap((blocks) => blocks.flatMap((b): Edit[] => (b.line === null ? [] : [[b.line, b.line + 1, []]])));
    const unit = subUnitOf(set.config.documents.find((c) => c.id === docId)?.structure);
    const cites = [...new Set(articlesTouched(base, lines, unit).map(shortCite))].filter(Boolean);
    return [{ docId, cites, base, passages }];
  });
}

/** Where a settled proposal's passages stand in the text today: one line in each document it changes. */
export const placesToday = (set: SetSnapshot, p: SnapProposal): Array<{ doc: string; line: number }> =>
  closedWording(set, p).flatMap(({ docId, base, edits }) => {
    const text = set.documents.find((d) => d.id === docId)?.base.text;
    const at = edits[0]?.[0];
    if (text === undefined || at === undefined) return [];
    const now = splitlines(text);
    // Moved down by every change wholly above it; an insertion at the very place stays below the line landed on.
    let line = editsOf(splitlines(base), now).reduce(
      (to, [from, end, lines]) => (end <= at && from < at ? to + lines.length - (end - from) : to),
      at,
    );
    while (line < now.length - 1 && !now[line]?.trim()) line++;
    return [{ doc: docId, line: Math.max(0, Math.min(line, now.length - 1)) }];
  });

const REOPEN = "The chair chooses Reopen.";
const SET_ASIDE = "The chair chooses Close the vote, which sets the decision aside.";
const RECORD = "The chair records the committee’s decision on the fitted wording (Record the result).";

/**
 * How a proposal the committee decided on an earlier text is fitted to the new one: every step with who takes it, and which one is next. It
 * is read from the record, so it stays on the page from the first step to the last. Null where no step is left, or none of this applies.
 */
export function fittingSteps(set: SetSnapshot, p: SnapProposal): { steps: string[]; next: number } | null {
  if (p.state !== "open" || p.passedFirst !== undefined || p.minorityReport) return null;
  const decided = isDecided(set, p);
  const takenBack = new Set(p.statusHistory.flatMap((e) => (e.reconsiders === undefined ? [] : [e.reconsiders])));
  const reopened = p.statusHistory.findLast((e) => takenBack.has(e.id));
  if (!decided && !reopened) return null;
  const can = p.behind ? retypable(p) : true;
  const steps = can
    ? [REOPEN, SET_ASIDE, "Its author chooses Update and fits the wording by hand.", RECORD]
    : [REOPEN, SET_ASIDE, "Its author or the chair withdraws it: its wording on the earlier text cannot be read, so it cannot be fitted."];
  if (p.behind?.result === "conflict") return { steps, next: decided ? 0 : p.locked ? 1 : 2 };
  // Fitted since: what was decided stood on a text that is no longer the adopted one, and the wording was changed after it.
  if (decided || p.behind || p.parentId !== undefined || (p.wordingRevision ?? p.revision) <= (reopened!.boundRev ?? Infinity)) return null;
  const shas = Object.entries(reopened!.wording?.baseShas ?? {});
  return shas.some(([doc, sha]) => set.documents.some((d) => d.id === doc && d.base.sha !== sha)) ? { steps, next: 3 } : null;
}

/** What is on an earlier text, told apart as the proposal page tells it: what the committee decided there has to be fitted again (`next`
 * is the step that page names), the rest only updated. */
export function onEarlierText(set: SetSnapshot, behind: SnapProposal[]) {
  const toFit = behind.flatMap((p) => {
    const fitting = fittingSteps(set, p);
    return fitting ? [{ p, next: fitting.steps[fitting.next]! }] : [];
  });
  return { toFit, toUpdate: behind.filter((p) => !toFit.some((x) => x.p === p)) };
}

/** The day in a document's "adopted" line, which is free text: "12 Dec 2026"; undefined where it names none. */
export function adoptedDay(text: string): string | undefined {
  const note = adoptedNote(text) ?? "";
  const iso = /\b\d{4}-\d{2}-\d{2}\b/.exec(note)?.[0];
  if (iso) return fmtDate(iso);
  const [, day, month, year] = /\b(\d{1,2}) ([A-Z][a-z]{2})[a-z]*\.? (\d{4})\b/.exec(note) ?? [];
  return day && `${day} ${month} ${year}`;
}

/** "the adopted text of 12 Dec 2026", or the proposal it amends: what `p` was last restated on. No day where its documents name several. */
export function restatedOn(set: SetSnapshot, p: SnapProposal): string {
  if (p.parentId !== undefined) return `#${p.parentId}`;
  const touched = set.documents.filter((d) => p.edits[d.id]?.length);
  const days = new Set(touched.map((d) => adoptedDay(d.base.text)));
  const [day] = days;
  return days.size === 1 && day ? `the adopted text of ${day}` : "the adopted text";
}
