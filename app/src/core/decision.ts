// Pure helpers for the Proposal page's decision stage (SPEC §5, §8 item 3). No Svelte, no app state.
import type { SetSnapshot, SnapProposal, StatusEntry } from "./snapshot";

export type Stage = { kind: "draft" | "considering" | "decided" | "withdrawn" | "closed"; text: string; entry: StatusEntry | null };
export type Guidance = { title: string; rule: { label: string; detail?: string; basis?: string } | null };

const defOf = (set: SetSnapshot, id: string) => set.config.statuses.find((s) => s.id === id);
export const isDecided = (set: SetSnapshot, p: SnapProposal): boolean => p.locked && defOf(set, p.status)?.decided === true;

/** "7–2–0", "without objection", or "", with " · as amended" appended when recorded. */
export function mannerText(e: StatusEntry): string {
  const base = e.withoutObjection ? "without objection" : e.tally ? `${e.tally.yes}–${e.tally.no}–${e.tally.abstain}` : "";
  return e.asAmended ? (base ? `${base} · as amended` : "as amended") : base;
}

/** The decision that still stands: the latest decided entry that no later entry reconsiders; null when the proposal is not decided. */
export function standingDecision(set: SetSnapshot, p: SnapProposal): StatusEntry | null {
  if (!isDecided(set, p)) return null;
  const reconsidered = new Set(p.statusHistory.map((e) => e.reconsiders).filter((id): id is string => id !== undefined));
  for (let i = p.statusHistory.length - 1; i >= 0; i--) {
    const e = p.statusHistory[i]!;
    if (e.reconsiders === undefined && defOf(set, e.status)?.decided === true && !reconsidered.has(e.id)) return e;
  }
  return null;
}

export function stageOf(set: SetSnapshot, p: SnapProposal): Stage {
  if (p.state === "withdrawn") return { kind: "withdrawn", text: "Withdrawn", entry: null };
  if (p.state === "closed") return { kind: "closed", text: "Closed with the cycle", entry: null };
  if (!p.locked) return { kind: "draft", text: "Draft: the author may still revise", entry: null };
  if (!isDecided(set, p)) return { kind: "considering", text: "Under consideration: the wording is frozen; propose an amendment to change it", entry: null };
  const entry = standingDecision(set, p);
  const label = defOf(set, p.status)?.label ?? p.status;
  return { kind: "decided", text: entry ? `${label} ${mannerText(entry)}`.trim() : label, entry };
}

export const rollTally = (roll: NonNullable<StatusEntry["roll"]>): { yes: number; no: number; abstain: number } => ({
  yes: roll.filter((r) => r.vote === "yes").length,
  no: roll.filter((r) => r.vote === "no").length,
  abstain: roll.filter((r) => r.vote === "abstain").length,
});

/** Committee recommendation and quorum guidance as configured; `rule: null` reads "Rule not configured". Never a default (SPEC §5). */
export function guidanceOf(set: SetSnapshot): Guidance[] {
  const rules = (set.config["committee_rules"] ?? {}) as { recommendation?: Guidance["rule"]; quorum?: Guidance["rule"] };
  return [
    { title: "Committee recommendation", rule: rules.recommendation ?? null },
    { title: "Committee quorum", rule: rules.quorum ?? null },
  ];
}
