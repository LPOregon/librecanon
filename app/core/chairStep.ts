// What the chair's step offers on a proposal, and what its note says to everyone (SPEC §5). Pure.
import { countOf, isDecided, mannerText, standingDecision, tallyWords, voteOpen } from "./decision";
import { ownParent } from "./edit/draft";
import { fmtDate } from "./format";
import { eligibleStatuses, foldState, heldNow, reopensAbove } from "./proposalView";
import type { SetSnapshot, SnapProposal, StatusDef, StatusEntry } from "./snapshot";

export type Step =
  | { kind: "none" }
  | { kind: "first"; child: SnapProposal; why: "fold" | "decide" }
  | { kind: "closed"; reopens: Array<{ id: string; decision: number }> }
  | { kind: "open"; chair: boolean; outcomes: StatusDef[]; reopens: Array<{ id: string; decision: number }> }
  | { kind: "decided"; standing: StatusEntry; count: { yes: number; no: number; abstain: number } | null; fold: boolean };

/** The direct amendments to `p` still open, in id order. */
export const openAmendments = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals
    .filter((c) => c.parentId === p.id && c.state === "open")
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

/** Whether everything `p` amends is still open; under a folded, withdrawn or closed one its record stays as it is (SPEC §5). */
const openAbove = (set: SetSnapshot, p: SnapProposal): boolean => {
  const parent = ownParent(set, p);
  return !parent || (parent.state === "open" && openAbove(set, parent));
};

/** Every proposal written on `p`'s wording, at any depth. */
const below = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals.filter((c) => c.parentId === p.id).flatMap((c) => [c, ...below(set, c)]);

/** An amendment below, at any depth, whose vote is open: until it is decided this wording stays as it is (SPEC §5). */
export const votedBelow = (set: SetSnapshot, p: SnapProposal): SnapProposal | undefined =>
  below(set, p).find((c) => c.state === "open" && c.locked && !isDecided(set, c));

/** `meeting`: the bar records in one step, so an item with nothing above it to reopen needs no open vote first (SPEC §5). */
export const stepOf = (set: SetSnapshot, p: SnapProposal, role: string | undefined, meeting = false): Step => {
  const chair = role === "chair";
  const outcomes = eligibleStatuses(set, p, role).decided;
  if (p.state !== "open" || !openAbove(set, p) || (!chair && !outcomes.length)) return { kind: "none" };
  if (isDecided(set, p)) {
    const standing = standingDecision(set, p);
    if (!standing || !chair) return { kind: "none" };
    const parent = ownParent(set, p);
    const fold =
      set.config.statuses.find((s) => s.id === p.status)?.enables_fold === true &&
      parent !== undefined &&
      !isDecided(set, parent) &&
      !parent.minorityReport;
    return { kind: "decided", standing, count: countOf(standing).tally ?? null, fold };
  }
  if (!chair && !p.locked) return { kind: "none" };
  const { unfolded, undecided } = foldState(set, openAmendments(set, p));
  if (unfolded[0]) return { kind: "first", child: unfolded[0], why: "fold" };
  // Adopting an amendment folds it, which would strand an undecided one below, so there a held-over one blocks as well.
  // An open vote anywhere below blocks too, held over or not: the Worker refuses a result here as `amendment-pending`.
  const blocking = undecided.find((c) => p.parentId !== undefined || !heldNow(set, c)) ?? votedBelow(set, p);
  if (blocking) return { kind: "first", child: blocking, why: "decide" };
  const reopens = reopensAbove(set, p);
  if (p.locked || (meeting && !reopens.length)) return { kind: "open", chair, outcomes, reopens };
  return { kind: "closed", reopens };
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
  const held = heldNow(set, p);
  const chip = decided ? label(p.status) : (voting ?? (held ? "Held over" : null));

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
    const manner = standing ? mannerText(standing) : "";
    const ballot = standing?.ballot ? `, ${standing.ballot}` : "";
    const when = standing?.date ? ` Decided ${fmtDate(standing.date)}${ballot}.` : "";
    lines.push(`${label(p.status)}${manner ? `, ${manner}` : ""}.${when}`);
  }
  if (held) {
    const line = `Held over until ${fmtDate(held.to)}${tail(held.note)}`;
    lines.push(/[.!?]$/.test(line) ? line : `${line}.`);
  }

  // `order` breaks a tie on one day: the event's own id.
  const past: Array<{ date: string; order: number; text: string }> = [];
  for (const again of reopening) {
    const e = p.statusHistory.find((x) => x.id === again.reconsiders);
    if (!e) continue;
    const manner = mannerText(e);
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
  for (const e of p.stateHistory) {
    if (e.event !== "held-over" || (held && e === p.stateHistory.at(-1))) continue;
    past.push({ date: e.date, order: Number(e.id), text: `Held over until ${fmtDate(e.to ?? "")}${tail(e.note)}` });
  }
  return { chip, lines, earlier: past.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order).map((x) => `Earlier: ${x.text}`) };
};
