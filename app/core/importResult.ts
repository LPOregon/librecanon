// What an import of adopted text did to what the committee had on it, as its result says (SPEC §19). Pure.
import { changedText, ideasOn, type DocumentChanges } from "./documentChanges";
import type { EarlierTexts } from "./ideaPlace";
import type { IdeaSummary } from "./passageIdeas";
import { behindMark } from "./select";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const open = (set: SetSnapshot) => set.proposals.filter((p) => p.state === "open");
const misfit = (set: SetSnapshot, p: SnapProposal) => behindMark(set, p)?.result === "conflict";
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "3 open proposals restated, 1 no longer fits.", from the record before the import and the one held now; "" when it touched none. */
export function proposalsSaid(before: SetSnapshot, now: SetSnapshot): string {
  const was = new Map(before.proposals.map((p) => [p.number, p]));
  const restated = open(now).filter(
    (p) => !p.behind && p.restatedAt !== undefined && p.restatedAt !== was.get(p.number)?.restatedAt,
  ).length;
  const earlier = open(now).filter((p) => behindMark(now, p)?.result === "rebased").length;
  const broken = open(now).filter((p) => misfit(now, p) && !(was.has(p.number) && misfit(before, was.get(p.number)!))).length;
  const said = [
    restated && ((noun: string) => `${count(restated, noun)} restated`),
    earlier && ((noun: string) => `${noun ? count(earlier, noun) : earlier} still on an earlier text`),
    broken && ((noun: string) => `${noun ? count(broken, noun) : broken} no longer ${broken === 1 ? "fits" : "fit"}`),
  ].flatMap((words) => (words ? [words] : []));
  return said.length ? `${said.map((words, i) => words(i ? "" : "open proposal")).join(", ")}.` : "";
}

/** How many comments and suggestions on the document were on wording the import changed. */
export function wordingMoved(
  ideas: readonly IdeaSummary[],
  docId: string,
  changes: DocumentChanges,
  current: string,
  earlier?: EarlierTexts,
): { comments: number; suggestions: number } {
  const { passages } = changedText(changes.previous, current);
  // One on two changed passages is still one.
  const on = ideas.map((i) => passages.map((passage) => ideasOn([i], docId, changes, current, passage, earlier)));
  return {
    comments: on.filter((each) => each.some((x) => x.comments > 0)).length,
    suggestions: on.filter((each) => each.some((x) => x.suggestions.length > 0)).length,
  };
}

/** "2 comments and 1 suggestion were on wording that changed."; "" for none. */
export function movedSaid({ comments, suggestions }: { comments: number; suggestions: number }): string {
  const said = [comments && count(comments, "comment"), suggestions && count(suggestions, "suggestion")].filter(Boolean);
  return said.length ? `${said.join(" and ")} ${comments + suggestions === 1 ? "was" : "were"} on wording that changed.` : "";
}
