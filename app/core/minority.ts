// Pure helpers for minority reports on the Proposal page (SPEC §5; RONR 51:64-71). No Svelte, no app state.
import { standingDecision, countOf, asksAdoption } from "./decision";
import { conflictMap, packageList } from "./report";
import type { SetSnapshot, Snapshot, SnapProposal } from "./snapshot";

export type Rule = { allowed: boolean; minSigners: number; basis: string };

/** The effective rule, field by field: the set's `minority_report` over the instance's; RONR sets no minimum, so 1 (SPEC §5). */
export function ruleFor(snap: Snapshot, set: SetSnapshot): Rule {
  const own = (set.config["minority_report"] ?? {}) as { allowed?: boolean; min_signers?: number; basis?: string };
  const inst = snap.minorityReport;
  return { allowed: own.allowed ?? inst.allowed, minSigners: own.min_signers ?? inst.minSigners, basis: own.basis ?? inst.basis ?? "RONR" };
}

export type MinorityView = {
  /** The proposal it answers, if still in the set. */
  for: SnapProposal | undefined;
  signers: Array<{ name: string; note?: string }>;
  declaredBy?: string;
  needs: number;
  /** The decision it answered was reconsidered and none stands now. */
  reconsidered: boolean;
  /** Signers the target's roll records as other than "no": shown to the reader, never a refusal (51:64 asks concurrence, not the vote). */
  flags: Array<{ name: string; vote: string }>;
};

export function minorityView(snap: Snapshot, set: SetSnapshot, p: SnapProposal): MinorityView | null {
  const m = p.minorityReport;
  if (!m) return null;
  const target = set.proposals.find((x) => x.id === m.for);
  const standing = target ? standingDecision(set, target) : null;
  const decision = standing ?? [...(target?.statusHistory ?? [])].reverse().find((e) => e.roll !== undefined);
  const votes = new Map(((decision ? countOf(decision).roll : undefined) ?? []).map((r) => [r.member, r.vote])); // a corrected roll, when there is one
  // The vote that concurs with the report: against the proposal it answers, or for its own where it asks adoption.
  const concurs = asksAdoption(p) ? "yes" : "no";
  return {
    for: target,
    signers: m.signers,
    ...(m.declaredBy !== undefined && { declaredBy: m.declaredBy }),
    needs: Math.max(0, ruleFor(snap, set).minSigners - m.signers.length),
    // A declaration needs a standing decision, so a reconsideration with none standing now came after it.
    reconsidered: !!target && standing === null && target.statusHistory.some((e) => e.reconsiders !== undefined),
    flags: m.signers.flatMap((s) => {
      const vote = votes.get(s.name);
      return vote !== undefined && vote !== concurs ? [{ name: s.name, vote }] : [];
    }),
  };
}

/** A declared report on another decision with no wording of its own: its signers ask that the text stay as it is (SPEC §5). */
export const isNoChange = (p: Pick<SnapProposal, "id" | "minorityReport" | "behind" | "edits">): boolean =>
  p.minorityReport !== undefined &&
  !asksAdoption(p) &&
  p.behind === undefined &&
  Object.values(p.edits).every((edits) => edits.length === 0);
export const NO_CHANGE_ASK = "The signers ask that the text stay as it is.";

const byNumber = (a: SnapProposal, b: SnapProposal) => a.number - b.number;

/** Every report declared against `p`, withdrawn ones too: the Worker counts them, since a withdrawal can be undone. */
export const declaredAgainst = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals.filter((x) => x.minorityReport?.for === p.id && x.id !== p.id).sort(byNumber);

/** The minority reports that answer `p`: a withdrawn one answers nothing. */
export const reportsAgainst = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  declaredAgainst(set, p).filter((x) => x.state !== "withdrawn");

export const moreSigners = (needs: number): string => `needs ${needs} more signer${needs === 1 ? "" : "s"}`;

/** Open minority reports short of signers: filed, but no edition prints them as one (SPEC §5, §18). */
export const waitingForSigners = (snap: Snapshot, set: SetSnapshot): Array<{ p: SnapProposal; needs: number }> =>
  ruleFor(snap, set).allowed
    ? set.proposals
        .flatMap((p) => {
          const needs = p.state === "open" ? (minorityView(snap, set, p)?.needs ?? 0) : 0;
          return needs ? [{ p, needs }] : [];
        })
        .sort((a, b) => byNumber(a.p, b.p))
    : [];

/** What happens next to a minority report: its page says when it is printed (SPEC §5, §18). */
export function minorityNext(set: SetSnapshot, p: SnapProposal, view: MinorityView): string {
  if (view.needs) return `It ${moreSigners(view.needs)} before it can be printed as a minority report.`;
  if (view.reconsidered) return "The decision it answered was reopened: it is not printed until a new one is recorded.";
  const printed = asksAdoption(p) || packageList(set).some((x) => x.id === p.minorityReport?.for);
  return printed
    ? "Next: it is printed with the minority reports, after the recommended proposals."
    : `It is printed with the minority reports only if #${p.minorityReport?.for} is among the recommended proposals.`;
}

/** The decided proposals a minority report is offered on: as the Worker checks, less one already in the adopted text. */
export const answerable = (set: SetSnapshot): SnapProposal[] =>
  set.proposals
    .filter((x) => x.state === "open" && x.parentId === undefined && x.minorityReport === undefined && standingDecision(set, x) !== null)
    .filter((x) => !(x.behind?.onto === "adopted" && x.behind.result === "empty"))
    .sort(byNumber);

/**
 * What `p` may be declared the minority report for: open top-level proposals with a standing decision, not themselves minority reports
 * (as the Worker checks). `p` itself is one where its own decision did not recommend it: the signers then ask that it be adopted.
 */
export const declarable = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  answerable(set).filter((x) => x.id !== p.id || set.config.statuses.find((s) => s.id === x.status)?.in_package !== true);

/** The choice the declare sheet starts on: the one decision this proposal clashes with or sits beside, none when there are two or none. */
export function declarablePick(set: SetSnapshot, p: SnapProposal): string {
  const clashes = [...(conflictMap(set, p.id).get(p.id) ?? [])];
  const rivals = declarable(set, p).filter((c) => clashes.includes(c.id) || p.alternatives.includes(c.id) || c.alternatives.includes(p.id));
  if (rivals.length) return rivals.length === 1 ? rivals[0]!.id : "";
  return declarable(set, p).some((c) => c.id === p.id) ? p.id : "";
}

/** A signer as every surface prints them, with their own line beside the name; on a redacted record the name is already the stand-in (core/redact.ts). */
export const signerLine = ({ name, note }: { name: string; note?: string }): string => [name, note].filter(Boolean).join(" · ");
