// Pure helpers for the Proposal page's decision stage (SPEC §5, §8 item 3). No Svelte, no app state.
import { splitlines } from "./merge/merge";
import type { SetSnapshot, SnapProposal, StatusEntry, Wording } from "./snapshot";

export type Stage = { kind: "draft" | "considering" | "decided" | "withdrawn" | "closed"; text: string; entry: StatusEntry | null };
export type Guidance = { title: string; rule: { label: string; detail?: string; basis?: string } | null };

const defOf = (set: SetSnapshot, id: string) => set.config.statuses.find((s) => s.id === id);
export const isDecided = (set: SetSnapshot, p: SnapProposal): boolean => p.locked && defOf(set, p.status)?.decided === true;

/** "7–2–0", "without objection", "by consensus", or "", with " · as amended" appended when recorded. */
export function mannerText(e: StatusEntry): string {
  const base = e.consensus ? "by consensus" : e.withoutObjection ? "without objection" : e.tally ? `${e.tally.yes}–${e.tally.no}–${e.tally.abstain}` : "";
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
  if (!isDecided(set, p)) return { kind: "considering", text: "Under consideration: the author cannot edit it; the chair can record agreed wording, or a member can propose an amendment", entry: null };
  const entry = standingDecision(set, p);
  const label = defOf(set, p.status)?.label ?? p.status;
  return { kind: "decided", text: entry ? `${label} ${mannerText(entry)}`.trim() : label, entry };
}

export const rollTally = (roll: NonNullable<StatusEntry["roll"]>): { yes: number; no: number; abstain: number } => ({
  yes: roll.filter((r) => r.vote === "yes").length,
  no: roll.filter((r) => r.vote === "no").length,
  abstain: roll.filter((r) => r.vote === "abstain").length,
});

/** RONR's defaults (SPEC §5), shown only where the organization configured no rule, and labelled as defaults. */
const RONR_QUORUM: NonNullable<Guidance["rule"]> = { label: "A majority of the committee's members", detail: "The president, ex officio, is not counted; business done without a quorum is null and void", basis: "RONR default: 40:5, 50:21, 50:16, 40:6" };
const RONR_RECOMMENDATION: NonNullable<Guidance["rule"]> = { label: "A majority of the votes cast", detail: "Abstentions and blanks are not counted; a tie is lost", basis: "RONR default: 44:1" };

/** Committee recommendation and quorum guidance: the organization's own rule, else RONR's default. Never computed from a tally (SPEC §5). */
export function guidanceOf(set: SetSnapshot): Guidance[] {
  const rules = (set.config["committee_rules"] ?? {}) as { recommendation?: Guidance["rule"]; quorum?: Guidance["rule"] };
  return [
    { title: "Committee recommendation", rule: rules.recommendation ?? RONR_RECOMMENDATION },
    { title: "Committee quorum", rule: rules.quorum ?? RONR_QUORUM },
  ];
}

export type BoundWording =
  | { kind: "unrecorded" }
  | { kind: "unavailable" }
  | { kind: "shown"; blanks: SnapProposal["blanks"]; docs: Array<{ docId: string; base: string[]; edits: Array<[number, number, string[]]> }> };

/**
 * What a reader sees for the wording a decision or consideration bound (SPEC §5): never today's wording in its place. No `boundRev` is
 * "not recorded"; a binding the snapshot could not resolve is "unavailable"; otherwise the bound edits on the base they were written on.
 */
export function boundWording(set: SetSnapshot, p: SnapProposal, e: { boundRev?: number; wording?: Wording }): BoundWording {
  if (e.boundRev === undefined) return { kind: "unrecorded" };
  const w = e.wording;
  if (!w || w.edits === null) return { kind: "unavailable" };
  const docs: Array<{ docId: string; base: string[]; edits: Array<[number, number, string[]]> }> = [];
  // The bound documents, not the set's current ones: a document a later import removed still has the wording it was decided on.
  const bound: Array<[string, { baseSha: string; edits: Array<[number, number, string[]]> }]> =
    w.edits === "current" ? set.documents.map((d) => [d.id, { baseSha: d.base.sha, edits: p.edits[d.id] ?? [] }]) : Object.entries(w.edits);
  for (const [docId, b] of bound) {
    const current = set.documents.find((d) => d.id === docId);
    const text = current?.base.sha === b.baseSha ? current.base.text : set.baseTexts?.[b.baseSha];
    if (text === undefined) return { kind: "unavailable" };
    if (b.edits.length > 0) docs.push({ docId, base: splitlines(text), edits: b.edits });
  }
  return { kind: "shown", blanks: w.blanks, docs };
}
