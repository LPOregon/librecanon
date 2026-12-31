// Closing a cycle in Admin › New term (SPEC.md §11; §19): which proposals are still open, where each stood, what to suggest for it,
// the origin a carried proposal gets, and the handover for the incoming committee. Pure: no Svelte, no app state.
import { mannerText, placementOf, standingDecision } from "./decision";
import { cycleSlug } from "./admin";
import { editionOutput, type EditionView } from "./editionOutput";
import { isNoChange } from "./minority";
import { applyEdits, ownParent } from "./edit/draft";
import { parentIncludes, recommendedInText, unreadWording, shownCarried, STATE_WORDS } from "./proposalView";
import { standingOf } from "./report";
import { decidedAgainst } from "./select";
import { sha256Hex } from "./hash";
import { fmtDate } from "./format";
import { block, inline, passageText } from "./interim";
import { editsOf } from "./merge/difflib";
import { rebase, splitlines } from "./merge/merge";
import { storeZipBlobs } from "./zip";
import { encodeBackup, readBackup, type BackupTable } from "./backupFile";
import { blobOf, type BackupDownload } from "./backupTransfer";
import type { EditionDoc, SetSnapshot, SnapProposal, Snapshot } from "./snapshot";

type Outcome = { kind: "carry"; ratifyStatus?: string } | { kind: "close" };
export type Group = "recommended" | "reserve" | "cut" | "declined" | "held" | "minority" | "amendment";
export type Row = {
  number: number;
  id: string;
  title: string;
  status: string;
  /** The standing decision in words, or the status and "undecided". */ decision: string;
  behind?: "rebased" | "conflict" | "empty";
  group: Group;
  /** Recommended, but the adopted text does not hold its wording. */ differs?: true;
  /** Recommended, but its wording cannot be read here, so nothing was compared. */ unread?: true;
  suggested: Outcome;
  /** Suggested for carrying because Committee settings say its status, named here, carries forward. */ carries?: string;
  /** An amendment whose wording its parent took in: the outcome noted for it unless the admin writes another. */ taken?: string;
  reason?: string;
};
/** `corrected`: the day an admin added or put right the outcome after the close. */
export type Chosen = { outcome: Outcome; note: string; corrected?: string };

/** The outcome notes offered for each closed or carried row (SPEC §19 step 2); the admin may write another. */
export const OUTCOME_NOTES = [
  "Not reached",
  "Adopted as recommended",
  "Adopted with changes",
  "Already in the published text",
  "Failed",
] as const;
/** The longest outcome note (as `withdraw`'s note). */
export const MAX_NOTE = 500;

const statusOf = (set: SetSnapshot, id: string) => set.config.statuses.find((s) => s.id === id);

/** The standing decision in words ("Recommended · 7 yes, 2 no, 0 abstain · 1 May 2026"), or the status and "undecided". */
function decisionText(set: SetSnapshot, p: SnapProposal): string {
  const label = statusOf(set, p.status)?.label ?? p.status;
  const d = standingDecision(set, p);
  return d
    ? [label, mannerText(d, statusOf(set, d.status)), d.date && fmtDate(d.date)].filter(Boolean).join(" · ")
    : `${label} (undecided)`;
}

/** The note of an amendment whose wording is in the proposal it amends (SPEC §19). */
const takenNote = (parent: string): string => `Its wording was taken into #${parent}.`;

/**
 * The parent whose wording holds everything this amendment changes. The text imported before the close may have moved both off what they were
 * written on: where neither fits it any more, each is read on its own earlier text.
 */
function takenInto(set: SetSnapshot, p: SnapProposal): string | undefined {
  const parent = ownParent(set, p);
  if (!parent) return undefined;
  if (p.behind?.result === "empty") return parent.id;
  if (p.behind?.result !== "conflict") return parentIncludes(set, p);
  const above = parent.behind?.written;
  const mine = Object.entries(p.behind.written ?? {});
  const held = mine.every(([doc, w]) => {
    const theirs = above?.[doc];
    return (
      theirs &&
      rebase(splitlines(w.base), splitlines(applyEdits(theirs.base, theirs.edits)), splitlines(applyEdits(w.base, w.edits))).result ===
        "empty"
    );
  });
  return mine.length > 0 && held ? parent.id : undefined;
}

/**
 * Every open filed proposal of the set, whatever its cycle label (an admin can rename the cycle in Committee settings mid-cycle), top-level ones
 * first, each list by number. An amendment is never suggested for carrying (its wording is relative to an old parent revision); a top-level one
 * is when the committee never decided it (unfinished business) or its status carries forward, and its change is not already in the text.
 * `snap` gives the instance's rule for minority reports: a signed one on another decision is printed with the report, not decided.
 */
export function closeRows(set: SetSnapshot, snap?: Snapshot): Row[] {
  const signed = new Set(standingOf(set, undefined, snap).minority.filter((p) => p.minorityReport?.for !== p.id && !p.locked));
  const open = set.proposals
    .filter((p) => p.state === "open")
    .sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId) || a.number - b.number);
  return open.map((p) => {
    const placed = placementOf(set, p);
    const group: Group = p.parentId
      ? "amendment"
      : signed.has(p)
        ? "minority"
        : placed
          ? placed.placement === "primary"
            ? "recommended"
            : placed.placement
          : decidedAgainst(set, p)
            ? "declined"
            : "held";
    const status = statusOf(set, p.status);
    const carry =
      !p.parentId && (status?.decided !== true || status.carry_forward === true) && p.behind?.result !== "empty" && !isNoChange(p);
    const taken = takenInto(set, p);
    const reason = group === "cut" ? (placed?.vote?.note ?? placed?.vote?.question) : undefined;
    return {
      number: p.number,
      id: p.id,
      title: p.title,
      status: p.status,
      decision: group === "minority" ? "Printed with the report" : decisionText(set, p),
      ...(p.behind && { behind: p.behind.result }),
      group,
      ...(group === "recommended" &&
        (unreadWording(set, p) ? { unread: true as const } : !recommendedInText(set, p) && { differs: true as const })),
      suggested: carry ? { kind: "carry" } : { kind: "close" },
      ...(carry && status?.carry_forward === true && { carries: status.label }),
      ...(taken !== undefined && { taken: takenNote(taken) }),
      ...(reason && { reason }),
    };
  });
}

/** The statuses a passed-first item can be carried to (SPEC §19, R5): decided and in the package, for proposals. */
export const ratifyStatuses = (set: SetSnapshot) =>
  set.config.statuses.filter((s) => s.decided && s.in_package && s.applies_to.includes("proposal"));

/** A carried proposal's origin (R3, R5): where it came from, the cycle that passed it first when it did, the outcome noted for it, and why it was last held over (`held`). */
export function originText(
  old: Pick<SnapProposal, "number" | "id" | "cycle" | "reportNumber">,
  passedFirst: string | undefined,
  note?: string,
  held?: string,
): string {
  const from = `Carried forward from #${old.number} (${old.id}), ${old.cycle}${old.reportNumber ? `, report ${old.reportNumber}` : ""}${passedFirst ? `, passed-first ${passedFirst}` : ""}${note ? `: ${note}` : ""}`;
  return held ? `${from}${note ? (/[.!?]$/.test(note) ? " " : ". ") : ": "}${HELD}${held}”` : from;
}
const HELD = "Held over with the reason “";

/** Whether a stored origin is `origin` (`originText` without a hold), or that with the reason of a hold-over after it. */
export const isOrigin = (stored: unknown, origin: string): boolean =>
  stored === origin || (typeof stored === "string" && [": ", ". ", " "].some((join) => stored.startsWith(origin + join + HELD)));

/** The note on the old proposal's `cycle-closed` event: the outcome chosen, and for a carried one, what it was carried as. */
export const closeNote = (note: string, carriedAs?: number | string): string | null =>
  carriedAs === undefined ? note || null : note ? `${note}; carried forward as #${carriedAs}` : `Carried forward as #${carriedAs}`;

/** Where each row stood, in the order the close list and the handover show them. */
export const GROUPS: Array<[Group, string]> = [
  ["recommended", "Recommended"],
  ["reserve", "If time permits"],
  ["cut", "Removed from the report"],
  ["declined", "Not recommended"],
  ["held", "Held or undecided"],
  ["minority", "Minority reports"],
  ["amendment", "Amendments"],
];

/**
 * "Mark every recommended proposal": the numbers it marks adopted and the line that says so. A row set to Carry, or whose wording the adopted
 * text does not hold, was not adopted as written, and a row with a note keeps it.
 */
export function markRecommended(
  rows: Pick<Row, "number" | "group" | "differs" | "unread" | "taken">[],
  choice: Record<number, { outcome: string; note: string }>,
) {
  const mark: number[] = [];
  const left = new Map<string, number>();
  for (const { number, group, differs, unread, taken } of rows) {
    const x = choice[number];
    // An amendment its parent took in arrives with its outcome: nothing about it is left over.
    if (!x || (taken && x.note.trim())) continue;
    let why: string;
    if (group === "reserve") why = "marked if time permits";
    else if (group === "cut") why = "removed from the report";
    else if (group === "declined") why = "not recommended";
    else if (group === "held") why = "held or undecided";
    else if (group === "minority") why = "printed with the report";
    else if (group === "amendment") why = "in Amendments";
    else if (x.outcome === "carry") why = "set to Carry";
    else if (x.note.trim()) why = "with a note already";
    else if (differs) why = "with wording the adopted text differs from";
    else if (unread) why = "with wording that cannot be read";
    else {
      mark.push(number);
      continue;
    }
    left.set(why, (left.get(why) ?? 0) + 1);
  }
  const rest = [...left].map(([why, n]) => `${n} ${why}`).join(", ");
  return { mark, said: `Marked ${mark.length}.${rest && ` Left as they were: ${rest}.`}` };
}

/** What the close form holds for a row: `given` is what it was filled with. */
export type RowChoice = { outcome: "carry" | "close"; note: string; given: { outcome: "carry" | "close"; note: string } };

/** A row's choice as the list opens it, or, once the record moved (the import), as it now would, where the admin has not chosen otherwise. */
export function rowChoice(row: Pick<Row, "suggested" | "taken">, was?: RowChoice): RowChoice {
  const given = { outcome: row.suggested.kind, note: row.taken ?? "" };
  return {
    outcome: was && was.outcome !== was.given.outcome ? was.outcome : given.outcome,
    note: was && was.note !== was.given.note ? was.note : given.note,
    given,
  };
}

/** What the confirmation says before a close: how many close, which are carried, and the rows left with no outcome ("" when there are none). */
export function closeWords(
  rows: Pick<Row, "number" | "id" | "group">[],
  choice: Record<number, { outcome: string; note: string }>,
  cycle: string,
): { close: string; missing: string } {
  const count = (n: number) => `${n} proposal${n === 1 ? "" : "s"}`;
  const names = (list: Pick<Row, "id">[]) => list.map((r) => `#${r.id}`).join(", ");
  const carried = (r: Pick<Row, "number" | "group">) => r.group !== "amendment" && choice[r.number]?.outcome === "carry";
  const carry = rows.filter(carried);
  const missing = rows.filter((r) => !carried(r) && r.group !== "minority" && !choice[r.number]?.note.trim());
  return {
    close: rows.length
      ? `Close ${count(rows.length)}${carry.length ? ` and carry ${carry.length} into ${cycle}: ${names(carry)}` : ""}.`
      : "",
    missing: missing.length ? `${count(missing.length)} ${missing.length === 1 ? "has" : "have"} no outcome: ${names(missing)}.` : "",
  };
}

/** The outcome in words, with the day it was put right when that was after the close. */
const outcomeWords = ({ note, corrected }: Chosen): string =>
  corrected ? `${note.replace(/\.$/, "")}, outcome corrected ${fmtDate(corrected)}` : note;

/**
 * The incoming committee's handover (2026-11-24 acceptance): every proposal the cycle closed, by where it stood (main report, if time permits,
 * removed, not recommended, held or undecided, minority reports, amendments), each with its standing decision, the recorded reason and the outcome noted, then what was carried
 * forward as which new proposal. All snapshot prose is escaped.
 */
export function handoverMarkdown(
  set: { config: Pick<SetSnapshot["config"], "name" | "cycle"> },
  rows: Row[],
  outcomes: Map<number, Chosen>,
  carried: Array<{ from: number; number: number; id: string }> = [],
): string {
  const line = (r: Row): string => {
    const chosen = outcomes.get(r.number);
    const parts = [`#${r.number} (${inline(r.id)}) ${inline(r.title)}`, inline(r.decision)];
    if (r.reason) parts.push(`Reason: ${inline(r.reason)}`);
    if (chosen?.note) parts.push(`Outcome: ${inline(outcomeWords(chosen))}`);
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
    for (const c of carried) out.push(`- #${inline(rows.find((r) => r.number === c.from)?.id ?? String(c.from))} → #${inline(c.id)}`);
    out.push("");
  }
  return out.join("\n");
}

export type CycleClose = {
  id: string;
  cycle: string;
  previous: string;
  closed: number;
  carried: Array<{ from: number; number: number; id: string; ratifyStatus?: string }>;
  cleared: boolean;
};

export type CycleArchive = CycleClose & {
  name: string;
  cutoff: number;
  included: number[];
  rows: Row[];
  /** Each status's id, label and whether it keeps a proposal out of the package (`keepsOut`). */
  statuses: Array<[string, string, boolean]>;
  report: string;
};

const termId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isCycleTermId = (value: unknown): value is string => typeof value === "string" && termId.test(value);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string";
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function cycleCloseOf(value: unknown): CycleClose | undefined {
  if (!object(value)) return;
  const { id, cycle, previous, closed, carried, cleared } = value;
  if (!isCycleTermId(id) || !text(cycle) || !text(previous) || !count(closed) || typeof cleared !== "boolean" || !Array.isArray(carried))
    return;
  const carries: CycleClose["carried"] = [];
  for (const c of carried) {
    if (!object(c) || !count(c.from) || !count(c.number) || !text(c.id) || (c.ratifyStatus !== undefined && !text(c.ratifyStatus))) return;
    carries.push({ from: c.from, number: c.number, id: c.id, ...(c.ratifyStatus !== undefined && { ratifyStatus: c.ratifyStatus }) });
  }
  return { id, cycle, previous, closed, carried: carries, cleared };
}

export function cycleArchiveOf(value: unknown): CycleArchive | undefined {
  const close = cycleCloseOf(value);
  if (!close || !object(value)) return;
  const { name, cutoff, included, rows, statuses, report } = value;
  if (
    !text(name) ||
    !count(cutoff) ||
    !text(report) ||
    !Array.isArray(included) ||
    !included.every(count) ||
    !Array.isArray(statuses) ||
    !statuses.every((s) => Array.isArray(s) && s.length === 3 && text(s[0]) && text(s[1]) && typeof s[2] === "boolean") ||
    !Array.isArray(rows) ||
    rows.length !== close.closed ||
    !rows.every(
      (r) =>
        object(r) &&
        count(r.number) &&
        [r.id, r.title, r.status, r.decision].every(text) &&
        GROUPS.some(([group]) => group === r.group) &&
        (r.reason === undefined || text(r.reason)),
    )
  )
    return;
  return { ...close, name, cutoff, included, rows, statuses, report };
}

type BackupRow = Record<string, string | number | null | undefined>;
type Change = { docId: string; baseSha: string; text: string };
const field = (row: BackupRow, key: string) => String(row[key] ?? "");
const prose = (row: BackupRow, key: string) => inline(field(row, key));
const sorted = (rows: BackupRow[], key: string) => rows.sort((a, b) => Number(a[key]) - Number(b[key]));

function eventLine(
  event: BackupRow,
  labels: Map<string, string>,
  keptOut: Set<string>,
  numbered: Array<{ number: number; id: string }>,
): string {
  const status = field(event, "status_id");
  const named = event["event_kind"];
  const kind = named === "hold-undone" || named === "assigned" || named === "outcome" ? STATE_WORDS[named] : prose(event, "event_kind");
  const parts = [`Event ${prose(event, "id")}: ${kind}`];
  if (status) parts.push(inline(labels.get(status) ?? status));
  if (event["without_objection"]) parts.push("without objection");
  if (event["consensus"]) parts.push("by consensus");
  if (event["as_amended"]) parts.push(mannerText({ asAmended: true, keptOut: keptOut.has(status) }));
  if (event["tally_json"]) {
    const { yes, no, abstain } = JSON.parse(field(event, "tally_json")) as { yes: number; no: number; abstain: number };
    parts.push(inline(`${yes} yes, ${no} no, ${abstain} abstain`));
  }
  if (event["roll_json"]) {
    const roll = JSON.parse(field(event, "roll_json")) as Array<{ member: string; vote: string }>;
    parts.push(roll.map((v) => `${inline(v.member)}: ${inline(v.vote)}`).join(", "));
  }
  if (event["placement"]) parts.push(prose(event, "placement"), event["carried"] ? "carried" : "did not carry");
  for (const [key, label] of Object.entries({
    bound_rev: "Wording revision",
    from_rev: "From revision",
    reconsiders_event_id: "Reconsiders event",
    target_event_id: "Applies to event",
    question: "Question",
    held_to: "Held over to",
    ballot: "Ballot or source",
    note: "Note",
  })) {
    const value = key === "note" ? inline(shownCarried(field(event, key), numbered)) : prose(event, key);
    if (event[key] != null) parts.push(`${label}: ${value}`);
  }
  parts.push(`${prose(event, "recorder_name")} · ${prose(event, event["recorded_date"] ? "recorded_date" : "created_at")}`);
  return `- ${parts.join(" · ")}`;
}

function revisionMetadata(out: string[], row: BackupRow, previous?: BackupRow): void {
  if (!previous || row["sections_json"] !== previous["sections_json"]) {
    const sections = JSON.parse(field(row, "sections_json") || "[]") as SnapProposal["body"];
    if (sections.length) {
      for (const { heading, text } of sections) out.push(`**${inline(heading)}**`, text ? block(text) : "(empty)");
    } else if (previous) out.push("Proposal sections cleared.");
  }
  for (const [key, label] of [
    ["condition_text", "Adoption condition"],
    ["origin_text", "Origin"],
    ["report_number", "Report number"],
  ] as const) {
    if ((previous && row[key] !== previous[key]) || (!previous && row[key])) {
      const value = key === "origin_text" ? inline(shownCarried(field(row, key))) : prose(row, key);
      out.push(`${label}: ${row[key] ? value : "(cleared)"}`);
    }
  }
  if (!previous || row["alternatives_json"] !== previous["alternatives_json"]) {
    const alternatives = JSON.parse(field(row, "alternatives_json") || "[]") as string[];
    if (alternatives.length || previous) out.push(`Competing versions: ${alternatives.map(inline).join(", ") || "(none)"}`);
  }
  if (!previous || row["blanks_json"] !== previous["blanks_json"]) {
    const blanks = Object.entries(JSON.parse(field(row, "blanks_json") || "{}") as SnapProposal["blanks"]);
    for (const [id, blank] of blanks)
      out.push(`Blank ${inline(id)}: ${inline(blank.label)} · Options: ${blank.candidates.map(inline).join(", ") || "(none)"}`);
    if (previous && !blanks.length) out.push("No blanks.");
  }
}

type Texts = { titles: Map<string, string>; loadBase: (key: string) => Promise<string | undefined> };

/** Each passage a revision changes, as it stood and as proposed: the stored text is the whole document. */
async function changedPassages(changes: Change[], { titles, loadBase }: Texts): Promise<string[]> {
  const out: string[] = [];
  for (const { docId, baseSha, text } of changes) {
    const base = await loadBase(`${docId}/${baseSha}`);
    if (base === undefined) throw new Error("The backup is missing a revision's base text.");
    const current = splitlines(base);
    const edits = editsOf(current, splitlines(text));
    out.push(`**${inline(titles.get(docId) ?? docId)}**`);
    if (!edits.length) out.push("No wording change against this base.");
    for (const [start, end, lines] of edits) {
      out.push(
        `Current (line ${start + 1})`,
        passageText(current.slice(start, end), "(insertion)"),
        "Proposed",
        passageText(lines, "(deletion)"),
      );
    }
  }
  return out;
}

async function proposalHeading(
  p: BackupRow,
  final: { row: BackupRow; changes: Change[] },
  texts: Texts,
  labels: Map<string, string>,
  outcome: Chosen | undefined,
): Promise<string[]> {
  const out: string[] = [];
  const status = field(p, "status_id");
  out.push(
    `## #${prose(p, "number")} (${prose(p, "id")}) ${prose(final.row, "title")}`,
    `Author: ${prose(p, "proposer_name")} · Status: ${inline(labels.get(status) ?? status)} · State: ${prose(p, "state")}`,
  );
  if (outcome?.note) out.push(`Outcome: ${inline(outcomeWords(outcome))}`);
  if (p["parent_id"]) out.push(`Amends: ${prose(p, "parent_id")}`);
  if (p["passed_first"]) out.push(`Passed first: ${prose(p, "passed_first")}`);
  out.push("### Final wording", `Revision ${prose(final.row, "rev")}`);
  revisionMetadata(out, final.row);
  out.push(...(await changedPassages(final.changes, texts)));
  return out;
}

async function proposalRevision(row: BackupRow, changes: Change[], previous: BackupRow | undefined, texts: Texts): Promise<string[]> {
  const out: string[] = [];
  out.push(
    `#### Revision ${prose(row, "rev")} · ${prose(row, "created_at")}`,
    `${prose(row, "editor_name")} · ${prose(row, "reason")} · ${prose(row, "title")}`,
  );
  revisionMetadata(out, row, previous);
  out.push(...(await changedPassages(changes, texts)));
  return out;
}

function commentParts(comment: BackupRow): string[] {
  const out: string[] = [];
  out.push(`**${prose(comment, "author_name")}** · ${prose(comment, "created_at")}${comment["committee_only"] ? " · Committee only" : ""}`);
  if (comment["quote"]) out.push("Quoted passage", block(field(comment, "quote")));
  out.push(block(field(comment, "body")));
  return out;
}

/** What became of each proposal the cycle closed, by number: the note of its close, or the latest outcome an admin recorded on that close since. */
function recordedOutcomes(events: Map<string, BackupRow>, later: BackupRow[], archive: CycleArchive): Map<number, Chosen> {
  const carries = new Map(archive.carried.map((c) => [c.from, c]));
  const outcomes = new Map<number, Chosen>();
  for (const row of archive.rows) {
    const event = events.get(row.id);
    if (!event) throw new Error("The backup is missing a cycle close event.");
    const carry = carries.get(row.number);
    const outcome: Outcome = carry ? { kind: "carry", ratifyStatus: carry.ratifyStatus } : { kind: "close" };
    const latest = later.filter((e) => e["target_event_id"] === event["id"]).sort((a, b) => Number(b["id"]) - Number(a["id"]))[0];
    if (latest) {
      outcomes.set(row.number, { outcome, note: field(latest, "note"), corrected: field(latest, "recorded_date") });
      continue;
    }
    const carriedNote = carry ? closeNote("", carry.number) : null;
    const suffix = carriedNote ? `; ${carriedNote.toLowerCase()}` : "";
    const note = field(event, "note");
    const recorded = note === carriedNote ? "" : suffix && note.endsWith(suffix) ? note.slice(0, -suffix.length) : note;
    outcomes.set(row.number, { outcome, note: recorded });
  }
  return outcomes;
}

/** The set's editions but those of the cycle that followed: the archive can be downloaded again while that one is under way. */
function cycleEditions(setId: string, following: string, editions: EditionDoc[]): Record<string, string> {
  const files: Record<string, string> = {};
  const past = editions.filter((e) => cycleSlug(e.cycle) !== cycleSlug(following));
  const editionSlugs = new Set(past.map((e) => e.slug));
  for (const e of past) {
    if (e.set !== setId || !e.slug || cycleSlug(e.slug) !== e.slug) throw new Error("An edition could not be archived.");
    const views: EditionView[] = ["report", "notice"];
    if (e.composite.included && e.compositeTexts) views.push("composite");
    if (e.supplement) views.push("supplement");
    for (const view of views) {
      let output = editionOutput(e, view, true, undefined, { pastYear: true });
      if (view === "supplement" && e.supplement) {
        if (editionSlugs.has(e.supplement.final)) output += `\n[Final report](./${e.supplement.final}-report.md)\n`;
        output += `\n[Complete report](./${e.slug}-report.md)\n`;
      }
      files[`editions/${e.slug}-${view}.md`] = output;
    }
  }
  return files;
}

/**
 * The cycle archive from the pinned backup, without expanding the whole instance into a JS object. Its readable record covers the cycle's
 * proposals with private comments and the pre-filing revisions of filed proposals.
 */
export async function packageCycleArchive(
  download: BackupDownload,
  setId: string,
  editions: EditionDoc[],
  closeId: string,
  signal: AbortSignal,
): Promise<Blob> {
  const backup = await blobOf(encodeBackup(download.items), "application/json");
  const proposals: BackupRow[] = [];
  const titles = new Map<string, string>();
  type Entry = { order: number; data: Blob };
  const byProposal = new Map<string, Entry[]>();
  const bases = new Map<string, Blob>();
  const closeEvents = new Map<string, BackupRow>();
  const laterOutcomes: BackupRow[] = [];
  let archive: CycleArchive | undefined;
  const recordTables: Partial<Record<BackupTable, string>> = {
    proposalRevisions: "rev",
    statusEvents: "id",
    comments: "id",
  };

  for await (const item of readBackup(backup)) {
    signal.throwIfAborted();
    if (item.kind !== "row") continue;
    const row = item.row as BackupRow;
    if (item.table === "sets" && row.id === setId && typeof row.new_term_json === "string") {
      archive = cycleArchiveOf(JSON.parse(row.new_term_json));
    }
    if (row.set_id !== setId) continue;
    if (item.table === "proposals" && row.number != null) {
      proposals.push(row);
    } else if (item.table === "documents" || item.table === "baseTexts") {
      const doc = field(row, item.table === "documents" ? "id" : "doc_id");
      if (item.table === "documents") titles.set(doc, field(row, "title"));
      bases.set(doc + "/" + field(row, "sha"), new Blob([field(row, "text")]));
    }
    const order = recordTables[item.table];
    if (!order) continue;
    const key = item.table + "/" + field(row, "proposal_id");
    const entries = byProposal.get(key) ?? [];
    entries.push({ order: Number(row[order]), data: new Blob([JSON.stringify(row)]) });
    byProposal.set(key, entries);
    if (item.table === "proposalRevisions") {
      for (const { docId, text } of JSON.parse(field(row, "changes_json")) as Change[]) {
        const key = docId + "/" + (await sha256Hex(text));
        if (!bases.has(key)) bases.set(key, new Blob([text]));
      }
    } else if (item.table === "statusEvents" && row.event_kind === "cycle-closed") {
      const proposal = field(row, "proposal_id");
      if (Number(row.id) > Number(closeEvents.get(proposal)?.id ?? -Infinity)) {
        closeEvents.set(proposal, {
          id: row.id,
          note: row.note,
        });
      }
    } else if (item.table === "statusEvents" && row.event_kind === "outcome") {
      laterOutcomes.push({ id: row.id, target_event_id: row.target_event_id, note: row.note, recorded_date: row.recorded_date });
    }
  }

  if (!archive || archive.id !== closeId) throw new Error("The current cycle archive could not be verified.");
  const labels = new Map(archive.statuses.map(([id, label]) => [id, label]));
  const keptOut = new Set(archive.statuses.filter(([, , out]) => out).map(([id]) => id));
  const included = new Set(archive.included);
  const chunks: BlobPart[] = [];
  const append = (...lines: string[]) => {
    if (lines.length) chunks.push(new Blob([(chunks.length ? "\n\n" : "") + lines.join("\n\n")]));
  };
  const load = async (entry: Entry) => JSON.parse(await entry.data.text()) as BackupRow;
  const loadBase = async (key: string) => await bases.get(key)?.text();
  const texts = { titles, loadBase };
  const outcomes = recordedOutcomes(closeEvents, laterOutcomes, archive);
  const numbered = proposals.map((row) => ({ number: Number(row.number), id: field(row, "id") }));
  append("# Proposals — " + inline(archive.previous));
  for (const proposal of sorted(
    proposals.filter((row) => included.has(Number(row.number))),
    "number",
  )) {
    signal.throwIfAborted();
    const entries = (table: BackupTable) => (byProposal.get(table + "/" + field(proposal, "id")) ?? []).sort((x, y) => x.order - y.order);
    const history = entries("proposalRevisions");
    const final = history.find(({ order }) => order === proposal.current_rev);
    if (!final) throw new Error("The backup is missing a current revision.");
    const row = await load(final);
    const changesOf = (revision: BackupRow) => JSON.parse(field(revision, "changes_json")) as Change[];
    append(...(await proposalHeading(proposal, { row, changes: changesOf(row) }, texts, labels, outcomes.get(Number(proposal.number)))));
    append("### Revisions");
    let previous: BackupRow | undefined;
    for (const entry of history) {
      signal.throwIfAborted();
      const revision = await load(entry);
      append(...(await proposalRevision(revision, changesOf(revision), previous, texts)));
      previous = revision;
    }
    append("### Status and decision history");
    const events = entries("statusEvents");
    if (!events.length) append("No recorded events.");
    for (const [index, event] of events.entries()) {
      chunks.push(new Blob([(index ? "\n" : "\n\n") + eventLine(await load(event), labels, keptOut, numbered)]));
    }
    append("### Comments");
    for (const entry of entries("comments")) append(...commentParts(await load(entry)));
  }

  const zip = await storeZipBlobs(
    {
      "backup.json": backup,
      "handover.md": handoverMarkdown({ config: { name: archive.name, cycle: archive.previous } }, archive.rows, outcomes, archive.carried),
      "report.md": archive.report,
      "proposals.md": new Blob([...chunks, "\n"]),
      ...cycleEditions(setId, archive.cycle, editions),
    },
    signal,
  );
  await download.verify();
  return zip;
}
