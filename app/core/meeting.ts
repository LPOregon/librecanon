// The meeting (SPEC §5): its agenda and its minutes, read from the record. The browser keeps only where the chair is. Pure.
import { boundWording, isDecided, mannerText, placedInPackage, standingDecision, tallyWords } from "./decision";
import { applyEdits, ownParent } from "./edit/draft";
import { fmtDate } from "./format";
import { ruleFor, waitingForSigners } from "./minority";
import { plainLine } from "./outline";
import { wentWith } from "./proposalActivity";
import { foldBlock, heldOver, newestEvent, standingState, takenInto } from "./proposalView";
import { plainBlanks } from "./redline";
import type { ConsiderationEntry, SetSnapshot, SnapProposal, Snapshot, StatusEntry } from "./snapshot";

/** `since`: the last event before it began; `day`: the date it was started; `last`: the decision Undo reaches; `until`: the last event when it ended. */
export type Meeting = { since: number; items: string[]; cur: string | null; day?: string; last?: number; until?: number };

/** The note that marks a misclick: an item whose only change was a result recorded in this meeting and taken back with it has no line. */
export const IN_ERROR = "Recorded in error";

const find = (set: SetSnapshot, id: string) => set.proposals.find((p) => p.id === id);
const defOf = (set: SetSnapshot, id: string) => set.config.statuses.find((s) => s.id === id);

export const lastEvent = (set: SetSnapshot): number => newestEvent(set);

const against = (set: SetSnapshot, p: SnapProposal): boolean =>
  isDecided(set, p) && !(p.parentId === undefined ? placedInPackage(set, p) : defOf(set, p.status)?.enables_fold === true);

const ancestors = (set: SetSnapshot, p: SnapProposal): SnapProposal[] => {
  const parent = ownParent(set, p);
  return parent ? [parent, ...ancestors(set, parent)] : [];
};

/** Still for the committee to decide: open, undecided, not under something closed or decided against, and not (vote unopened) already in the text it changes. */
export const toDecide = (set: SetSnapshot, p: SnapProposal): boolean =>
  p.state === "open" &&
  !isDecided(set, p) &&
  (p.locked || (p.behind?.result !== "empty" && !takenInto(set, p))) &&
  !ancestors(set, p).some((a) => a.state !== "open" || against(set, a));

/** A minority report short of signers is not yet one, so it is not put to a decision (SPEC §5); one already being voted on stays. */
export function shortOfSigners(set: SetSnapshot, snap?: Snapshot): (p: SnapProposal) => boolean {
  const unsigned = new Set(snap ? waitingForSigners(snap, set).map((w) => w.p.id) : []);
  return (p) => !p.locked && unsigned.has(p.id);
}

/** Whether the set lets minority reports stand; without the instance's rule to hand, it does. */
export const reportsAllowed = (set: SetSnapshot, snap?: Snapshot): boolean => !snap || ruleFor(snap, set).allowed;

/**
 * A minority report on another decision is its signers' and not for the committee to decide, unless its vote is already open. In a set that
 * bars minority reports it is an ordinary proposal.
 */
export const notForDecision = (set: SetSnapshot, snap?: Snapshot) => {
  const allowed = reportsAllowed(set, snap);
  return (p: SnapProposal) => allowed && !p.parentId && !p.locked && p.minorityReport !== undefined && p.minorityReport.for !== p.id;
};

/** Where a proposal first changes the documents, in the set's order; one with no place comes last. */
function place(set: SetSnapshot, p: SnapProposal): [doc: number, line: number] {
  const doc = set.config.documents.findIndex((d) => p.edits[d.id]?.length);
  return doc < 0 ? [Infinity, 0] : [doc, Math.min(...p.edits[set.config.documents[doc]!.id]!.map((e) => e[0]))];
}

/** What a meeting has to decide: the top-level items the chair put in report order first, the rest in document order, amendments before what they amend. */
export function agendaOf(set: SetSnapshot, today: string, snap?: Snapshot): string[] {
  const unsigned = shortOfSigners(set, snap);
  const signers = notForDecision(set, snap);
  const wanted = new Set<string>();
  for (const p of set.proposals) {
    if (!toDecide(set, p) || unsigned(p) || signers(p)) continue;
    const above = ancestors(set, p);
    const held = heldOver(set, p);
    // One with its vote open, or under another amendment, blocks what is above it even while held over.
    if (held && held.to > today && !p.locked && above.length < 2) continue;
    wanted.add(p.id);
    for (const a of above) if (isDecided(set, a)) wanted.add(a.id);
  }
  const listed = Array.isArray(set.config["report_order"]) ? (set.config["report_order"] as string[]) : [];
  // Only a top-level item has a place in the report order; two without one stay as the text has them.
  const rank = (p: SnapProposal) => {
    const i = p.parentId === undefined ? listed.indexOf(p.id) : -1;
    return i < 0 ? listed.length : i;
  };
  const walk = (parent: string | undefined): string[] =>
    set.proposals
      .filter((p) => p.parentId === parent)
      .map((p) => ({ p, at: place(set, p) }))
      // Not a subtraction: Infinity - Infinity is NaN.
      .sort(
        ({ p: a, at: x }, { p: b, at: y }) =>
          rank(a) - rank(b) || (x[0] === y[0] ? x[1] - y[1] || a.number - b.number : x[0] < y[0] ? -1 : 1),
      )
      .flatMap(({ p }) => [...walk(p.id), p.id]);
  return walk(undefined).filter((id) => wanted.has(id));
}

/** `items` with `id` among them: before the nearest thing it amends, else at the end. Nothing leaves or moves. */
export function withItem(set: SetSnapshot, items: string[], id: string): string[] {
  if (items.includes(id)) return items;
  const above = ancestors(set, find(set, id)!).find((a) => items.includes(a.id));
  return items.toSpliced(above ? items.indexOf(above.id) : items.length, 0, id);
}

/** `items` with what came up since. */
export const joinItems = (set: SetSnapshot, items: string[], today: string, snap?: Snapshot): string[] =>
  agendaOf(set, today, snap).reduce((out, id) => withItem(set, out, id), items);

/** Which of its items the meeting still has to settle: not decided, not gone, and not put off past today in this meeting. */
export function leftToDecide(set: SetSnapshot, m: Pick<Meeting, "items" | "since">, today: string, snap?: Snapshot): string[] {
  const agenda = new Set(agendaOf(set, today, snap));
  return m.items.filter((id) => {
    const p = find(set, id);
    if (!p || !agenda.has(id) || isDecided(set, p)) return false;
    // A hold from before the meeting is on the agenda only because it blocks what is above it, so it is still to settle.
    return (heldOver(set, p)?.to ?? "") <= today || Number(standingState(p).at(-1)!.id) <= m.since;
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
  if (!parent || p.state !== "open" || !isDecided(set, p) || against(set, p)) return false;
  return !isDecided(set, parent) && !parent.minorityReport && !foldBlock(set, p);
}

/**
 * What Undo would take back: the last decision or hold-over recorded from the bar. A decision must stand, not be folded in, and have no hold
 * or agreed wording after it; a hold (`hold`, its event id) must stand with no hold, decision or agreed wording recorded after it.
 */
export function undoable(set: SetSnapshot, m: Meeting): { p: SnapProposal; label: string; hold?: string } | null {
  if (m.last === undefined || m.until !== undefined) return null;
  const later = (e: { id: string }) => Number(e.id) > m.last!;
  const newer = set.proposals.some(
    (x) =>
      x.stateHistory.some((e) => e.event === "held-over" && later(e)) ||
      x.considerationHistory.some((e) => e.action === "agree" && later(e)),
  );
  if (newer) return null;
  const p = set.proposals.find((x) => x.state === "open" && Number(standingDecision(set, x)?.id) === m.last);
  if (p) return { p, label: defOf(set, p.status)?.label ?? p.status };
  const held = set.proposals.find((x) => {
    const e = standingState(x).at(-1);
    return x.state === "open" && !isDecided(set, x) && e?.event === "held-over" && Number(e.id) === m.last;
  });
  if (!held || set.proposals.some((x) => x.statusHistory.some(later))) return null;
  return { p: held, label: "held over", hold: String(m.last) };
}

/** The lines of `a` that `b` does not have as often: a second copy of a sentence counts. */
function beyond(a: string[], b: string[]): string[] {
  const left = [...b];
  return a.filter((l) => {
    const i = left.indexOf(l);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
}

/** What the agreements from `first` to `last` changed, in whole sentences: the ones the last has that the wording before the first did not, and the other way round. Null where a wording cannot be shown. */
function agreedText(set: SetSnapshot, p: SnapProposal, first: ConsiderationEntry, last: ConsiderationEntry): string | null {
  const was = boundWording(set, p, { boundRev: first.fromRev ?? 0, ...(first.fromWording && { wording: first.fromWording }) });
  const now = boundWording(set, p, last);
  if (was.kind !== "shown" || now.kind !== "shown") return null;
  const text = (w: typeof now, docId: string, base: string[]) =>
    applyEdits(base.join("\n"), w.docs.find((d) => d.docId === docId)?.edits ?? [])
      .split("\n")
      .map((l) => plainLine(l).trim())
      .filter(Boolean);
  const added: string[] = [];
  const struck: string[] = [];
  for (const { docId, base } of new Map([...was.docs, ...now.docs].map((d) => [d.docId, d])).values()) {
    const [before, after] = [text(was, docId, was.docs.find((d) => d.docId === docId)?.base ?? base), text(now, docId, base)];
    added.push(...beyond(after, before));
    struck.push(...beyond(before, after));
  }
  const quoted = (lines: string[], w: typeof now) => `“${lines.map((l) => plainBlanks(l, () => undefined, w.blanks)).join(" ")}”`;
  if (added.length && struck.length) return `, now ${quoted(added, now)}; was ${quoted(struck, was)}`;
  return added.length ? `, adds ${quoted(added, now)}` : struck.length ? `, strikes ${quoted(struck, was)}` : "";
}

/** An event of the meeting: after it began, and no later than it ended. */
const inMeeting = (m: Meeting, id: string | undefined): boolean =>
  id !== undefined && Number(id) > m.since && Number(id) <= (m.until ?? Infinity);

/** Results recorded on the meeting's day outside it, and still standing: not in the list, so the page says how many. */
export function outsideOn(set: SetSnapshot, m: Meeting): number {
  return set.proposals.reduce((n, p) => {
    const undone = new Set(p.statusHistory.map((e) => e.reconsiders));
    const outside = p.statusHistory.filter(
      (e) =>
        e.date === m.day &&
        !inMeeting(m, e.id) &&
        e.reconsiders === undefined &&
        !undone.has(e.id) &&
        defOf(set, e.status)?.decided === true,
    );
    return n + (m.day ? outside.length : 0);
  }, 0);
}

/** One line per item the meeting acted on, its parts in the order they happened, so it ends on what stands. In the order the results were recorded. */
export function minutesOf(set: SetSnapshot, m: Meeting): string[] {
  const within = (id: string | undefined) => inMeeting(m, id);
  const why = (note: string | undefined) => (note ? ` (${note.trim().replace(/\.$/, "")})` : "");
  const out: Array<{ id: number; text: string }> = [];
  /** The withdrawal of the meeting that still stands on `p`. */
  const gone = (p: SnapProposal) => {
    const last = p.stateHistory.filter((e) => (e.event === "withdraw" || e.event === "restore") && within(e.id)).at(-1);
    return last?.event === "withdraw" ? last : undefined;
  };
  // An amendment that went with its parent is counted on the parent's line, the nearest one that has a line of its own.
  const withParent = (p: SnapProposal) => wentWith(gone(p)) !== undefined;
  const counted = new Map<string, number>();
  const along = new Set<string>();
  for (const p of set.proposals) {
    if (!withParent(p)) continue;
    let up = ownParent(set, p);
    while (up && withParent(up)) up = ownParent(set, up);
    if (!up || !gone(up)) continue;
    along.add(p.id);
    counted.set(up.id, (counted.get(up.id) ?? 0) + 1);
  }
  for (const p of set.proposals) {
    const stands: Array<{ id: number; text: string }> = [];
    const past: Array<{ id: number; text: string }> = [];
    const add = (id: string, text: string) => stands.push({ id: Number(id), text });
    const result = (e: StatusEntry) => {
      const manner = mannerText(e, defOf(set, e.status));
      return `${defOf(set, e.status)?.label ?? e.status}${manner ? `, ${manner}` : ""}`;
    };
    const undone = new Set(p.statusHistory.flatMap((e) => (within(e.id) && e.reconsiders !== undefined ? [e.reconsiders] : [])));
    const fold = p.stateHistory.find((e) => e.event === "fold" && within(e.id));
    const decisions = p.statusHistory.filter(
      (e) => within(e.id) && !undone.has(e.id) && e.reconsiders === undefined && defOf(set, e.status)?.decided === true,
    );
    for (const e of decisions) add(e.id, `${result(e)}${fold && e === decisions.at(-1) ? `; folded into #${p.parentId}` : ""}`);
    // Adopted before the meeting and folded in it.
    if (fold && !decisions.length) add(fold.id, `folded into #${p.parentId}`);
    // A reopening of a result of this meeting says what that result was; a misclick put right is no more than that note.
    let misclicksOnly = true;
    for (const e of p.statusHistory) {
      if (!within(e.id) || e.reconsiders === undefined) continue;
      const was = p.statusHistory.find((x) => x.id === e.reconsiders);
      const here = within(e.reconsiders);
      if (!here || e.note !== IN_ERROR) misclicksOnly = false;
      // One from an earlier meeting is named as that, so it does not read as coming after what stands.
      const before = was ? `was ${result(was)}, ${here ? "" : "at an earlier meeting, "}` : "";
      past.push({ id: Number(e.id), text: `${before}reopened${why(e.note)}` });
    }
    // A result of the meeting shows its corrected count; one from before it is listed for the correction.
    for (const e of p.statusHistory) {
      const fixed = e.corrections?.filter((c) => within(String(c.id))).at(-1);
      if (fixed && !within(e.id)) add(String(fixed.id), `count corrected to ${tallyWords(fixed.tally)}${why(fixed.reason)}`);
    }
    for (const e of p.considerationHistory) {
      if (!within(e.id)) continue;
      if (e.action === "release") add(e.id, `vote closed without a result${why(e.authorization)}`);
    }
    // Agreed more than once in the meeting is one change: the wording before the first against the one after the last.
    const agreed = p.considerationHistory.filter((e) => e.action === "agree" && within(e.id)).sort((a, b) => Number(a.id) - Number(b.id));
    if (agreed.length) {
      const last = agreed.at(-1)!;
      const change = agreedText(set, p, agreed[0]!, last);
      add(last.id, `wording agreed${change || (change === "" && agreed.length > 1 ? ", unchanged in the end" : "")}`);
    }
    // A hold stands until a later one, a decision or a change of state.
    const hold = standingState(p)
      .filter((e) => Number(e.id) <= (m.until ?? Infinity))
      .at(-1);
    // Opening the vote later lifts it, as a later decision does.
    const later = [...decisions, ...p.considerationHistory.filter((e) => e.action === "begin" && within(e.id))];
    if (hold?.event === "held-over" && within(hold.id) && !later.some((e) => Number(e.id) > Number(hold.id)))
      add(hold.id, `held over until ${fmtDate(hold.to ?? "")}${why(hold.note)}`);
    const withdrawn = gone(p);
    if (withdrawn && !along.has(p.id)) {
      const n = counted.get(p.id);
      const rest = n ? `, with ${n} ${n === 1 ? "amendment" : "amendments"}` : "";
      // The Worker's own note on an amendment whose parent has no line here says nothing a reader needs.
      add(withdrawn.id, `withdrawn${rest}${withParent(p) ? "" : why(withdrawn.note)}`);
    }
    if (!stands.length && misclicksOnly) continue;
    const parts = [...stands, ...past].sort((a, b) => a.id - b.id).map((x) => x.text);
    // Placed among the lines by the newest thing that stands.
    out.push({ id: Math.max(...(stands.length ? stands : past).map((x) => x.id)), text: `#${p.id} ${p.title}: ${parts.join("; ")}` });
  }
  return out.sort((a, b) => a.id - b.id).map((x) => x.text);
}

/** `minutesOf` as it is copied out, headed with the day the meeting was started: a result may be dated back, and a meeting may pass midnight. */
export function minutesText(set: SetSnapshot, m: Meeting): string {
  return [`For the minutes${m.day ? `, ${fmtDate(m.day)}` : ""}`, ...minutesOf(set, m)].join("\n");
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
  const day = typeof m.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.day) ? m.day : undefined;
  return {
    since: m.since,
    items,
    cur,
    ...(day && { day }),
    ...(isId(m.last) && { last: m.last }),
    ...(isId(m.until) && { until: m.until }),
  };
}
