// What the selection popover offers for a selection (SPEC §9 Highlight to edit). The popover finds the lines; this decides the actions.
import { commentOn } from "./commentOn";
import { selectedParagraphRange, changedSeeds, proposalsTouching, touchesHunk, unchangedSourceRange, type SelectionHit, type Seed } from "./core/edit/selection";
import { ensureWorkerSession, mayComment, mayPropose, type Session } from "./core/session";
import type { SetSnapshot, SnapProposal } from "./core/snapshot";
import { effectiveText, ownParent } from "./core/edit/draft";
import { splitlines } from "./core/merge/merge";
import { editsOf } from "./core/merge/difflib";

export type PopoverAction = { label: string; run: () => void };

export function selectionActions(o: {
  set: SetSnapshot;
  who: Session | null;
  pick: SelectionHit;
  /** The document shown when the selection does not name one. */
  docId: string;
  comparisonParent?: SnapProposal;
  propose: (seed: Seed) => void;
  ask?: (seed: Seed) => void;
  amend: (parent: SnapProposal, seeds: Seed[]) => void;
}): PopoverAction[] {
  const { set, who, pick } = o;
  const doc = pick.docId ?? o.docId;
  // On changed text (a hunk, with the proposals that made it): Amend #x and Comment.
  if (pick.hunks.length > 0) {
    if (!who) return [{ label: "Sign in to amend or comment", run: () => void ensureWorkerSession() }];
    const owners = [...new Set(pick.hunks.flatMap((h) => h.owners))].flatMap((id) => set.proposals.find((p) => p.id === id) ?? []);
    const out: PopoverAction[] = [];
    if (mayPropose(who, set.id)) {
      for (const p of owners.filter((x) => x.state === "open")) {
        const parent = ownParent(set, p);
        const relative = pick.hunks.some((h) => h.parentRelative && h.owners.includes(p.id));
        const edits = relative && parent ? editsOf(splitlines(effectiveText(set, parent, doc)), splitlines(effectiveText(set, p, doc))) : p.edits[doc] ?? [];
        const seeds = changedSeeds(set, p, doc, (e) => pick.hunks.some((h) => h.owners.includes(p.id) && touchesHunk(e, h)), edits);
        out.push({ label: `Amend #${p.id}`, run: () => o.amend(p, seeds.length > 0 ? seeds : changedSeeds(set, p, doc)) });
      }
    }
    if (mayComment(who, set.id)) for (const p of owners) out.push({ label: owners.length === 1 ? "Comment" : `Comment on #${p.id}`, run: () => commentOn(set, p, pick.quote) });
    return out;
  }
  // On an unchanged passage, use adopted coordinates when the parent preserved the wording.
  const passage = selectedParagraphRange(pick);
  if (!passage) return [];
  const sha = set.documents.find((d) => d.id === doc)?.base.sha;
  const parent = o.comparisonParent;
  const range = parent ? unchangedSourceRange(passage, parent.edits[doc] ?? []) : passage;
  if (!range) {
    if (!parent) return [];
    if (!who) return [{ label: "Sign in to amend or comment", run: () => void ensureWorkerSession() }];
    const seed: Seed = { docId: doc, start: passage[0], end: passage[1], ...(sha && { baseSha: sha }) };
    const out: PopoverAction[] = [];
    if (parent.state === "open" && mayPropose(who, set.id)) out.push({ label: `Amend #${parent.id}`, run: () => o.amend(parent, [seed]) });
    if (mayComment(who, set.id)) out.push({ label: "Comment", run: () => commentOn(set, parent, pick.quote) });
    return out;
  }
  const seed: Seed = { docId: doc, start: range[0], end: range[1], ...(sha && { baseSha: sha }) };
  if (!who) return [{ label: "Sign in to propose", run: () => void ensureWorkerSession(undefined, undefined, { set: set.id, seed }) }];
  const out: PopoverAction[] = [];
  if (mayPropose(who, set.id)) {
    out.push({ label: "Propose a change", run: () => o.propose(seed) });
    if (o.ask) out.push({ label: "Ask a question", run: () => o.ask?.(seed) });
  }
  if (mayComment(who, set.id)) for (const p of proposalsTouching(set, doc, range[0], range[1])) out.push({ label: `Comment on #${p.id}`, run: () => commentOn(set, p, pick.quote) });
  return out;
}
