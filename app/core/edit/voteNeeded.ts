// Whether what is being typed changes the vote a proposal needs (SPEC §9). Pure.
import { articlesTouched, procedureFor, ruleScope, subUnitOf } from "../compute";
import { splitlines, type Edit } from "../merge/merge";
import type { SetSnapshot } from "../snapshot";

type Changes = Readonly<Record<string, readonly Edit[]>>;

/** The rule a proposal's page names for these edits, by document against the adopted text: that of the first document they change. */
const ruleOf = (set: SetSnapshot, changes: Changes) => {
  const doc = set.documents.find((d) => changes[d.id]?.length);
  if (!doc) return null;
  const [lines, edits] = [splitlines(doc.base.text), [...changes[doc.id]!]];
  const structure = set.config.documents.find((d) => d.id === doc.id)?.structure;
  return { doc, lines, edits, ...procedureFor(set, doc.id, articlesTouched(lines, edits, subUnitOf(structure))) };
};

/** “This now needs a two-thirds vote (it changes the Bylaws).”, or "" while the vote needed stays what it was. */
export function voteNeeded(set: SetSnapshot, was: Changes, now: Changes): string {
  const [before, after] = [ruleOf(set, was), ruleOf(set, now)];
  if (!before || !after?.label || before.label === after.label) return "";
  const label = /^\p{Lu}(?!\p{Lu})/u.test(after.label) ? after.label[0]!.toLowerCase() + after.label.slice(1) : after.label;
  const title = set.config.documents.find((d) => d.id === after.doc.id)?.title ?? after.doc.id;
  const what = after.exceptional ? ruleScope(set, after.doc.id, after.lines, after.edits).join(", ") : title;
  return `This now needs ${/^[aeiou]/i.test(label) ? "an" : "a"} ${label} (it changes ${what}).`;
}
