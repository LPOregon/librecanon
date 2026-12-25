// The meeting (SPEC §5): its agenda and its minutes, read from the record. The browser keeps only where the chair is. Pure.
import { boundWording, isDecided, mannerText, placedInPackage, standingDecision, tallyWords } from "./decision";
import { ownParent } from "./edit/draft";
import { fmtDate } from "./format";
import { heldOver } from "./proposalView";
import type { ConsiderationEntry, SetSnapshot, SnapProposal } from "./snapshot";

/** `since`: the last event before it began; `last`: the decision Undo reaches; `until`: the last event when it ended. */
export type Meeting = { since: number; items: string[]; cur: string | null; last?: number; until?: number };

/** The note that marks a misclick: a decision reopened with it in the same meeting is left out of the minutes. */
export const IN_ERROR = "Recorded in error";

const find = (set: SetSnapshot, id: string) => set.proposals.find((p) => p.id === id);
const defOf = (set: SetSnapshot, id: string) => set.config.statuses.find((s) => s.id === id);

export function lastEvent(set: SetSnapshot): number {
  let last = 0;
  for (const p of set.proposals)
    for (const e of [...p.statusHistory, ...p.considerationHistory, ...p.stateHistory, ...(p.placementHistory ?? [])]) {
      last = Math.max(last, Number(e.id));
      if ("corrections" in e) for (const c of e.corrections ?? []) last = Math.max(last, Number(c.id));
    }
  return last;
}

const against = (set: SetSnapshot, p: SnapProposal): boolean =>
  isDecided(set, p) && !(p.parentId === undefined ? placedInPackage(set, p) : defOf(set, p.status)?.enables_fold === true);

const ancestors = (set: SetSnapshot, p: SnapProposal): SnapProposal[] => {
  const parent = ownParent(set, p);
  return parent ? [parent, ...ancestors(set, parent)] : [];
};

/** Where a proposal first changes the documents, in the set's order; one with no place comes last. */
function place(set: SetSnapshot, p: SnapProposal): [doc: number, line: number] {
  const doc = set.config.documents.findIndex((d) => p.edits[d.id]?.length);
  return doc < 0 ? [Infinity, 0] : [doc, Math.min(...p.edits[set.config.documents[doc]!.id]!.map((e) => e[0]))];
}

/** What a meeting has to decide, in document order, amendments before what they amend. */
export function agendaOf(set: SetSnapshot, today: string): string[] {
  const wanted = new Set<string>();
  for (const p of set.proposals) {
    const above = ancestors(set, p);
    if (p.state !== "open" || isDecided(set, p) || above.some((a) => a.state !== "open" || against(set, a))) continue;
    const held = heldOver(set, p);
    // One with its vote open, or under another amendment, blocks what is above it even while held over.
    if (held && held.to > today && !p.locked && above.length < 2) continue;
    wanted.add(p.id);
    for (const a of above) if (isDecided(set, a)) wanted.add(a.id);
  }
  const walk = (parent: string | undefined): string[] =>
    set.proposals
      .filter((p) => p.parentId === parent)
      .map((p) => ({ p, at: place(set, p) }))
      // Not a subtraction: Infinity - Infinity is NaN.
      .sort(({ p: a, at: x }, { p: b, at: y }) => (x[0] === y[0] ? x[1] - y[1] || a.number - b.number : x[0] < y[0] ? -1 : 1))
      .flatMap(({ p }) => [...walk(p.id), p.id]);
  return walk(undefined).filter((id) => wanted.has(id));
}

/** `items` with what came up since: each before the nearest thing it amends, else at the end. Nothing leaves or moves. */
export function joinItems(set: SetSnapshot, items: string[], today: string): string[] {
  const out = [...items];
  for (const id of agendaOf(set, today)) {
    if (out.includes(id)) continue;
    const above = ancestors(set, find(set, id)!).find((a) => out.includes(a.id));
    out.splice(above ? out.indexOf(above.id) : out.length, 0, id);
  }
  return out;
}

/** Which of its items the meeting still has to settle: not decided, not gone, and not put off past today in this meeting. */
export function leftToDecide(set: SetSnapshot, m: Pick<Meeting, "items" | "since">, today: string): string[] {
  const agenda = new Set(agendaOf(set, today));
  return m.items.filter((id) => {
    const p = find(set, id);
    if (!p || !agenda.has(id) || isDecided(set, p)) return false;
    // A hold from before the meeting is on the agenda only because it blocks what is above it, so it is still to settle.
    return (heldOver(set, p)?.to ?? "") <= today || Number(p.stateHistory.at(-1)!.id) <= m.since;
  });
}

const decidedIn = (set: SetSnapshot, p: SnapProposal, since: number): boolean => {
  const standing = standingDecision(set, p);
  // A folded amendment is closed, and its decision still counts.
  return standing !== null && Number(standing.id) > since;
};

export const decidedSince = (set: SetSnapshot, m: Meeting): number =>
  m.items.filter((id) => ((p) => p && decidedIn(set, p, m.since))(find(set, id))).length;

/** Adopted and not yet part of the wording it amends: what leaving the item folds. */
export function foldPending(set: SetSnapshot, id: string): boolean {
  const p = find(set, id);
  const parent = p && ownParent(set, p);
  return !!parent && p.state === "open" && isDecided(set, p) && !against(set, p) && !isDecided(set, parent) && !parent.minorityReport;
}

/** The decision Undo would reopen: the last one recorded from the bar, while it stands and is not folded in. */
export function undoable(set: SetSnapshot, m: Meeting): { p: SnapProposal; label: string } | null {
  if (m.last === undefined || m.until !== undefined) return null;
  const p = set.proposals.find((x) => x.state === "open" && Number(standingDecision(set, x)?.id) === m.last);
  return p ? { p, label: defOf(set, p.status)?.label ?? p.status } : null;
}

/** The new words of an agreed wording: its lines that neither the wording before it nor the proposal it amends had. */
function agreedText(set: SetSnapshot, p: SnapProposal, e: ConsiderationEntry): string {
  const lines = (w: ReturnType<typeof boundWording>) => (w.kind === "shown" ? w.docs.flatMap((d) => d.edits.flatMap((x) => x[2])) : []);
  const before = new Set(lines(boundWording(set, p, { boundRev: e.fromRev ?? 0, ...(e.fromWording && { wording: e.fromWording }) })));
  for (const edits of Object.values(ownParent(set, p)?.edits ?? {})) for (const x of edits) for (const line of x[2]) before.add(line);
  return lines(boundWording(set, p, e))
    .filter((line) => !before.has(line))
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}

/** What the committee did between the meeting's first and last event, in the order it was recorded. */
export function minutesOf(set: SetSnapshot, m: Meeting): string[] {
  const within = (id: string | undefined) => id !== undefined && Number(id) > m.since && Number(id) <= (m.until ?? Infinity);
  const why = (note: string | undefined) => (note ? ` (${note.trim().replace(/\.$/, "")})` : "");
  const out: Array<{ id: number; text: string }> = [];
  for (const p of set.proposals) {
    const add = (id: string, text: string) => out.push({ id: Number(id), text: `#${p.id} ${p.title}: ${text}` });
    const slips = new Set(
      p.statusHistory.flatMap((e) => (within(e.id) && within(e.reconsiders) && e.note === IN_ERROR ? [e.id, e.reconsiders!] : [])),
    );
    const fold = p.stateHistory.find((e) => e.event === "fold" && within(e.id));
    const decisions = p.statusHistory.filter(
      (e) => within(e.id) && !slips.has(e.id) && e.reconsiders === undefined && defOf(set, e.status)?.decided === true,
    );
    for (const e of decisions) {
      const manner = mannerText(e);
      const folded = fold && e === decisions.at(-1) ? `; folded into #${p.parentId}` : "";
      add(e.id, `${defOf(set, e.status)?.label ?? e.status}${manner ? `, ${manner}` : ""}${folded}`);
    }
    // Adopted before the meeting and folded in it.
    if (fold && !decisions.length) add(fold.id, `folded into #${p.parentId}`);
    for (const e of p.statusHistory)
      if (within(e.id) && e.reconsiders !== undefined && !slips.has(e.id)) add(e.id, `reopened${why(e.note)}`);
    // A result of the meeting shows its corrected count; one from before it is listed for the correction.
    for (const e of p.statusHistory) {
      const fixed = e.corrections?.filter((c) => within(String(c.id))).at(-1);
      if (fixed && !within(e.id)) add(String(fixed.id), `count corrected to ${tallyWords(fixed.tally)}${why(fixed.reason)}`);
    }
    for (const e of p.considerationHistory) {
      if (!within(e.id)) continue;
      if (e.action === "release") add(e.id, `vote closed without a result${why(e.authorization)}`);
      if (e.action !== "agree") continue;
      const text = agreedText(set, p, e);
      add(e.id, `wording agreed${text ? `, ${text}` : ""}`);
    }
    // A hold stands until a later one, a decision or a change of state.
    const hold = p.stateHistory.filter((e) => Number(e.id) <= (m.until ?? Infinity)).at(-1);
    if (hold?.event === "held-over" && within(hold.id) && !decisions.some((e) => Number(e.id) > Number(hold.id)))
      add(hold.id, `held over until ${fmtDate(hold.to ?? "")}${why(hold.note)}`);
  }
  return out.sort((a, b) => a.id - b.id).map((x) => x.text);
}

const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

function parse(raw: string | null): Partial<Meeting> | null {
  try {
    return JSON.parse(raw ?? "null") as Partial<Meeting> | null;
  } catch {
    return null;
  }
}

/** It began after this record's last event: the page is behind, or the record was replaced by an older one. */
export const isAhead = (raw: string | null, set: SetSnapshot): boolean => Number(parse(raw)?.since) > lastEvent(set);

/** The meeting this browser kept, or null when it is not one, not this reader's to run, or ahead of the record. */
export function readMeeting(raw: string | null, set: SetSnapshot, role: string | undefined): Meeting | null {
  const m = role === "chair" ? parse(raw) : null;
  if (!m || typeof m !== "object" || !isId(m.since) || m.since > lastEvent(set)) return null;
  if (!Array.isArray(m.items) || !m.items.every((id) => typeof id === "string")) return null;
  const items = [...new Set(m.items)].filter((id) => find(set, id));
  const cur = typeof m.cur === "string" && items.includes(m.cur) ? m.cur : null;
  return { since: m.since, items, cur, ...(isId(m.last) && { last: m.last }), ...(isId(m.until) && { until: m.until }) };
}
