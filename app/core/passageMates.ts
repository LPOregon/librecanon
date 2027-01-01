// "Also on this passage" (SPEC §5): what else is before the committee where a proposal changes the text, and how each stands. Pure.
import { alsoHere, commonUnit } from "./alsoHere";
import { isDecided, voteOpen } from "./decision";
import { dependsParts, type DependsPart } from "./dependsOn";
import { ownParent } from "./edit/draft";
import { amendmentsToDecide } from "./proposalView";
import { competingIds, isAncestor, isWithdrawn } from "./select";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type Mate = {
  p: SnapProposal;
  /** What is said after its number in brackets; "" for one the committee has still to decide, which its bare number says. */
  words: string;
  /** The places shared, cited: only where the proposal they stand beside changes more than one. */
  at?: string;
};

const STILL = "still to decide";

/** Where a proposal stands, as said in brackets after its number: a decided one by the set's own status label. */
export function standingWords(set: SetSnapshot, q: SnapProposal): string {
  if (isWithdrawn(q)) return "withdrawn";
  if (isDecided(set, q)) return (set.config.statuses.find((s) => s.id === q.status)?.label ?? q.status).toLowerCase();
  if (q.folded) return `folded into #${q.parentId}`;
  if (q.state === "closed") return "closed";
  return voteOpen(set, q)?.toLowerCase() ?? STILL;
}

export type StandingPart = DependsPart & { standing?: string };

/** A "Depends on" line cut as `dependsParts` cuts it, each proposal it names with where that one stands (SPEC §5 Links). */
export function dependsStanding(set: SetSnapshot, line: string): StandingPart[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  return dependsParts(line, new Set(byId.keys())).map((part) =>
    part.id === undefined ? part : { ...part, standing: standingWords(set, byId.get(part.id)!) },
  );
}

/** The same as plain text, for what is printed, frozen or put in a `title`: "Only if #9 (recommended) passes". */
export const conditionWords = (set: SetSnapshot, line: string): string =>
  dependsStanding(set, line)
    .map((p) => (p.standing ? `${p.text} (${p.standing})` : p.text))
    .join("");

/** The standing several mates all share, said once after their numbers ("both recommended", "all recommended"):
 *  null for one mate, where they differ, where there is nothing to say, or where the words name another proposal ("competing version of #4.1"). */
export function sharedStanding(mates: Mate[]): string | null {
  const [first, ...rest] = mates;
  if (!first?.words || !rest.length || first.words.includes("#") || rest.some((m) => m.words !== first.words)) return null;
  // "vote open" is not said of two things as it stands: "both with the vote open".
  return `${rest.length === 1 ? "both" : "all"} ${first.words.startsWith("vote open") ? `with the ${first.words}` : first.words}`;
}

const above = (set: SetSnapshot, p: SnapProposal): SnapProposal[] => {
  const parent = ownParent(set, p);
  return parent ? [parent, ...above(set, parent)] : [];
};

/** The other proposals on the passage of `p`, with the document's own word for it ("section", "rule"). Its own family is not among them. */
export function passageMates(set: SetSnapshot, p: SnapProposal): { unit: string; mates: Mate[] } {
  const { unit, others } = alsoHere(set, p);
  const parents = above(set, p);
  const mates = others.map(({ p: q, standing, competes, at }): Mate => {
    const rival = competes ? p : parents.find((a) => competingIds(set.proposals, a).includes(q.id));
    const stands = standing === "recommended" ? "recommended" : (voteOpen(set, q)?.toLowerCase() ?? "");
    return { p: q, words: rival ? `competing version of #${rival.id}` : stands, ...(at && { at }) };
  });
  return { unit, mates };
}

/** For the meeting's current item: its family too, what it amends first, then the amendments to it still to decide. */
export function meetingMates(set: SetSnapshot, p: SnapProposal): Mate[] {
  return [
    ...above(set, p)
      .filter((q) => q.state === "open")
      .map((q): Mate => {
        const stands = standingWords(set, q);
        return { p: q, words: `amended by #${p.id}${stands === STILL ? "" : `, ${stands}`}` };
      }),
    ...amendmentsToDecide(set, p).map((q): Mate => ({ p: q, words: `amends #${p.id}` })),
    ...passageMates(set, p).mates,
  ];
}

/**
 * What a heading of the list says once for the rows under it (SPEC §8), or null where each keeps its own "Also on this passage": every
 * other one a row names is listed there, the others there are all named by it or are its own family, and one place is common to all. A line
 * that says more than the numbers (the places shared, or a competing version of what it amends) is never dropped.
 */
export function sharedPassage(set: SetSnapshot, rows: readonly SnapProposal[]): string | null {
  if (rows.length < 2) return null;
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const listed = new Set(rows.map((p) => p.id));
  let dropped = false;
  for (const p of rows) {
    const competing = competingIds(set.proposals, p);
    const mates = passageMates(set, p).mates.filter((m) => !competing.includes(m.p.id));
    if (mates.some((m) => m.at || m.words.startsWith("competing version") || !listed.has(m.p.id))) return null;
    const named = new Set([p.id, ...mates.map((m) => m.p.id), ...competing]);
    if (rows.some((q) => !named.has(q.id) && !isAncestor(byId, p.id, q.id) && !isAncestor(byId, q.id, p.id))) return null;
    dropped ||= mates.length > 0;
  }
  const unit = dropped ? commonUnit(set, rows) : null;
  return unit && `${rows.length === 2 ? "Both" : "All"} change the same ${unit}.`;
}
