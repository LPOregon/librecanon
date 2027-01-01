// What became of a closed year (SPEC §19): its outcomes counted, and how the list and a page say one. Pure, and apart from newTerm.ts, which
// only Admin loads.
import { amendedWords, isDecided, mannerText, standingDecision } from "./decision";
import { fmtDate } from "./format";
import { closedAs, closedTaken, closedWith, closeNoteText, NO_OUTCOME } from "./proposalView";
import { ANONYMOUS } from "./redact";
import { cycleProposals } from "./select";
import type { SetSnapshot, SnapProposal, StateEvent } from "./snapshot";

/** The outcome notes offered for a closed proposal (SPEC §19 step 2); the admin may write another. */
export const OUTCOME_NOTES = [
  "Not reached",
  "Adopted as recommended",
  "Adopted with changes",
  "Already in the published text",
  "Failed",
] as const;
/** The longest outcome note (as `withdraw`'s note). */
export const MAX_NOTE = 500;
type Preset = (typeof OUTCOME_NOTES)[number];

/** The offered note this one is, alone or before a detail ("Adopted with changes: eighteen dollars"); undefined for other words. */
const presetOf = (note: string): Preset | undefined =>
  OUTCOME_NOTES.find((n) => note.toLowerCase().startsWith(n.toLowerCase()) && /^\s*(?:$|[.:;,(–—-])/.test(note.slice(n.length)));

const NONE = "no outcome recorded";
type Kind = Preset | "carried" | "other" | "none";

/**
 * How one closed with its cycle ended. Undefined for one that has no outcome of its own to count: folded or taken into its parent, or a
 * minority report on another decision, which is printed with the report and not decided.
 */
function kindOf(set: SetSnapshot, p: SnapProposal): Kind | undefined {
  const end = closedWith(set, p);
  if (!end || closedTaken(set, p)) return undefined;
  const noted = presetOf(end.note);
  // One the meeting decided, and brought back all the same, counts as what the meeting did with it; the link says where it went.
  if (noted !== undefined && noted !== "Not reached") return noted;
  if (end.carried || /(?:^|; )carried forward$/i.test(end.note)) return "carried";
  if (end.note) return noted ?? "other";
  return p.minorityReport && p.minorityReport.for !== p.id ? undefined : "none";
}

function tally(set: SetSnapshot, cycle: string): Map<Kind, number> {
  const counts = new Map<Kind, number>();
  for (const p of cycleProposals(set, cycle)) {
    const kind = kindOf(set, p);
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return counts;
}

const COUNTED: Array<[Kind, string]> = [
  ["Adopted as recommended", "adopted as recommended"],
  ["Adopted with changes", "adopted with changes"],
  ["Already in the published text", "already in the published text"],
  ["Failed", "failed"],
  ["Not reached", "not reached"],
  ["carried", "carried over"],
  ["other", "other"],
  ["none", `with ${NONE}`],
];

/** The heading of a closed cycle's list: "2027, closed · 12 adopted as recommended · 1 failed · 3 with no outcome recorded". */
export function closedHeading(set: SetSnapshot, cycle: string): string {
  const counts = tally(set, cycle);
  return [`${cycle}, closed`, ...COUNTED.flatMap(([kind, words]) => (counts.has(kind) ? [`${counts.get(kind)} ${words}`] : []))].join(
    " · ",
  );
}

/** The newest close on the record: its cycle, and the last event of it. */
export function latestClose(set: SetSnapshot): { cycle: string; event: number } | undefined {
  let last: { cycle: string; event: number } | undefined;
  for (const p of set.proposals)
    for (const e of p.stateHistory)
      if (e.event === "cycle-closed" && Number(e.id) > (last?.event ?? 0)) last = { cycle: p.cycle, event: Number(e.id) };
  return last;
}

/** "The 2027 cycle closed: 14 adopted, 1 failed, 2 carried over.", said once above the text of the new year. */
export function yearClosedLine(set: SetSnapshot, cycle: string): string {
  const counts = tally(set, cycle);
  const sum = (...kinds: Kind[]) => kinds.reduce((n, kind) => n + (counts.get(kind) ?? 0), 0);
  const said = [
    [sum("Adopted as recommended", "Adopted with changes", "Already in the published text"), "adopted"],
    [sum("Failed"), "failed"],
    [sum("carried"), "carried over"],
  ].flatMap(([n, words]) => (n ? [`${n} ${words}`] : []));
  return `The ${cycle} cycle closed${said.length ? `: ${said.join(", ")}` : ""}.`;
}

/** How a closed proposal's row says it ended; what it was carried forward as is a link of its own. "" for one that is not closed. Not asked of a folded one, whose chip says it. */
export function closedRowWords(set: SetSnapshot, p: SnapProposal): string {
  if (p.state !== "closed") return "";
  const closed = "closed with the cycle";
  if (closedTaken(set, p)) return `${closed}: its wording was taken into #${p.parentId}`;
  const end = closedWith(set, p);
  if (end?.note) return closedAs(closed, end.note);
  const kind = kindOf(set, p);
  return kind === "carried" ? closed : `${closed}: ${kind === "none" ? NONE : NO_OUTCOME}`;
}

/**
 * What the chip of a closed proposal says and what stands beside it, in place of the status chip (SPEC §19); null for one that is not closed.
 * `chip`: its outcome, null where the committee never decided it and nothing was noted, which shows no chip, only how it closed.
 * `decision`: where the committee left it, a plain line, never gold.
 */
export function closedChip(set: SetSnapshot, p: SnapProposal): { chip: string | null; decision: string | null } | null {
  if (p.state !== "closed") return null;
  const def = set.config.statuses.find((s) => s.id === p.status);
  const standing = standingDecision(set, p);
  const manner = standing ? mannerText({ ...standing, asAmended: false }, def) : "";
  const amended = standing?.asAmended ? amendedWords(def) : "";
  const decision = isDecided(set, p) ? `Committee: ${def?.label ?? p.status}${amended}${manner && ` · ${manner}`}` : null;
  if (p.folded) return { chip: `Folded into #${p.parentId}`, decision };
  if (closedTaken(set, p)) return { chip: `In #${p.parentId}`, decision };
  const kind = kindOf(set, p);
  const note = closedWith(set, p)?.note ?? "";
  // The admin's own words can be long: the line under the title has them whole.
  const said =
    kind === "carried" ? "Carried over" : kind === "other" ? (note.length > 40 ? "Outcome noted" : note.replace(/\.$/, "")) : kind;
  return { chip: said === undefined || said === "none" ? decision && "No outcome recorded" : said, decision };
}

/** "Carried over from 2027", for the new year's copy of a proposal; `from`: the closed one, as `carriedFrom` finds it. */
export const carriedOverWords = (from: Pick<SnapProposal, "cycle">): string => `Carried over from ${from.cycle}`;

/** What an admin's "Add outcome" or "Correct outcome" is sent against (`POST /api/admin/outcome`): the latest outcome, else the close. */
export function outcomeTarget(set: SetSnapshot, p: SnapProposal): { event: number; label: "Add outcome" | "Correct outcome" } | null {
  const end = closedWith(set, p);
  if (!end) return null;
  const event = end.later ?? p.stateHistory.findLast((e) => e.event === "cycle-closed")!;
  return { event: Number(event.id), label: end.note ? "Correct outcome" : "Add outcome" };
}

/**
 * History's line for an outcome recorded after the close, with what stood before it: "Outcome recorded by Marta Reyes, 3 Jan 2028: was no
 * outcome recorded." The new outcome is the event's own note.
 */
export function outcomeLine(p: SnapProposal, e: StateEvent): string {
  const before = p.stateHistory.filter((x) => (x.id === e.closes || x.closes === e.closes) && Number(x.id) < Number(e.id)).at(-1);
  const was = closeNoteText(before?.note ?? "").replace(/\.$/, "");
  const by = e.by && e.by !== ANONYMOUS ? ` by ${e.by}` : "";
  return `Outcome ${was ? "corrected" : "recorded"}${by}, ${fmtDate(e.date)}: was ${was ? `“${was}”` : NONE}.`;
}
