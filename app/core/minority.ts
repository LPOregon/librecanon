// Pure helpers for minority reports on the Proposal page (SPEC §5; RONR 51:64-71). No Svelte, no app state.
import { standingDecision, countOf, asksAdoption } from "./decision";
import { conflictMap } from "./report";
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

/** The minority reports that answer `p`. */
export const reportsAgainst = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals.filter((x) => x.minorityReport?.for === p.id && x.id !== p.id).sort(byNumber);

/** The decided proposals a minority report may answer, as the Worker checks. */
export const answerable = (set: SetSnapshot): SnapProposal[] =>
  set.proposals
    .filter((x) => x.state === "open" && x.parentId === undefined && x.minorityReport === undefined && standingDecision(set, x) !== null)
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

/** A signer as every surface prints them; on a redacted record the name is already the stand-in (core/redact.ts). */
export const signerLine = ({ name, note }: { name: string; note?: string }): string =>
  [name, note && `Note: ${note}`].filter(Boolean).join(" · ");
