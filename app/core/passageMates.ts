// "Also on this passage" (SPEC §5): what else is before the committee where a proposal changes the text, and how each stands. Pure.
import { alsoHere } from "./alsoHere";
import { isDecided, voteOpen } from "./decision";
import { dependsParts, type DependsPart } from "./dependsOn";
import { ownParent } from "./edit/draft";
import { amendmentsToDecide } from "./proposalView";
import { competingIds, isWithdrawn } from "./select";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type Mate = {
  p: SnapProposal;
  words: string;
  /** The places shared, cited: only where the proposal they stand beside changes more than one. */
  at?: string;
};

/** Where a proposal stands, as said in brackets after its number: a decided one by the set's own status label. */
export function standingWords(set: SetSnapshot, q: SnapProposal): string {
  if (isWithdrawn(q)) return "withdrawn";
  if (isDecided(set, q)) return (set.config.statuses.find((s) => s.id === q.status)?.label ?? q.status).toLowerCase();
  if (q.folded) return `folded into #${q.parentId}`;
  if (q.state === "closed") return "closed";
  return voteOpen(set, q)?.toLowerCase() ?? "still to decide";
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

/** The standing several mates all share, said once after their numbers ("both still to decide", "all recommended"):
 *  null for one mate, where they differ, or where the words name another proposal ("competing version of #4.1"). */
export function sharedStanding(mates: Mate[]): string | null {
  const [first, ...rest] = mates;
  if (!first || !rest.length || first.words.includes("#") || rest.some((m) => m.words !== first.words)) return null;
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
    const stands = standing === "recommended" ? "recommended" : (voteOpen(set, q)?.toLowerCase() ?? "still to decide");
    return { p: q, words: rival ? `competing version of #${rival.id}` : stands, ...(at && { at }) };
  });
  return { unit, mates };
}

/** For the meeting's current item: its family too, what it amends first, then the amendments to it still to decide. */
export function meetingMates(set: SetSnapshot, p: SnapProposal): Mate[] {
  return [
    ...above(set, p)
      .filter((q) => q.state === "open")
      .map((q): Mate => ({ p: q, words: `amended by #${p.id}, ${standingWords(set, q)}` })),
    ...amendmentsToDecide(set, p).map((q): Mate => ({ p: q, words: `amends #${p.id}` })),
    ...passageMates(set, p).mates,
  ];
}
