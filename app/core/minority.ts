// Pure helpers for minority reports on the Proposal page (SPEC §5; RONR 51:64-71). No Svelte, no app state.
import { standingDecision, countOf } from "./decision";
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
  return {
    for: target,
    signers: m.signers,
    ...(m.declaredBy !== undefined && { declaredBy: m.declaredBy }),
    needs: Math.max(0, ruleFor(snap, set).minSigners - m.signers.length),
    // A declaration needs a standing decision, so a reconsideration with none standing now came after it.
    reconsidered: !!target && standing === null && target.statusHistory.some((e) => e.reconsiders !== undefined),
    flags: m.signers.flatMap((s) => {
      const vote = votes.get(s.name);
      return vote !== undefined && vote !== "no" ? [{ name: s.name, vote }] : [];
    }),
  };
}

const byNumber = (a: SnapProposal, b: SnapProposal) => a.number - b.number;

/** The minority reports that answer `p`. */
export const reportsAgainst = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals.filter((x) => x.minorityReport?.for === p.id).sort(byNumber);

/** What `p` may be declared the minority report for: other open top-level proposals with a standing decision, not themselves minority reports (as the Worker checks). */
export const declarable = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals
    .filter(
      (x) =>
        x.id !== p.id &&
        x.state === "open" &&
        x.parentId === undefined &&
        x.minorityReport === undefined &&
        standingDecision(set, x) !== null,
    )
    .sort(byNumber);
