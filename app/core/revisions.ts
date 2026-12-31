// The revisions of a proposal since it was filed (SPEC §5), as its page lists them. A revision has one number everywhere: here, in "Vote
// opened · revision 4", in the reports and in the editions; so the ones that left the wording alone are listed too. Pure.
import { fmtLocalDate } from "./format";

/** Why a revision was written (SPEC §5): the Worker and a restore hold a row to this list, the table does not (SPEC §7). */
export const REVISION_REASONS = ["create", "edit", "file", "rebase", "fold", "seed", "agree", "relate", "title", "condition"] as const;
export type RevisionReason = (typeof REVISION_REASONS)[number];

/** A row of `GET /api/proposal-wording?revisions=1`, oldest first. `same`: its wording is the one before; `was`: the title before a new one;
 *  `wasLine`: the Depends on line before the chair changed it, "" for none. */
export type Revision = { rev: number; reason: string; by: string; date: string; same?: true; was?: string; wasLine?: string };

const HOW: Record<string, string> = {
  fold: "an adopted amendment folded in",
  agree: "agreed wording recorded by the chair",
  relate: "competing versions changed",
};

/** What a revision after the first changed. `parent`: the proposal an amendment changes. */
function changed({ reason, same, was, wasLine }: Revision, parent?: string): string {
  if (reason === "condition") return `Depends on line ${wasLine ? `changed by the chair: was “${wasLine}”` : "added by the chair"}`;
  if (reason === "rebase") return `restated on ${parent ? `#${parent}` : "the adopted text"}`;
  if (reason === "title" || (reason === "edit" && same)) {
    if (was === undefined && reason === "edit") return "reasons or other details changed";
    return `title changed${reason === "title" ? " by the chair" : ""}${was === undefined ? "" : `: was “${was}”`}`;
  }
  const how = HOW[reason] ?? (reason === "edit" ? "wording edited" : "wording changed");
  return was === undefined ? how : `${how} · title was “${was}”`;
}

/** The rows of "Revisions". `views`: its wording can be compared with the one before; restated or left alone, there is nothing to compare. */
export const revisionRows = (
  list: readonly Revision[],
  parent?: string,
): Array<Revision & { head: string; meta: string; views: boolean }> =>
  list.map((r, i) => ({
    ...r,
    head: `Revision ${r.rev} · ${i === 0 ? "filed" : changed(r, parent)}`,
    meta: `${r.by} · ${fmtLocalDate(r.date, true)}`,
    views: i > 0 && r.reason !== "rebase" && r.reason !== "title" && !r.same,
  }));

/** Said above a list that does not start at 1; "" for one that does. */
export function draftsLine(list: readonly Revision[]): string {
  const before = (list[0]?.rev ?? 1) - 1;
  if (before < 1) return "";
  return before === 1
    ? "Revision 1 was the author’s draft before filing and is not shown."
    : `Revisions 1 to ${before} were the author’s drafts before filing and are not shown.`;
}
