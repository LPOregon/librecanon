// What the selection popover offers for a selection (SPEC §9 Highlight to edit). The popover finds the lines; this decides the actions.
import { commentOn } from "./commentOn";
import {
  selectedParagraphRange,
  changedSeeds,
  proposalsTouching,
  touchesHunk,
  unchangedSourceRange,
  type SelectionHit,
  type Seed,
} from "../core/edit/selection";
import { mayComment, mayPropose, type PassageResume, type Session } from "../core/session";
import type { SetSnapshot, SnapProposal } from "../core/snapshot";
import { effectiveText, ownParent } from "../core/edit/draft";
import { splitlines } from "../core/merge/merge";
import { editsOf } from "../core/merge/difflib";

export type PopoverAction = { label: string } & (
  | { signIn: PassageResume["action"] }
  | {
      run: () => void;
      propose?: true;
      /** One line saying what the action does, shown under its label. */
      hint?: string;
      /** Shown under More: the two lead actions are Comment and the wording action. */ more?: true;
    }
);

/** The inputs that give the captured coordinates meaning, including implicit proposal ancestors. */
export function passageSource(set: SetSnapshot, pick: PassageResume["pick"], sourceIds: string[]): string | undefined {
  const doc = set.documents.find((d) => d.id === pick.docId);
  if (!doc) return;
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const ids = new Set([...sourceIds, ...pick.hunks.flatMap((h) => h.owners)]);
  const sources = [];
  for (const id of ids) {
    const p = byId.get(id);
    if (!p) return;
    if (p.parentId) ids.add(p.parentId);
    sources.push([p.id, p.parentId, p.revision, p.state, p.behind, p.edits[pick.docId], p.blanks]);
  }
  return JSON.stringify([doc.base.sha, sources]);
}

export function selectionActions(o: {
  set: SetSnapshot;
  who: Session | null;
  pick: SelectionHit;
  /** The document shown when the selection does not name one. */
  docId: string;
  comparisonParent?: SnapProposal;
  propose: (seed: Seed) => void;
  /** Where given (the Text screen), the wording action saves an idea instead of starting a proposal. */
  idea?: (seed: Seed) => void;
  ask?: (seed: Seed) => void;
  /** Where given (the Text screen), a comment on a proposal is written in its note instead of on its own page. */
  comment?: (p: SnapProposal, quote: string) => void;
  /** Absent where amending is not offered (the Text screen: amend from the proposal). */
  amend?: (parent: SnapProposal, seeds: Seed[]) => void;
}): PopoverAction[] {
  const { set, who, pick } = o;
  const comment = o.comment ?? ((p: SnapProposal, quote: string) => commentOn(set, p, quote));
  const doc = pick.docId ?? o.docId;
  const withHighlight = (seed: Seed): Seed => (pick.highlight ? { ...seed, highlight: pick.highlight } : seed);
  const sha = set.documents.find((d) => d.id === doc)?.base.sha;
  const seedOf = ([start, end]: [number, number]): Seed => ({ docId: doc, start, end, ...(sha && { baseSha: sha }) });
  // On changed text (a hunk, with the proposals that made it): Amend #x and Comment. On the Text screen (`idea`) the words are still changed
  // by typing, on the adopted paragraph the change is drawn in.
  if (pick.hunks.length > 0) {
    const adopted = o.idea ? selectedParagraphRange(pick) : null;
    if (!who)
      return adopted
        ? [
            { label: "Change this", signIn: "propose" },
            { label: "Comment", signIn: "menu" },
          ]
        : [{ label: "Sign in to amend or comment", signIn: "menu" }];
    const owners = [...new Set(pick.hunks.flatMap((h) => h.owners))].flatMap((id) => set.proposals.find((p) => p.id === id) ?? []);
    const out: PopoverAction[] = [];
    if (adopted && mayComment(who, set.id) && mayPropose(who, set.id))
      out.push({ label: "Change this", propose: true, run: () => o.propose(withHighlight(seedOf(adopted))) });
    // Comment comes next; Amend and any further owner's Comment go under More.
    if (mayComment(who, set.id))
      owners.forEach((p, i) =>
        out.push({
          label: owners.length === 1 ? "Comment" : `Comment on #${p.id}`,
          run: () => comment(p, pick.quote),
          ...(i > 0 && { more: true as const }),
        }),
      );
    if (o.amend && mayPropose(who, set.id)) {
      const amend = o.amend;
      // A passed-first proposal takes no amendment (SPEC §5): its wording is ratified as it stands.
      for (const p of owners.filter((x) => x.state === "open" && x.passedFirst === undefined)) {
        const parent = ownParent(set, p);
        const relative = pick.hunks.some((h) => h.parentRelative && h.owners.includes(p.id));
        const edits =
          relative && parent
            ? editsOf(splitlines(effectiveText(set, parent, doc)), splitlines(effectiveText(set, p, doc)))
            : (p.edits[doc] ?? []);
        const seeds = changedSeeds(set, p, doc, (e) => pick.hunks.some((h) => h.owners.includes(p.id) && touchesHunk(e, h)), edits);
        out.push({
          label: `Amend #${p.id}`,
          hint: "Change this proposal with your own wording.",
          run: () => amend(p, (seeds.length > 0 ? seeds : changedSeeds(set, p, doc)).map(withHighlight)),
          more: true,
        });
      }
    }
    return out;
  }
  // On an unchanged passage, use adopted coordinates when the parent preserved the wording.
  const passage = selectedParagraphRange(pick);
  if (!passage) return [];
  const parent = o.comparisonParent;
  const range = parent ? unchangedSourceRange(passage, parent.edits[doc] ?? []) : passage;
  if (!range) {
    if (!parent) return [];
    if (!who) return [{ label: "Sign in to amend or comment", signIn: "menu" }];
    const seed = withHighlight(seedOf(passage));
    const out: PopoverAction[] = [];
    if (mayComment(who, set.id)) out.push({ label: "Comment", run: () => comment(parent, pick.quote) });
    if (parent.state === "open" && parent.passedFirst === undefined && o.amend && mayPropose(who, set.id))
      out.push({
        label: `Amend #${parent.id}`,
        hint: "Change this proposal with your own wording.",
        run: () => o.amend!(parent, [seed]),
        more: true,
      });
    return out;
  }
  const seed = seedOf(range);
  // `idea` marks the Text screen, where the words themselves are what is changed (SPEC §9).
  if (!who)
    return o.idea
      ? [
          { label: "Change this", signIn: "propose" },
          { label: "Comment", signIn: "menu" },
        ]
      : [{ label: "Sign in to propose", signIn: "propose" }];
  const out: PopoverAction[] = [];
  const proposer = mayPropose(who, set.id);
  // Where words are changed by typing (the Text screen), a proposer changes them; anyone else who may comment can only suggest wording.
  if (mayComment(who, set.id)) {
    if (o.idea && proposer) out.push({ label: "Change this", propose: true, run: () => o.propose(withHighlight(seed)) });
    if (o.ask) out.push({ label: "Comment", run: () => o.ask?.(withHighlight(seed)) });
    if (o.idea && !proposer)
      out.push({
        label: "Suggest wording",
        propose: true,
        hint: "Write replacement wording. Only people with a role can see it, and nothing is filed.",
        run: () => o.idea?.(withHighlight(seed)),
      });
  }
  if (!o.idea && proposer) out.push({ label: "Propose a change", propose: true, run: () => o.propose(withHighlight(seed)) });
  if (mayComment(who, set.id))
    for (const p of proposalsTouching(set, doc, range[0], range[1]))
      out.push({ label: `Comment on #${p.id}`, run: () => comment(p, pick.quote), more: true });
  return out;
}
