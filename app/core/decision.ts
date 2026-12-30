// Pure helpers for the Proposal page's decision stage (SPEC §5, §8 item 3). No Svelte, no app state.
import { splitlines } from "./merge/merge";
import { ANONYMOUS } from "./redact";
import type { Placement, PlacementEntry, Recorded, SetSnapshot, SnapProposal, StatusDef, StatusEntry, Wording } from "./snapshot";

export type Stage = { kind: "draft" | "considering" | "decided" | "withdrawn" | "closed"; text: string; entry: StatusEntry | null };
export type Guidance = { title: string; rule: { label: string; detail?: string; basis?: string } | null; isDefault?: true };

const defOf = (set: SetSnapshot, id: string) => set.config.statuses.find((s) => s.id === id);
/** A minority report on the committee's own decision (`for` is the proposal itself): its signers ask that it be adopted (SPEC §5). */
export const asksAdoption = (p: { id: string; minorityReport?: { for: string } }): boolean => p.minorityReport?.for === p.id;
export const ASKS_ADOPTION = "Minority report: the signers ask that this proposal be adopted.";
/** Why the chair's outcomes hold no recommendation for a declared report, and what a refused one answers (SPEC §5). */
export const RECOMMEND_A_REPORT =
  "A minority report cannot be recommended. Its author can withdraw the report; so can the member who declared it, while no one else has signed. Or file the wording as a new proposal.";
export const askedSentence = (id: string): string => `The undersigned, a minority of the committee, ask that #${id} be adopted.`;

export const isDecided = (set: SetSnapshot, p: SnapProposal): boolean => p.locked && defOf(set, p.status)?.decided === true;

/** The words for an undecided item whose vote is open, else null. */
export const voteOpen = (set: SetSnapshot, p: SnapProposal): string | null =>
  p.state === "open" && p.locked && !isDecided(set, p)
    ? p.statusHistory.some((e) => e.reconsiders !== undefined)
      ? "Vote open again"
      : "Vote open"
    : null;

type Counted = Pick<Recorded, "tally" | "roll" | "corrections">;
/** The count a vote stands at: its latest correction's (SPEC §5), else what was first recorded. The original row is never changed. */
export function countOf(e: Counted): { tally?: Recorded["tally"]; roll?: Recorded["roll"]; corrected: boolean } {
  const c = e.corrections?.at(-1);
  if (c) return { tally: c.tally, ...(c.roll && { roll: c.roll }), corrected: true };
  // A roll recorded without a tally (a restored archive may hold one) counts as its own count.
  const tally = e.tally ?? (e.roll ? rollTally(e.roll) : undefined);
  return { ...(tally && { tally }), ...(e.roll && { roll: e.roll }), corrected: false };
}

/** Whether yes leads in the typed count and not in the one that stands, or the reverse: the form asks again (SPEC §5). It reads no result. */
export function otherSide(e: Counted, typed: { yes: number; no: number }): boolean {
  const was = countOf(e).tally;
  return !!was && was.yes > was.no !== typed.yes > typed.no;
}

/** A count in words, never a bare triple: nobody should have to remember which number is yes ("7 yes, 2 no, 0 abstain"). */
export const tallyWords = (t: { yes: number; no: number; abstain: number }): string => `${t.yes} yes, ${t.no} no, ${t.abstain} abstain`;

/** A decision that keeps a proposal out of the package says what became of its amendments: "Cut as amended" read as a kind of cut (SPEC §5). */
export const keepsOut = (def: StatusDef | undefined): boolean => !!def?.decided && !def.in_package && def.applies_to.includes("proposal");
const amendedMark = (keptOut: boolean) => (keptOut ? "with its amendments" : "as amended");
/** What follows the status's name on a decision recorded as amended: "Keep as amended", "Cut, with its amendments". */
export const amendedWords = (def: StatusDef | undefined): string => `${keepsOut(def) ? "," : ""} ${amendedMark(keepsOut(def))}`;

/** "7 yes, 2 no, 0 abstain", "without objection", "by consensus", or "", with " · count corrected" after a corrected count and, when recorded as amended, " · as amended" (or what `def` says instead). */
export function mannerText(
  e: Counted & Pick<Recorded, "consensus" | "withoutObjection" | "asAmended" | "keptOut">,
  def?: StatusDef,
): string {
  const { tally, corrected } = countOf(e);
  const count = tally ? `${tallyWords(tally)}${corrected ? " · count corrected" : ""}` : "";
  const base = e.consensus ? "by consensus" : e.withoutObjection ? "without objection" : count;
  const mark = e.asAmended ? amendedMark(e.keptOut === true || keepsOut(def)) : "";
  return [base, mark].filter(Boolean).join(" · ");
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

/** The standing decision `e` was taken on this same wording, since placed on a newer text by an Update (SPEC §5), whatever the text did after. */
export const placedAnew = (p: SnapProposal, e: { boundRev?: number }): boolean =>
  p.restatedAt !== undefined && e.boundRev !== undefined && e.boundRev < p.revision && e.boundRev >= (p.wordingRevision ?? 0);
/** Such a decision on a proposal that is current: the change is shown once, as it reads now. */
export const restated = (p: SnapProposal, e: { boundRev?: number }): boolean => placedAnew(p, e) && !p.behind;
/** What stands under such a decision; `onto`: the adopted text, or the proposal an amendment amends. */
export const restatedWords = (boundRev: number, onto = "the adopted text"): string =>
  `Decided on revision ${boundRev}; restated on ${onto} since.`;

/**
 * Where a top-level recommendation sits in the report (SPEC §5): null for an amendment or an item whose standing decision is not in the
 * package; otherwise the placement of the last carried placement vote on that decision, or the main report when none carried. A placement
 * vote on a decision that was later reconsidered no longer applies: a new recommendation starts again in the main report.
 */
export function placementOf(set: SetSnapshot, p: SnapProposal): { placement: Placement; vote: PlacementEntry | null } | null {
  if (p.parentId) return null;
  const standing = standingDecision(set, p);
  if (!standing || defOf(set, standing.status)?.in_package !== true) return null;
  const vote = (p.placementHistory ?? []).filter((e) => e.carried && e.decision === standing.id).at(-1) ?? null;
  return { placement: vote?.placement ?? "primary", vote };
}

/**
 * What stops counting when the standing decision on `p` is reconsidered (SPEC §5): a carried placement vote on it, report explanations
 * accepted for it, and minority reports answering it. Empty when nothing is attached, or when no decision stands.
 */
export function droppedByReopening(set: SetSnapshot, p: SnapProposal): string[] {
  const standing = standingDecision(set, p);
  if (!standing) return [];
  const out: string[] = [];
  const vote = (p.placementHistory ?? []).filter((e) => e.carried && e.decision === standing.id).at(-1);
  if (vote) out.push(`its placement vote (${PLACEMENT_PHRASE[vote.placement]})`);
  const accepted = (p.rationales ?? []).filter((r) => r.decision === standing.id).length;
  if (accepted) out.push(accepted === 1 ? "an accepted report explanation" : `${accepted} accepted report explanations`);
  const minority = set.proposals
    .filter((x) => x.minorityReport?.for === p.id && x.state === "open" && x.id !== p.id)
    .map((x) => `#${x.id}`);
  if (minority.length)
    out.push(`the minority report${minority.length > 1 ? "s" : ""} ${minority.join(" and ")}, which will answer a reopened decision`);
  if (asksAdoption(p) && p.state === "open") out.push("its minority report, which will answer a reopened decision");
  return out;
}

/** How each placement reads after a vote's question (“… · to the if-time-permits list · carried”). */
export const PLACEMENT_PHRASE: Record<Placement, string> = {
  primary: "to the main report",
  reserve: "to the if-time-permits list",
  cut: "removed from the report",
};

/** In the committee's package: an `in_package` status, not removed from the report by a placement vote, and under no ancestor that was. Pass `byId` when calling once per proposal. */
export function placedInPackage(
  set: SetSnapshot,
  p: SnapProposal,
  byId: ReadonlyMap<string, SnapProposal> = new Map(set.proposals.map((x) => [x.id, x])),
): boolean {
  if (defOf(set, p.status)?.in_package !== true) return false;
  for (let a: SnapProposal | undefined = p; a; a = a.parentId ? byId.get(a.parentId) : undefined)
    if (placementOf(set, a)?.placement === "cut") return false;
  return true;
}

export function stageOf(set: SetSnapshot, p: SnapProposal): Stage {
  if (p.state === "withdrawn") return { kind: "withdrawn", text: "Withdrawn", entry: null };
  if (p.state === "closed") return { kind: "closed", text: p.folded ? `Folded into #${p.parentId}` : "Closed with the cycle", entry: null };
  // A declared minority report's wording is frozen (SPEC §5), so its author cannot revise it.
  if (!p.locked && p.minorityReport)
    return { kind: "draft", text: "Open: a minority report, its wording frozen and open to signatures", entry: null };
  if (!p.locked) return { kind: "draft", text: "Open. Its author can still change it.", entry: null };
  if (!isDecided(set, p))
    return {
      kind: "considering",
      text: "Vote open: the author cannot edit it; the chair can record agreed wording, or a member can propose an amendment",
      entry: null,
    };
  const entry = standingDecision(set, p);
  const label = defOf(set, p.status)?.label ?? p.status;
  const placed = placementOf(set, p)?.placement;
  const where = placed === "reserve" ? " · if time permits" : placed === "cut" ? " · removed from report" : "";
  return { kind: "decided", text: `${entry ? `${label} ${mannerText(entry)}`.trim() : label}${where}`, entry };
}

export const rollTally = (roll: NonNullable<StatusEntry["roll"]>): { yes: number; no: number; abstain: number } => ({
  yes: roll.filter((r) => r.vote === "yes").length,
  no: roll.filter((r) => r.vote === "no").length,
  abstain: roll.filter((r) => r.vote === "abstain").length,
});

/** Robert's Rules defaults (SPEC §5; RONR 40:5, 50:21, 50:16, 40:6, 44:1), shown only where the organization configured no rule, and labelled as defaults. */
const RONR_QUORUM: NonNullable<Guidance["rule"]> = {
  label: "A majority of the committee's members",
  detail: "The president, ex officio, is not counted; business done without a quorum is null and void",
  basis: "Robert's Rules default, if your bylaws adopt it",
};
const RONR_RECOMMENDATION: NonNullable<Guidance["rule"]> = {
  label: "A majority of the votes cast",
  detail: "Abstentions and blanks are not counted; a tie is lost",
  basis: "Robert's Rules default, if your bylaws adopt it",
};

/** Committee recommendation and quorum guidance: the organization's own rule, else the Robert's Rules default. Never computed from a tally (SPEC §5). */
export function guidanceOf(set: SetSnapshot): Guidance[] {
  const rules = (set.config["committee_rules"] ?? {}) as { recommendation?: Guidance["rule"]; quorum?: Guidance["rule"] };
  return [
    {
      title: "Committee recommendation",
      rule: rules.recommendation ?? RONR_RECOMMENDATION,
      ...(!rules.recommendation && { isDefault: true as const }),
    },
    { title: "Committee quorum", rule: rules.quorum ?? RONR_QUORUM, ...(!rules.quorum && { isDefault: true as const }) },
  ];
}

export type BoundWording =
  | { kind: "unrecorded" }
  | { kind: "unavailable" }
  | {
      kind: "shown";
      blanks: SnapProposal["blanks"];
      docs: Array<{ docId: string; base: string[]; edits: Array<[number, number, string[]]> }>;
    };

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

/** Who recorded a decision, named as its recorder: a bare name at the end of the line read as the proposer's (SPEC §5). Undefined where no name is served. */
export const recordedBy = (by: string | undefined): string | undefined => (by && by !== ANONYMOUS ? `recorded by ${by}` : undefined);

type Printable = Counted & Pick<StatusEntry, "id" | "status" | "date" | "consensus" | "withoutObjection" | "asAmended" | "reconsiders">;
const sameDecision = (a: Printable, b: Printable): boolean => {
  const count = (e: Printable) => {
    const { tally } = countOf(e);
    return tally && tallyWords(tally);
  };
  return (
    a.status === b.status &&
    a.date === b.date &&
    count(a) === count(b) &&
    !a.consensus === !b.consensus &&
    !a.withoutObjection === !b.withoutObjection &&
    !a.asAmended === !b.asAmended
  );
};
/**
 * The entries a report prints from a status history, in its order: a decision that was reopened and then recorded again with the same result,
 * count, manner and date is one decision, printed once as the one that stands (SPEC §18). `standing` is that one's id. History and the full
 * record keep every event. Reopenings stay in the answer: a caller that prints decisions only leaves them out itself.
 */
export function printedDecisions<E extends Printable>(history: readonly E[], standing: string | undefined): E[] {
  const at = history.findIndex((e) => e.id === standing);
  if (at < 0) return [...history];
  const reopened = new Set(history.flatMap((e) => e.reconsiders ?? []));
  const drop = new Set<string>();
  for (let i = at - 1; i >= 0; i--) {
    const e = history[i]!;
    if (e.reconsiders !== undefined) continue;
    if (!reopened.has(e.id) || !sameDecision(e, history[at]!)) break;
    drop.add(e.id);
  }
  // A reopening goes with the decision it reopened.
  return history.filter((e) => !drop.has(e.id) && !(e.reconsiders !== undefined && drop.has(e.reconsiders)));
}
