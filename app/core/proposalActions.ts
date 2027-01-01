// What a proposal's page offers one person (SPEC §5, §8, §9). Pure: the page draws its buttons from this, and worker/sequences.test.ts
// holds the Worker to accepting whatever it offers. The Worker decides regardless.
import { cycleSlug } from "./admin";
import { amendable, recordWaits, votedBelow } from "./chairStep";
import { isDecided, placementOf } from "./decision";
import { openAbove, ownParent, retypable } from "./edit/draft";
import { leavable, tieChoices } from "./goesWith";
import { answerable, declarable, declaredAgainst, isNoChange, ruleFor } from "./minority";
import type { PassageRecord } from "./passageIdeas";
import { closedWith, competingChoices, eligibleStatuses } from "./proposalView";
import { isWithdrawn, underDecidedAgainst } from "./select";
import { mayPropose, type Session } from "./session";
import type { SetSnapshot, Snapshot, SnapProposal } from "./snapshot";

export type Offered =
  | "update"
  | "sign"
  | "change-reservation"
  | "unsign"
  | "undeclare"
  | "declare"
  | "answer"
  | "assign"
  | "amend"
  | "refile"
  | "record"
  | "try"
  | "file-alone"
  | "edit"
  | "status"
  | "place"
  | "relate"
  | "tie"
  | "title"
  | "condition"
  | "outcome"
  | "withdraw"
  | "restore";

/**
 * Whether `who` is offered what the author may do. Names are not unique, and a redacted instance shows every author as "Committee member":
 * there, anyone who may propose is offered it. The Worker checks authorship by fingerprint and refuses the rest.
 */
export const isAuthor = (snap: Snapshot | null, set: SetSnapshot, p: SnapProposal, who: Session | null): boolean =>
  mayPropose(who, set.id) && (snap?.visibility === "redacted" || who?.name === p.author);

/**
 * What `who` may do with what `p` goes with (SPEC §5): take it out, or tie one of `choices` to it. Whoever wrote neither of two proposals is
 * offered nothing: it is the chair's and the two authors' to say, before and after a decision.
 */
export function tieOffer(
  snap: Snapshot,
  set: SetSnapshot,
  p: SnapProposal,
  who: Session | null,
): { leave: boolean; choices: SnapProposal[] } {
  if (!mayPropose(who, set.id)) return { leave: false, choices: [] };
  const mine = isAuthor(snap, set, p, who) || who?.roles[set.id] === "chair";
  return { leave: mine && leavable(set, p), choices: tieChoices(set, p, (q) => mine || isAuthor(snap, set, q, who)) };
}

/** `who`'s signature on a minority report, by name; none on a redacted instance, where every signer reads the same. */
export const signatureOf = (snap: Snapshot | null, p: SnapProposal, who: Session | null) =>
  snap?.visibility === "redacted" ? undefined : p.minorityReport?.signers.find((s) => s.name === who?.name);

const ofThisCycle = (set: SetSnapshot, p: SnapProposal) => cycleSlug(p.cycle ?? "") === cycleSlug(set.config.cycle ?? "");

/** Its state lets it be withdrawn; whose it is, is the caller's to check. */
export const withdrawable = (set: SetSnapshot, p: SnapProposal): boolean => p.state === "open" && !p.locked && !votedBelow(set, p);
/** Its state lets it come back; whose it is, is the caller's to check. */
export const restorable = (set: SetSnapshot, p: SnapProposal): boolean =>
  p.state === "withdrawn" && ofThisCycle(set, p) && openAbove(set, p);

/** A closed parent is never updated, so nothing waits for it; one that is behind is updated first (SPEC §5). */
const parentBehind = (set: SetSnapshot, p: SnapProposal): boolean => {
  const parent = ownParent(set, p);
  return parent?.state === "open" && parent.behind !== undefined;
};
/** In conflict, and its earlier wording cannot be read: nothing Save would accept. */
const stuck = (p: SnapProposal): boolean => p.behind?.result === "conflict" && !retypable(p);

/** Its state lets Update bring it onto the newer text; whose it is, is the caller's to check. A declared minority report keeps its words. */
export const updatable = (set: SetSnapshot, p: SnapProposal): boolean =>
  !p.minorityReport &&
  !underDecidedAgainst(set, p) &&
  p.state === "open" &&
  (!p.locked || isDecided(set, p)) &&
  p.behind?.result === "rebased" &&
  !parentBehind(set, p) &&
  openAbove(set, p);

/**
 * Its state lets its author edit it; whose it is, is the caller's to check. An open vote below leaves only the title and explanation to
 * change, and the Worker takes no save at all on an earlier text then.
 */
export const editable = (set: SetSnapshot, p: SnapProposal): boolean =>
  p.state === "open" &&
  openAbove(set, p) &&
  !p.locked &&
  p.passedFirst === undefined &&
  !p.minorityReport &&
  !stuck(p) &&
  !parentBehind(set, p) &&
  !(p.behind && votedBelow(set, p));

/**
 * Whether agreed wording can be saved on `p` while it is open and undecided; that the chair is asking is the caller's to check (SPEC §5).
 * Wording one convention passed, or signers signed, stays as it is.
 */
export const recordable = (set: SetSnapshot, p: SnapProposal): boolean =>
  !p.minorityReport && p.passedFirst === undefined && openAbove(set, p) && !stuck(p) && !parentBehind(set, p) && !recordWaits(set, p);

/** What the chair can settle first to record agreed wording on `p`, or why it cannot be; "" where nothing would help or nothing is in the way. */
export const recordWaitsWords = (set: SetSnapshot, p: SnapProposal): string => {
  if (p.state !== "open" || p.minorityReport || p.passedFirst !== undefined || !openAbove(set, p)) return "";
  if (parentBehind(set, p))
    return `#${p.parentId} is on an earlier text. Its author, the chair or an admin must update it before this can be recorded.`;
  if (stuck(p)) return `#${p.id} was written on an earlier text, and its wording there cannot be read.`;
  const first = recordWaits(set, p);
  if (!first) return "";
  const why = isDecided(set, first) ? "was adopted and is not folded in yet" : "has its vote open";
  return `#${first.id}, an amendment to this wording, ${why}. Agreed wording can be recorded once that is settled.`;
};

/** Nobody on the committee is its author (left, or imported without one): only the private record says so. A declared report is never assigned. */
export const authorless = (p: SnapProposal, seen: Pick<PassageRecord, "proposer"> | null): boolean =>
  p.state === "open" && !p.minorityReport && seen !== null && seen.proposer === null;

/** `seen`: the committee's private record of `p` as the Worker gave it to `who`; null until it is read. Only it says that no author is left. */
export function offersOn(
  snap: Snapshot,
  set: SetSnapshot,
  p: SnapProposal,
  who: Session | null,
  seen: Pick<PassageRecord, "proposer"> | null,
): ReadonlySet<Offered> {
  const out = new Set<Offered>();
  const offer = (what: Offered, when: boolean) => void (when && out.add(what));
  const role = who?.roles[set.id];
  const chair = role === "chair";
  const proposing = mayPropose(who, set.id);
  const author = isAuthor(snap, set, p, who);
  const redacted = snap.visibility === "redacted";
  const open = p.state === "open";
  const decidedLock = p.locked && set.config.statuses.find((s) => s.id === p.status)?.decided === true;
  const passedFirst = p.passedFirst !== undefined;
  // A declared minority report keeps the words its signers signed (SPEC §5): no update, edit or recorded wording.
  const report = p.minorityReport;
  const parent = ownParent(set, p);

  offer("update", (author || chair || who?.admin === true) && updatable(set, p));
  // An instance admin adds or puts right what became of it, once its cycle has closed (SPEC §19).
  offer("outcome", who?.admin === true && closedWith(set, p) !== null);
  if (role === undefined) return out; // an admin outside the committee may still do both

  const allowed = ruleFor(snap, set).allowed;
  const signed = signatureOf(snap, p, who) !== undefined;
  offer("sign", proposing && open && !!report && allowed && !signed);
  offer("change-reservation", proposing && open && !!report && allowed && signed);
  // Taking a name or the declaration back works where the rule bars minority reports too (SPEC §5).
  // Not once its cycle is closed: that record stays as it was printed.
  const thisYear = (p.state !== "closed" || p.folded === true) && ofThisCycle(set, p);
  offer("unsign", thisYear && !!report && (redacted || signed));
  // Its declarer, while no one else has signed; the author, when someone else declared it (SPEC §5).
  offer(
    "undeclare",
    thisYear &&
      proposing &&
      !!report?.declaredBy &&
      !isNoChange(p) && // it has no wording to be an ordinary proposal with: its author withdraws it
      (report.declaredBy === who?.name ? report.signers.every((s) => s.name === who.name) : author),
  );
  offer(
    "declare",
    proposing &&
      open &&
      allowed &&
      !report &&
      set.config.statuses.find((s) => s.id === p.status)?.in_package !== true &&
      p.parentId === undefined &&
      declaredAgainst(set, p).length === 0 && // a withdrawn one too: it can be restored, and the Worker counts it
      declarable(set, p).length > 0,
  );
  offer("answer", proposing && allowed && answerable(set).some((x) => x.id === p.id));
  offer("assign", chair && authorless(p, seen));
  offer("amend", proposing && amendable(set, p));
  offer("refile", proposing && open && passedFirst);
  // Only the chair, on an undecided item that is not a minority report, records wording; anyone who may propose compares it (SPEC §9).
  // Recording saves, which a conflict with nothing to type over or a behind parent refuses; a preview saves nothing.
  const records = chair && !decidedLock && !report;
  offer("record", records && open && recordable(set, p));
  offer("try", !out.has("record") && proposing && open && !passedFirst); // the chair too while recording waits: the sheet says for what
  // An amendment withdrawn with its parent can go on by itself while the parent stays out (SPEC §5).
  offer("file-alone", author && isWithdrawn(p) && !!parent && parent.state !== "open" && ofThisCycle(set, p) && ofThisCycle(set, parent));
  offer("edit", author && editable(set, p));
  offer("status", proposing && open && !decidedLock && eligibleStatuses(set, p, role).eligible.some((s) => s.id !== p.status));
  offer("place", chair && open && placementOf(set, p) !== null);
  // The title is a label, not the wording decided on; not while the vote is open, nor on a report signed under it (SPEC §5).
  offer("title", chair && open && !report && (!p.locked || decidedLock));
  // Before the decision the line is its author's; an amendment has none.
  offer("condition", chair && open && !report && decidedLock && p.parentId === undefined);
  offer("relate", chair && open && !decidedLock && !report && competingChoices(set, p, p.alternatives).length > 0);
  const tie = tieOffer(snap, set, p, who);
  offer("tie", tie.leave || tie.choices.length > 0);
  offer("withdraw", (author || chair) && withdrawable(set, p));
  offer("restore", (author || chair) && restorable(set, p));
  return out;
}
