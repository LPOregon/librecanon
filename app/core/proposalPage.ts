// What the proposal's page says beside its wording and its discussion, read from the record (SPEC §5, §9). Pure.
import { closedChip } from "./closedYear";
import { fmtDate } from "./format";
import { notForDecision, shortOfSigners, toDecide } from "./meeting";
import { lastAssignment } from "./proposalActivity";
import { inParent, inParentChip } from "./proposalView";
import type { Revision } from "./revisions";
import type { Session } from "./session";
import type { SetSnapshot, Snapshot, SnapProposal } from "./snapshot";

/**
 * The chip of a proposal whose status is not what it should be read by: an amendment whose words are in its parent, and one that is closed,
 * with the committee's decision as a plain line. Null: draw the status chip.
 */
export function standingChip(set: SetSnapshot, p: SnapProposal): { chip: string | null; decision: string | null } | null {
  const parent = inParent(set, p);
  return parent ? { chip: inParentChip(parent), decision: null } : closedChip(set, p);
}

const REWORDS = ["edit", "fold", "agree"];

/**
 * When the wording last changed, as a time. `revisedAt` also moves when only the reasons were written again, so it is used only where the
 * newest revision is the one that changed the wording; `list`, once read, settles the rest. "unknown": only the list can tell.
 */
export function rewordedAt(p: SnapProposal, list?: readonly Revision[]): string | undefined | "unknown" {
  if (p.revisedAt === undefined) return undefined;
  if (list) return list.findLast((r, i) => i > 0 && !r.same && REWORDS.includes(r.reason))?.date;
  return p.wordingRevision === (p.wordingFrom ?? p.revision) ? p.revisedAt : "unknown";
}

/** The tag of a comment written on wording that has changed since (SPEC §9); "" for a later one. */
export const beforeRewording = (createdAt: string, reworded: string | undefined): string =>
  reworded && reworded !== "unknown" && createdAt < reworded ? `before the wording changed on ${fmtDate(reworded)}` : "";

/** Whether it has a revision after the one it was filed in: one that is still the filing was neither revised nor followed by another. */
export const revisedSinceFiling = (p: SnapProposal): boolean =>
  p.revision > 1 && !(p.wordingRevision === p.revision && p.revisedAt === undefined);

/** Whether somebody was given this proposal, so that its reasons may be another person's words. */
export const wasAssigned = (p: SnapProposal): boolean => lastAssignment(p) !== undefined;

/**
 * "Written by Hal Brooks, before #Z was assigned to Lena Ortiz.", over the reasons, until the new author edits the proposal (SPEC §5); ""
 * otherwise, and where names are hidden. `list`: its revisions, which say who edited; not needed while it has only one.
 */
export function reasonsBy(p: SnapProposal, list?: readonly Revision[]): string {
  const note = lastAssignment(p)?.note ?? "";
  const end = ` to ${p.author}`; // as the assignment writes it: "From Hal Brooks to Lena Ortiz"
  if (!note.startsWith("From ") || !note.endsWith(end)) return "";
  if (p.revision > 1 && (!list || list.some((r, i) => i > 0 && r.reason === "edit" && r.by === p.author))) return "";
  return `Written by ${note.slice("From ".length, -end.length)}, before #${p.id} was assigned to ${p.author}.`;
}

/** Whether a meeting can be started on it: the committee has still to decide it, a held-over one included (SPEC §5). */
export const meetable = (set: SetSnapshot, p: SnapProposal, snap?: Snapshot): boolean =>
  toDecide(set, p) && !notForDecision(set, snap)(p) && !shortOfSigners(set, snap)(p);

/** Why an open "Change title", "Change the Depends on line" or outcome form can no longer be sent (core/proposalActions.ts took its offer back); its words stay, to be copied. */
export function formBarred(form: "title" | "condition" | "outcome", set: SetSnapshot, p: SnapProposal, who: Session | null): string {
  if (form === "outcome")
    return who?.admin === true ? "Its cycle is not closed, so it has no outcome to record." : "Only an admin can record what became of it.";
  const what = form === "title" ? "title" : "Depends on line";
  if (who?.roles[set.id] !== "chair") return `Only the chair can change the ${what}.`;
  if (p.state !== "open") return `The proposal is no longer open, so its ${what} stays as it is.`;
  if (p.minorityReport) return `It is a minority report now: its ${what} stays as its signers signed it.`;
  if (form === "condition" && !p.locked) return "It is not decided any more, so its author changes the line.";
  return `The ${what} can be changed once the vote is closed.`;
}
