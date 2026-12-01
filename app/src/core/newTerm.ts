// Closing a cycle in Admin › New term (SPEC.md §11, §19; #15): which proposals are still open, where each stood, what to suggest for it,
// the origin a carried proposal gets, and the handover for the incoming committee. Pure: no Svelte, no app state.
import { mannerText, placementOf, standingDecision } from "./decision";
import { inline } from "./interim";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type Outcome = { kind: "carry"; ratifyStatus?: string } | { kind: "close" };
export type Group = "recommended" | "reserve" | "cut" | "held" | "amendment";
export type Row = { number: number; id: string; title: string; status: string; /** The standing decision in words, or the status and "undecided". */ decision: string; behind?: "rebased" | "conflict" | "empty"; group: Group; suggested: Outcome; reason?: string };
export type Chosen = { outcome: Outcome; note: string };

/** The outcome notes offered for each closed or carried row (SPEC §19 step 2); the admin may write another. */
export const OUTCOME_NOTES = ["Not reached", "Adopted at convention", "Already in the published text", "Failed"] as const;
/** The longest outcome note (as `withdraw`'s note). */
export const MAX_NOTE = 500;

const statusOf = (set: SetSnapshot, id: string) => set.config.statuses.find((s) => s.id === id);

/** The standing decision in words ("Recommended · 7–2–0 · 2026-05-01"), or the status and "undecided". */
function decisionText(set: SetSnapshot, p: SnapProposal): string {
  const label = statusOf(set, p.status)?.label ?? p.status;
  const d = standingDecision(set, p);
  return d ? [label, mannerText(d), d.date].filter(Boolean).join(" · ") : `${label} (undecided)`;
}

/**
 * Every open filed proposal of the set, whatever its cycle label (an admin can rename the cycle in Committee settings mid-cycle), top-level ones
 * first, each list by number. An amendment is never suggested for carrying (its wording is relative to an old parent revision); a top-level one
 * is when its status carries forward and its change is not already in the text.
 */
export function closeRows(set: SetSnapshot): Row[] {
  const open = set.proposals.filter((p) => p.state === "open").sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId) || a.number - b.number);
  return open.map((p) => {
    const placed = placementOf(set, p);
    const group: Group = p.parentId ? "amendment" : !placed ? "held" : placed.placement === "primary" ? "recommended" : placed.placement;
    const carry = !p.parentId && statusOf(set, p.status)?.carry_forward === true && p.behind?.result !== "empty";
    const reason = group === "cut" ? (placed?.vote?.note ?? placed?.vote?.question) : undefined;
    return { number: p.number, id: p.id, title: p.title, status: p.status, decision: decisionText(set, p), ...(p.behind && { behind: p.behind.result }), group, suggested: carry ? { kind: "carry" } : { kind: "close" }, ...(reason && { reason }) };
  });
}

/** The statuses a passed-first item can be carried to (SPEC §19, R5): decided and in the package, for proposals. */
export const ratifyStatuses = (set: SetSnapshot) => set.config.statuses.filter((s) => s.decided && s.in_package && s.applies_to.includes("proposal"));

/** A carried proposal's origin (R3, R5): where it came from, the cycle that passed it first when it did, and the outcome noted for it. */
export function originText(old: Pick<SnapProposal, "number" | "id" | "cycle" | "reportNumber">, passedFirst: string | undefined, note?: string): string {
  return `Carried forward from #${old.number} (${old.id}), ${old.cycle}${old.reportNumber ? `, report ${old.reportNumber}` : ""}${passedFirst ? `, passed-first ${passedFirst}` : ""}${note ? `: ${note}` : ""}`;
}

/** The note on the old proposal's `cycle-closed` event: the outcome chosen, and for a carried one, what it was carried as. */
export const closeNote = (note: string, carriedAs?: number): string | null =>
  carriedAs === undefined ? note || null : note ? `${note}; carried forward as #${carriedAs}` : `Carried forward as #${carriedAs}`;

/** Where each row stood, in the order the close list and the handover show them. */
export const GROUPS: Array<[Group, string]> = [
  ["recommended", "Recommended"],
  ["reserve", "If time permits"],
  ["cut", "Removed from the report"],
  ["held", "Held or undecided"],
  ["amendment", "Amendments"],
];

/**
 * The incoming committee's handover (2026-11-24 acceptance): every proposal the cycle closed, by where it stood (main report, if time permits,
 * removed, held or undecided, amendments), each with its standing decision, the recorded reason and the outcome noted, then what was carried
 * forward as which new proposal. All snapshot prose is escaped.
 */
export function handoverMarkdown(set: SetSnapshot, rows: Row[], outcomes: Map<number, Chosen>, carried: Array<{ from: number; number: number; id: string }> = []): string {
  const line = (r: Row): string => {
    const chosen = outcomes.get(r.number);
    const parts = [`#${r.number} (${inline(r.id)}) ${inline(r.title)}`, inline(r.decision)];
    if (r.reason) parts.push(`Reason: ${inline(r.reason)}`);
    if (chosen?.note) parts.push(`Outcome: ${inline(chosen.note)}`);
    if (chosen?.outcome.kind === "carry") parts.push(chosen.outcome.ratifyStatus ? "Carried forward to ratify" : "Carried forward");
    return `- ${parts.join(" — ")}`;
  };
  const out = [`# Handover: ${inline(set.config.name)}, cycle ${inline(set.config.cycle)}`, ""];
  for (const [group, heading] of GROUPS) {
    const list = rows.filter((r) => r.group === group);
    if (list.length) out.push(`## ${heading}`, "", ...list.map(line), "");
  }
  if (carried.length) {
    out.push("## Carried forward as", "");
    for (const c of carried) out.push(`- #${c.from} (${inline(rows.find((r) => r.number === c.from)?.id ?? "")}) → #${c.number} (${inline(c.id)})`);
    out.push("");
  }
  return out.join("\n");
}
