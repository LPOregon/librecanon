// Closing a cycle in Admin › New term (SPEC.md §11, §19; #15): which proposals are still open, where each stood, what to suggest for it,
// the origin a carried proposal gets, and the handover for the incoming committee. Pure: no Svelte, no app state.
import { mannerText, placementOf, standingDecision } from "./decision";
import { cycleSlug } from "./admin";
import { editionOutput, type EditionView } from "./editionOutput";
import { sha256Hex } from "./hash";
import { block, inline, passageText } from "./interim";
import { editsOf } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import { storeZip } from "./zip";
import type { EditionDoc, SetSnapshot, SnapProposal } from "./snapshot";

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
export function handoverMarkdown(set: { config: Pick<SetSnapshot["config"], "name" | "cycle"> }, rows: Row[], outcomes: Map<number, Chosen>, carried: Array<{ from: number; number: number; id: string }> = []): string {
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
  statuses: Array<[string, string]>;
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
  if (!isCycleTermId(id) || !text(cycle) || !text(previous) || !count(closed) || typeof cleared !== "boolean" || !Array.isArray(carried)) return;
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
  if (!text(name) || !count(cutoff) || !text(report) || !Array.isArray(included) || !included.every(count)
    || !Array.isArray(statuses) || !statuses.every((s) => Array.isArray(s) && s.length === 2 && s.every(text))
    || !Array.isArray(rows) || rows.length !== close.closed || !rows.every((r) => object(r) && count(r.number) && [r.id, r.title, r.status, r.decision].every(text)
      && GROUPS.some(([group]) => group === r.group) && (r.reason === undefined || text(r.reason)))) return;
  return { ...close, name, cutoff, included, rows, statuses, report };
}

type BackupRow = Record<string, string | number | null | undefined>;
type ArchiveBackup = {
  sets?: BackupRow[];
  proposals: BackupRow[];
  proposalRevisions: BackupRow[];
  statusEvents: BackupRow[];
  comments: BackupRow[];
  documents: BackupRow[];
  baseTexts: BackupRow[];
};

type Change = { docId: string; baseSha: string; text: string };
const field = (row: BackupRow, key: string) => String(row[key] ?? "");
const prose = (row: BackupRow, key: string) => inline(field(row, key));
const sorted = (rows: BackupRow[], key: string) => rows.sort((a, b) => Number(a[key]) - Number(b[key]));

function eventLine(event: BackupRow, labels: Map<string, string>): string {
  const status = field(event, "status_id");
  const parts = [`Event ${prose(event, "id")}: ${prose(event, "event_kind")}`];
  if (status) parts.push(inline(labels.get(status) ?? status));
  if (event["without_objection"]) parts.push("without objection");
  if (event["consensus"]) parts.push("by consensus");
  if (event["as_amended"]) parts.push("as amended");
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
    bound_rev: "Bound revision", from_rev: "From revision", reconsiders_event_id: "Reconsiders event",
    target_event_id: "Targets event", question: "Question", ballot: "Ballot or source", note: "Note",
  })) {
    if (event[key] != null) parts.push(`${label}: ${prose(event, key)}`);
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
  for (const [key, label] of [["condition_text", "Adoption condition"], ["origin_text", "Origin"], ["report_number", "Report number"]] as const) {
    if ((previous && row[key] !== previous[key]) || (!previous && row[key])) {
      out.push(`${label}: ${row[key] ? prose(row, key) : "(cleared)"}`);
    }
  }
  if (!previous || row["alternatives_json"] !== previous["alternatives_json"]) {
    const alternatives = JSON.parse(field(row, "alternatives_json") || "[]") as string[];
    if (alternatives.length || previous) out.push(`Alternatives: ${alternatives.map(inline).join(", ") || "(none)"}`);
  }
  if (!previous || row["blanks_json"] !== previous["blanks_json"]) {
    const blanks = Object.entries(JSON.parse(field(row, "blanks_json") || "{}") as SnapProposal["blanks"]);
    for (const [id, blank] of blanks) out.push(`Blank ${inline(id)}: ${inline(blank.label)} · Candidates: ${blank.candidates.map(inline).join(", ") || "(none)"}`);
    if (previous && !blanks.length) out.push("No blanks.");
  }
}

/** The readable record uses the whole admin export, including private comments and pre-filing revisions of filed proposals. */
export async function proposalsMarkdown(backup: ArchiveBackup, setId: string, cycle: string, archive?: Pick<CycleArchive, "included" | "statuses">): Promise<string> {
  const inSet = (r: BackupRow) => r["set_id"] === setId;
  const included = new Set(archive?.included);
  const proposals = sorted(backup.proposals.filter((p) => inSet(p) && p["number"] != null && (archive ? included.has(Number(p["number"])) : p["cycle"] === cycle)), "number");
  const revisions = backup.proposalRevisions.filter(inSet).map((row) => ({ row, changes: JSON.parse(field(row, "changes_json")) as Change[] }));
  const comments = sorted(backup.comments.filter(inSet), "id");
  const events = sorted(backup.statusEvents.filter(inSet), "id");
  const docs = backup.documents.filter(inSet);
  const titles = new Map(docs.map((d) => [field(d, "id"), field(d, "title")]));
  const labels = new Map(archive?.statuses);
  const bases = new Map<string, string>();
  for (const d of docs) bases.set(`${field(d, "id")}/${field(d, "sha")}`, field(d, "text"));
  for (const d of backup.baseTexts.filter(inSet)) bases.set(`${field(d, "doc_id")}/${field(d, "sha")}`, field(d, "text"));
  if (proposals.some((p) => p["parent_id"])) {
    // An amendment can use an ancestor's revision as its base without a base_texts row.
    const texts = new Map<string, Set<string>>();
    for (const rev of revisions) {
      for (const { docId, text } of rev.changes) {
        const ids = texts.get(text) ?? new Set<string>();
        ids.add(docId);
        texts.set(text, ids);
      }
    }
    for (const [text, ids] of texts) {
      const sha = await sha256Hex(text);
      for (const id of ids) bases.set(`${id}/${sha}`, text);
    }
  }

  const out = [`# Proposals — ${inline(cycle)}`];
  for (const p of proposals) {
    const belongs = (r: BackupRow) => r["proposal_id"] === p["id"];
    const history = revisions.filter((r) => belongs(r.row)).sort((a, b) => Number(a.row["rev"]) - Number(b.row["rev"]));
    const final = history.find((r) => r.row["rev"] === p["current_rev"]);
    if (!final) throw new Error("The backup is missing a current revision.");
    const status = field(p, "status_id");
    out.push(`## #${prose(p, "number")} (${prose(p, "id")}) ${prose(final.row, "title")}`,
      `Author: ${prose(p, "proposer_name")} · Status: ${inline(labels.get(status) ?? status)} · State: ${prose(p, "state")}`);
    if (p["parent_id"]) out.push(`Amends: ${prose(p, "parent_id")}`);
    if (p["passed_first"]) out.push(`Passed first: ${prose(p, "passed_first")}`);
    out.push("### Final wording", `Revision ${prose(final.row, "rev")}`);
    revisionMetadata(out, final.row);
    for (const { docId, text } of final.changes) out.push(`**${inline(titles.get(docId) ?? docId)}**`, block(text));
    out.push("### Revisions");
    for (const [index, { row, changes }] of history.entries()) {
      out.push(`#### Revision ${prose(row, "rev")} · ${prose(row, "created_at")}`, `${prose(row, "editor_name")} · ${prose(row, "reason")} · ${prose(row, "title")}`);
      revisionMetadata(out, row, history[index - 1]?.row);
      for (const { docId, baseSha, text } of changes) {
        const base = bases.get(`${docId}/${baseSha}`);
        if (base === undefined) throw new Error("The backup is missing a revision's base text.");
        const current = splitlines(base);
        const edits = editsOf(current, splitlines(text));
        out.push(`**${inline(titles.get(docId) ?? docId)}**`);
        if (!edits.length) out.push("No wording change against this base.");
        for (const [start, end, lines] of edits) {
          out.push(`Current (line ${start + 1})`, passageText(current.slice(start, end), "(insertion)"),
            "Proposed", passageText(lines, "(deletion)"));
        }
      }
    }
    out.push("### Status and decision history", events.filter(belongs).map((event) => eventLine(event, labels)).join("\n") || "No recorded events.");
    out.push("### Comments");
    for (const comment of comments.filter(belongs)) {
      out.push(`**${prose(comment, "author_name")}** · ${prose(comment, "created_at")}${comment["committee_only"] ? " · Committee only" : ""}`);
      if (comment["quote"]) out.push("Quoted passage", block(field(comment, "quote")));
      out.push(block(field(comment, "body")));
    }
  }
  return out.join("\n\n") + "\n";
}

/** Rebuild the handover from the closing rows and the close events in the backup. */
function archivedHandover(backup: ArchiveBackup, setId: string, archive: CycleArchive): string {
  const events = new Map(backup.statusEvents.filter((e) => e["set_id"] === setId && e["event_kind"] === "cycle-closed").map((e) => [e["proposal_id"], e]));
  const carries = new Map(archive.carried.map((c) => [c.from, c]));
  const outcomes = new Map<number, Chosen>();
  for (const row of archive.rows) {
    const event = events.get(row.id);
    if (!event) throw new Error("The backup is missing a cycle close event.");
    const carry = carries.get(row.number);
    const carriedNote = carry ? closeNote("", carry.number) : null;
    const suffix = carriedNote ? `; ${carriedNote.toLowerCase()}` : "";
    const note = field(event, "note");
    const recorded = note === carriedNote ? "" : suffix && note.endsWith(suffix) ? note.slice(0, -suffix.length) : note;
    outcomes.set(row.number, {
      outcome: carry ? { kind: "carry", ratifyStatus: carry.ratifyStatus } : { kind: "close" },
      note: recorded,
    });
  }
  return handoverMarkdown({ config: { name: archive.name, cycle: archive.previous } }, archive.rows, outcomes, archive.carried);
}

export async function buildCycleArchive(backupJson: string, setId: string, editions: EditionDoc[], closeId: string): Promise<Uint8Array<ArrayBuffer>> {
  const backup = JSON.parse(backupJson) as ArchiveBackup;
  const stored = backup.sets?.find((s) => s["id"] === setId)?.["new_term_json"];
  const archive = typeof stored === "string" ? cycleArchiveOf(JSON.parse(stored)) : null;
  if (!archive || archive.id !== closeId || archive.cleared) throw new Error("The current cycle archive could not be verified.");
  const files: Record<string, string> = {
    "backup.json": backupJson,
    "handover.md": archivedHandover(backup, setId, archive),
    "report.md": archive.report,
    "proposals.md": await proposalsMarkdown(backup, setId, archive.previous, archive),
  };
  const editionSlugs = new Set(editions.map((e) => e.slug));
  for (const e of editions) {
    if (e.set !== setId || !e.slug || cycleSlug(e.slug) !== e.slug) throw new Error("An edition could not be archived.");
    const views: EditionView[] = ["report", "notice"];
    if (e.composite.included) {
      if (e.v === 2 && e.compositeTexts) views.push("composite");
      else files[`editions/${e.slug}-composite.md`] = "The edition records a composite, but its saved format contains no composite text.\n";
    }
    if (e.v === 2 && e.supplement) views.push("supplement");
    for (const view of views) {
      let output = editionOutput(e, view, true);
      if (view === "supplement" && e.v === 2 && e.supplement) {
        if (editionSlugs.has(e.supplement.final)) output += `\n[Final report](./${e.supplement.final}-report.md)\n`;
        output += `\n[Complete report](./${e.slug}-report.md)\n`;
      }
      files[`editions/${e.slug}-${view}.md`] = output;
    }
  }
  return storeZip(files);
}
