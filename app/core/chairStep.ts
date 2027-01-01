// What the chair's step offers on a proposal, and what its note says to everyone (SPEC §5). Pure.
import { countOf, isDecided, mannerText, standingDecision, tallyWords, voteOpen } from "./decision";
import { effectiveText, misfit, openAbove, ownParent, retypable, thirdDegreeWarning, wordedAt } from "./edit/draft";
import { fmtDate } from "./format";
import { IN_ERROR } from "./meeting";
import { rebase, splitlines } from "./merge/merge";
import {
  ballotLabel,
  eligibleStatuses,
  foldBlock,
  foldState,
  heldNow,
  heldOver,
  heldWords,
  openAmendments,
  reopensAbove,
  standingState,
  toSettle,
  type First,
} from "./proposalView";
import type { SetSnapshot, SnapProposal, StatusDef, StatusEntry } from "./snapshot";

export type Step =
  | { kind: "none" }
  | ({ kind: "first" } & First)
  | { kind: "closed"; reopens: Array<{ id: string; decision: number }> }
  | { kind: "open"; chair: boolean; outcomes: StatusDef[]; reopens: Array<{ id: string; decision: number }> }
  | {
      kind: "decided";
      standing: StatusEntry;
      count: { yes: number; no: number; abstain: number } | null;
      fold: boolean;
      /** The amendment below that has to be settled before this one can be folded. */
      first?: First | undefined;
    };

/**
 * The pending amendments that `next` as `p`'s wording of `docId` puts out of date (SPEC §5): not one already behind or decided (folding
 * brings an accepted one up to date), nor one whose whole change the new wording takes in.
 */
export const outdatedBy = (set: SetSnapshot, p: SnapProposal, docId: string, next: string): SnapProposal[] => {
  const { undecided } = foldState(set, openAmendments(set, p));
  const before = splitlines(effectiveText(set, p, docId));
  return undecided.filter(
    (c) => !c.behind && rebase(before, splitlines(next), splitlines(effectiveText(set, c, docId))).result !== "empty",
  );
};

/** Why `p`'s vote is open again, for closing it straight after a Reopen: "" once it was closed or recorded since, or after an Undo. */
export const reopenedWhy = (p: SnapProposal): string => {
  const last = p.statusHistory.at(-1);
  if (last?.reconsiders === undefined || last.note === IN_ERROR) return "";
  // Status and consideration events are numbered from one table, so a larger id is later.
  return p.considerationHistory.some((e) => e.action !== "agree" && Number(e.id) > Number(last.id)) ? "" : (last.note ?? "");
};

/** Its vote is open once more after a decision on it was reopened, so nothing stands until a result is recorded (SPEC §5). */
export const voteReopened = (set: SetSnapshot, p: SnapProposal): boolean =>
  p.state === "open" && p.locked && !isDecided(set, p) && p.statusHistory.at(-1)?.reconsiders !== undefined;

/**
 * The wording that stands is what `name` recorded as agreed, so a form they opened before it is about words they know (SPEC §5).
 * Never where names are hidden: nothing then says whose agreement it was.
 */
export const agreedBy = (p: SnapProposal, name: string | undefined): boolean => {
  const last = p.considerationHistory.filter((e) => e.action === "agree").at(-1);
  return last !== undefined && name !== undefined && last.by === name && last.boundRev === wordedAt(p);
};

/** The event that opened the vote now open on `p`, or last agreed its wording: what closing it says it was drawn on. 0 when the record names none. */
export const voteOpening = (p: SnapProposal): number =>
  Math.max(
    0,
    ...p.considerationHistory.filter((e) => e.action !== "release").map((e) => Number(e.id)),
    ...p.statusHistory.filter((e) => e.reconsiders !== undefined).map((e) => Number(e.id)),
  );

/** The vote now open is the one the last agreed wording was recorded in: it was not closed and opened again since. */
export const agreedLast = (p: SnapProposal): boolean =>
  Number(p.considerationHistory.filter((e) => e.action === "agree").at(-1)?.id ?? 0) === voteOpening(p);

/** Whether a further amendment may be filed under `p` (SPEC §5); who may file one is the caller's to check.
 *  None under a proposal that is behind: Save would refuse it until the proposal is updated. */
export const amendable = (set: SetSnapshot, p: SnapProposal): boolean =>
  p.state === "open" && openAbove(set, p) && p.passedFirst === undefined && !p.minorityReport && !p.behind && !thirdDegreeWarning(p.depth);

/** Whether a suggestion on `p` may be put to the committee as an amendment to it (SPEC §9). */
export const askable = (set: SetSnapshot, p: SnapProposal): boolean => !isDecided(set, p) && amendable(set, p);

/** What is left to do with a decided amendment or proposal whose earlier text moved under it (SPEC §5). */
export const refitDecided = (p: SnapProposal): string =>
  retypable(p)
    ? "This was decided on the earlier text. To fit it to the new one: the chair chooses Reopen, then Close the vote, which sets the decision aside; its author chooses Update and fits the wording by hand; the chair then records the committee’s decision on the fitted wording (Record the result)."
    : "This was decided on the earlier text, and its wording there cannot be read, so it cannot be fitted to the new one. The chair chooses Reopen, then Close the vote, which sets the decision aside; it can then be withdrawn.";

/** What a step says of an amendment that no longer fits, with only the ways out its page offers (SPEC §5); "" when it fits. */
export const misfitWords = (set: SetSnapshot, p: SnapProposal): string => {
  if (!misfit(set, p)) return "";
  const rejectable = eligibleStatuses(set, p, "chair").decided.some((s) => s.enables_fold !== true);
  const withdraw = p.locked ? "close the vote and withdraw it" : "withdraw it";
  const out = retypable(p)
    ? `To fit it, the chair chooses Record as agreed wording${p.locked ? "" : ", or its author chooses Update"}.`
    : rejectable
      ? `Reject it, or ${withdraw}.`
      : `${withdraw[0]!.toUpperCase()}${withdraw.slice(1)}.`;
  return `It no longer fits #${p.parentId} as #${p.parentId} now reads, so it can’t be adopted as written. ${out}`;
};

/** Every proposal written on `p`'s wording, at any depth. */
const below = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals.filter((c) => c.parentId === p.id).flatMap((c) => [c, ...below(set, c)]);

/** An amendment below, at any depth, whose vote is open: until it is decided this wording stays as it is (SPEC §5). */
export const votedBelow = (set: SetSnapshot, p: SnapProposal): SnapProposal | undefined =>
  below(set, p).find((c) => c.state === "open" && c.locked && !isDecided(set, c));

/** An amendment to settle before agreed wording can be recorded on `p`: one below with its vote open, or an adopted one not yet folded in (SPEC §5). */
export const recordWaits = (set: SetSnapshot, p: SnapProposal): SnapProposal | undefined =>
  votedBelow(set, p) ?? foldState(set, openAmendments(set, p)).unfolded[0];

/** `meeting`: the bar records in one step, so an item with nothing above it to reopen needs no open vote first (SPEC §5). */
export const stepOf = (set: SetSnapshot, p: SnapProposal, role: string | undefined, meeting = false): Step => {
  const chair = role === "chair";
  const all = eligibleStatuses(set, p, role).decided;
  if (p.state !== "open" || !openAbove(set, p) || (!chair && !all.length)) return { kind: "none" };
  // Adopting one that cannot be folded would only be refused at the fold, so it is not offered.
  const outcomes = misfit(set, p) ? all.filter((s) => s.enables_fold !== true) : all;
  if (isDecided(set, p)) {
    const standing = standingDecision(set, p);
    if (!standing || !chair) return { kind: "none" };
    const parent = ownParent(set, p);
    const adopted =
      set.config.statuses.find((s) => s.id === p.status)?.enables_fold === true &&
      parent !== undefined &&
      !isDecided(set, parent) &&
      !parent.minorityReport;
    const block = adopted ? foldBlock(set, p) : null;
    const first = block && block.child !== p ? block : undefined;
    return { kind: "decided", standing, count: countOf(standing).tally ?? null, fold: adopted && !block, first };
  }
  if (!chair && !p.locked) return { kind: "none" };
  // What it would change already reads that way, so there is nothing to vote on.
  if (!p.locked && p.behind?.result === "empty") return { kind: "none" };
  const { unfolded, undecided } = foldState(set, openAmendments(set, p));
  if (unfolded[0]) return { kind: "first", ...(foldBlock(set, unfolded[0]) ?? { child: unfolded[0], why: "fold" }) };
  // Adopting an amendment folds it, which would strand an undecided one below, so there a held-over one blocks as well.
  // An open vote anywhere below blocks too, held over or not: the Worker refuses a result here as `amendment-pending`.
  // One this wording already holds waits for nothing, except below an amendment, whose folding the Worker refuses over any undecided one.
  const blocking =
    undecided.find((c) => p.parentId !== undefined || (!heldNow(set, c) && c.behind?.result !== "empty")) ?? votedBelow(set, p);
  if (blocking) return { kind: "first", ...(foldBlock(set, blocking) ?? toSettle(blocking)) };
  const reopens = reopensAbove(set, p);
  if (p.locked || (meeting && !reopens.length)) return { kind: "open", chair, outcomes, reopens };
  return { kind: "closed", reopens };
};

/**
 * The proposal above an amendment whose result is in, when its own can be recorded straight after (SPEC §5, The chair's step): a decision on it
 * was reopened and nothing under it is left to settle. A meeting has its own way there, so the caller asks only outside one.
 * `reads`, for the heading: `amended` as the record will then say it (any amendment folded into it, whenever), else `unchanged` or `reworded`
 * since the decision that was reopened, and "" where that decision names no wording.
 */
export const recordAbove = (
  set: SetSnapshot,
  p: SnapProposal,
  role: string | undefined,
): { above: SnapProposal; reads: "amended" | "unchanged" | "reworded" | "" } | undefined => {
  const above = ownParent(set, p);
  const resultIn = p.folded || (p.state === "open" && isDecided(set, p));
  if (role !== "chair" || !above || !resultIn || !voteReopened(set, above)) return undefined;
  const step = stepOf(set, above, role);
  if (step.kind !== "open" || !step.outcomes.length) return undefined;
  if (set.proposals.some((c) => c.parentId === above.id && c.folded)) return { above, reads: "amended" };
  const takenBack = above.statusHistory.at(-1)!.reconsiders;
  const decidedOn = above.statusHistory.find((e) => e.id === takenBack)?.boundRev;
  // A restatement on a newer text is no change of wording, and `wordingRevision` leaves it out.
  return { above, reads: decidedOn === undefined ? "" : (above.wordingRevision ?? 0) > decidedOn ? "reworded" : "unchanged" };
};

/**
 * The results the chair can record on `p` along with other proposals, in one go (SPEC §5, Several at once); none where the bar could not take
 * a plain result on it now. Never an amendment, whose result folds, nor a declared minority report.
 */
export const groupOutcomes = (set: SetSnapshot, p: SnapProposal): StatusDef[] => {
  if (p.parentId !== undefined || p.minorityReport) return [];
  const step = stepOf(set, p, "chair", true);
  return step.kind === "open" && !step.reopens.length ? step.outcomes : [];
};

/** The results every one of `items` can take. */
export const sharedOutcomes = (set: SetSnapshot, items: SnapProposal[]): StatusDef[] => {
  const [first = [], ...rest] = items.map((p) => groupOutcomes(set, p));
  return first.filter((s) => rest.every((next) => next.some((x) => x.id === s.id)));
};

/** The public lines of a note: the chip, what stands now, and what happened before, oldest first. No names: the full record says who.
 *  `meeting`: for the chair's current item, whose wording the committee can still agree, so it is not called frozen. */
export const recordLines = (
  set: SetSnapshot,
  p: SnapProposal,
  meeting = false,
): { chip: string | null; lines: string[]; earlier: string[] } => {
  const label = (id: string) => set.config.statuses.find((s) => s.id === id)?.label ?? id;
  const tail = (text: string | undefined) => (text ? `: ${text}` : "");
  const decided = isDecided(set, p);
  const reopening = p.statusHistory.filter((e) => e.reconsiders !== undefined);
  const voting = voteOpen(set, p);
  const chip = decided ? label(p.status) : (voting ?? (heldNow(set, p) ? "Held over" : null));
  const hold = heldOver(set, p);

  const lines: string[] = [];
  if (voting) {
    const since = [p.considerationHistory.filter((e) => e.action === "begin").at(-1), reopening.at(-1)]
      .flatMap((e) => (e ? [e] : []))
      .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || Number(a.id) - Number(b.id))
      .at(-1)?.date;
    lines.push(`${voting}${since ? ` since ${fmtDate(since)}` : ""}.${meeting ? "" : " The wording is frozen."}`);
  }
  if (decided) {
    const standing = standingDecision(set, p);
    const manner = standing
      ? mannerText(
          standing,
          set.config.statuses.find((s) => s.id === standing.status),
        )
      : "";
    const ballot = standing?.ballot ? `, ${ballotLabel(standing.ballot)}` : "";
    const when = standing?.date ? ` Decided ${fmtDate(standing.date)}${ballot}.` : "";
    lines.push(`${label(p.status)}${manner ? `, ${manner}` : ""}.${when}`);
  }
  if (hold) {
    // The reason is for the wait: once the day has come, History keeps it.
    const line = `${heldWords(hold.to)}${heldNow(set, p) ? tail(hold.note) : ""}`;
    lines.push(/[.!?]$/.test(line) ? line : `${line}.`);
  }

  // `order` breaks a tie on one day: the event's own id.
  const past: Array<{ date: string; order: number; text: string }> = [];
  for (const again of reopening) {
    const e = p.statusHistory.find((x) => x.id === again.reconsiders);
    if (!e) continue;
    const manner = mannerText(
      e,
      set.config.statuses.find((s) => s.id === e.status),
    );
    const text = `${label(e.status)}${manner ? `, ${manner}` : ""}, ${fmtDate(e.date ?? "")}. Reopened ${fmtDate(again.date ?? "")}${tail(again.note)}`;
    past.push({ date: e.date ?? "", order: Number(e.id), text });
  }
  for (const e of p.statusHistory) {
    e.corrections?.forEach((c, i) => {
      const before = countOf({ ...e, corrections: e.corrections!.slice(0, i) }).tally;
      const now = tallyWords(c.tally);
      // A corrected roll call can leave the count as it was.
      const what =
        before && tallyWords(before) === now
          ? `Correction kept the count at ${now}`
          : `Count corrected${before ? ` from ${tallyWords(before)}` : ""} to ${now}`;
      past.push({ date: c.date, order: Number(e.id), text: `${what} on ${fmtDate(c.date)}: ${c.reason}` });
    });
  }
  for (const e of p.considerationHistory) {
    if (e.action === "release")
      past.push({ date: e.date, order: Number(e.id), text: `Vote closed without a result on ${fmtDate(e.date)}${tail(e.authorization)}` });
  }
  const stands = standingState(p);
  // With the vote open or the result in, an old hold is for History alone.
  for (const e of voting || decided ? [] : stands) {
    if (e.event !== "held-over" || (hold && e === stands.at(-1))) continue;
    past.push({ date: e.date, order: Number(e.id), text: `Held over until ${fmtDate(e.to ?? "")}${tail(e.note)}` });
  }
  return { chip, lines, earlier: past.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order).map((x) => `Earlier: ${x.text}`) };
};
