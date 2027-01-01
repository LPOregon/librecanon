// What the paged export and the staged restore share (SPEC.md §7, Portable backups; §10, §20): the tables, row checks and restore statements. Admin only (a route flag in write.ts).
// The archive is the tables as they are, with the columns they have: a restore is a replacement, and reads a column a later step added as null.
// A restore is validated page by page over private staging tables (shape, hashes, keys between tables, the status and lock each
// proposal's events derive) and then replaces the instance in ONE db.batch at finish: a refused archive changes nothing, and a lost race fails whole.
import type { StatusConfig } from "../core/deriveState";
import { MAX_GROUP } from "../core/meeting";
import { isStoredName } from "../core/members";
import { MAX_NOTE } from "../core/newTerm";
import { IDEA_ID } from "../core/passageIdeas";
import { markDriftStatement } from "./signInState";
import { BACKUP_PAGE_BYTES, BACKUP_TABLES, MAX_BACKUP_ROW_BYTES, isInstant } from "../core/backupFile";
import { adminGuard } from "./admin";
import type { D1Statement } from "./d1";
import { parseDraft } from "./propose";
import { countedOf, isDate, rollOf, tallyOf } from "./status";
import { LINE_BREAKS, SET_ID, byteLength, guard, isObj, oneLine, text, type Ctx } from "./writeKit";

export const MAX_ROW = MAX_BACKUP_ROW_BYTES; // bytes: what a D1 row holds
export const MAX_NUMBER = 9_999_999_999; // the routes match [1-9]\d{0,9}
export const MAX_VERSION = 2 ** 52; // past this, adding one is no longer exact

type Row = Record<string, unknown>;
/** text or integer, `?` when null is allowed. */
type Kind = "t" | "t?" | "i" | "i?";
type Cols = Record<string, Kind>;
type Table = { sql: string; pk: string[]; cols: Cols };

/** instance_settings is one row, `id = 1`, which the schema inserts: restore updates it. */
export const SETTINGS: Cols = {
  visibility: "t",
  easter_eggs: "i",
  organization_json: "t",
  branding_json: "t",
  minority_report_json: "t",
  data_version: "i",
  updated_at: "t",
};
/** In the order rows are written (parents first); deletes run the other way. Keys are the archive's names. */
export const TABLES: Record<string, Table> = {
  sets: { sql: "sets", pk: ["id"], cols: { id: "t", sort_order: "i", config_json: "t", new_term_json: "t?", updated_at: "t" } },
  documents: {
    sql: "documents",
    pk: ["set_id", "id"],
    cols: {
      set_id: "t",
      id: "t",
      sort_order: "i",
      title: "t",
      kind: "t?",
      source: "t?",
      adopted: "t?",
      amendment_rules_json: "t",
      default_rule_json: "t?",
      text: "t",
      sha: "t",
      previous_sha: "t?",
    },
  },
  baseTexts: { sql: "base_texts", pk: ["set_id", "doc_id", "sha"], cols: { set_id: "t", doc_id: "t", sha: "t", text: "t" } },
  members: {
    sql: "members",
    pk: ["fingerprint"],
    cols: { id: "i", fingerprint: "t", name: "t", admin: "i", created_at: "t", founding: "t?" },
  },
  memberRoles: { sql: "member_roles", pk: ["fingerprint", "set_id"], cols: { fingerprint: "t", set_id: "t", role: "t" } },
  proposals: {
    sql: "proposals",
    pk: ["set_id", "id"],
    cols: {
      set_id: "t",
      id: "t",
      number: "i?",
      filed_rev: "i?",
      cycle: "t",
      parent_id: "t?",
      proposer_fingerprint: "t?",
      proposer_name: "t",
      status_id: "t",
      state: "t",
      lock_state: "t",
      current_rev: "i",
      passed_first: "t?",
      group_id: "i?",
      filing_key_hash: "t?",
      filing_body_hash: "t?",
      created_at: "t",
      updated_at: "t",
    },
  },
  proposalRevisions: {
    sql: "proposal_revisions",
    pk: ["set_id", "proposal_id", "rev"],
    cols: {
      set_id: "t",
      proposal_id: "t",
      rev: "i",
      editor_fingerprint: "t?",
      editor_name: "t",
      reason: "t",
      title: "t",
      sections_json: "t",
      blanks_json: "t",
      alternatives_json: "t",
      condition_text: "t?",
      origin_text: "t?",
      report_number: "t?",
      changes_json: "t",
      created_at: "t",
    },
  },
  passageIdeas: {
    sql: "passage_ideas",
    pk: ["idea_id"],
    cols: {
      idea_id: "t",
      set_id: "t",
      proposal_id: "t",
      doc_id: "t",
      base_sha: "t",
      start_line: "i",
      end_line: "i",
      question: "t",
      quote: "t?",
      resolved_by: "t?",
      resolved_at: "t?",
    },
  },
  passageSuggestions: {
    sql: "passage_suggestions",
    pk: ["suggestion_id"],
    cols: {
      suggestion_id: "t",
      set_id: "t",
      proposal_id: "t",
      source_rev: "i",
      doc_id: "t",
      source_sha: "t",
      start_line: "i",
      end_line: "i",
      start_column: "i?",
      end_column: "i?",
      excerpt: "t",
      replacement: "t",
      author_fingerprint: "t",
      author_name: "t",
      created_at: "t",
      reviewed_by: "t?",
      reviewed_at: "t?",
      applied_rev: "i?",
      offered_id: "t?",
      withdrawn: "i",
      reason: "t?",
    },
  },
  minorityReports: {
    sql: "minority_reports",
    pk: ["set_id", "proposal_id"],
    cols: { set_id: "t", proposal_id: "t", for_id: "t", declarer_fingerprint: "t?", declarer_name: "t?", created_at: "t" },
  },
  minoritySigners: {
    sql: "minority_signers",
    pk: ["set_id", "proposal_id", "fingerprint"],
    cols: { set_id: "t", proposal_id: "t", fingerprint: "t", name: "t", note: "t?", created_at: "t" },
  },
  comments: {
    sql: "comments",
    pk: ["id"],
    cols: {
      id: "i",
      set_id: "t",
      proposal_id: "t",
      author_fingerprint: "t?",
      author_name: "t",
      quote: "t?",
      body: "t",
      committee_only: "i",
      reply_id: "t?",
      reply_to: "i?",
      withdrawn_at: "t?",
      created_at: "t",
    },
  },
  statusEvents: {
    sql: "status_events",
    pk: ["id"],
    cols: {
      id: "i",
      set_id: "t",
      proposal_id: "t",
      status_id: "t",
      event_kind: "t",
      bound_rev: "i?",
      from_rev: "i?",
      recorder_fingerprint: "t?",
      recorder_name: "t",
      recorded_date: "t?",
      note: "t?",
      ballot: "t?",
      tally_json: "t?",
      roll_json: "t?",
      without_objection: "i",
      consensus: "i",
      as_amended: "i",
      reconsiders_event_id: "i?",
      target_event_id: "i?",
      placement: "t?",
      carried: "i?",
      question: "t?",
      held_to: "t?",
      group_event_id: "i?",
      created_at: "t",
    },
  },
  reportRationales: {
    sql: "report_rationales",
    pk: ["id"],
    cols: {
      id: "i",
      set_id: "t",
      proposal_id: "t",
      decision_id: "i",
      bound_rev: "i",
      heading: "t",
      text: "t",
      submitter_fingerprint: "t?",
      submitter_name: "t",
      submitted_at: "t",
      previous_accepted_id: "i?",
      acceptor_fingerprint: "t?",
      acceptor_name: "t?",
      accepted_at: "t?",
      decliner_fingerprint: "t?",
      decliner_name: "t?",
      declined_at: "t?",
    },
  },
  editions: {
    sql: "editions",
    pk: ["set_id", "slug"],
    cols: { set_id: "t", slug: "t", title: "t", designation: "t", published_by_name: "t", published_at: "t", snapshot_json: "t" },
  },
  /** The admin log: a restore adds the rows the instance lacks and removes none (SPEC §7). */
  auditLog: {
    sql: "audit_log",
    pk: ["uid"],
    cols: {
      uid: "t",
      at: "t",
      actor_id: "i",
      actor_name: "t",
      action: "t",
      target_id: "i?",
      target_name: "t?",
      set_id: "t?",
      detail: "t?",
    },
  },
};
const NAMES = BACKUP_TABLES;

export const backupResponse = (body: Record<string, unknown>): Response =>
  Response.json(body, { headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });

export function pageSizeExpression(columns: Record<string, string>): string {
  return Object.entries(columns)
    .map(([key, kind]) =>
      kind[0] === "t"
        ? "(" +
          (key.length + 8) +
          " + CASE WHEN coalesce(octet_length(" +
          key +
          "), 0) <= 300000 " +
          "THEN octet_length(json_quote(" +
          key +
          ")) ELSE 6 * octet_length(" +
          key +
          ") + 2 END)"
        : String(key.length + 25),
    )
    .join(" + ");
}

export function takePage(candidates: { cursor: string; bytes: number }[]): string[] {
  let bytes = 0;
  const page: string[] = [];
  for (const candidate of candidates) {
    bytes += candidate.bytes;
    if (page.length && bytes > BACKUP_PAGE_BYTES) break;
    page.push(candidate.cursor);
  }
  return page;
}

/** The rows of a page: candidates are in rowid order, so a page is one range, whatever its length (D1 binds at most 100 values). */
export const pageRange = (column: string, page: string[]): [string, (string | null)[]] => [
  column + " BETWEEN CAST(? AS INTEGER) AND CAST(? AS INTEGER)",
  [page[0] ?? null, page.at(-1) ?? null],
];

const str = (r: Row, k: string): string => String(r[k]);
const idOf = (r: Row, cols: readonly string[]): string => cols.map((c) => str(r, c)).join("/");
export const HEX64 = /^[0-9a-f]{64}$/;

/** The row with null for each column it lacks that may be null: a backup made before a step added the column restores (SPEC §7). */
export const filled = (r: Row, cols: Cols): Row => ({
  ...r,
  ...Object.fromEntries(Object.keys(cols).flatMap((c) => (cols[c]!.endsWith("?") && !Object.hasOwn(r, c) ? [[c, null]] : []))),
});

/** The row has exactly these columns, of these types (and JSON where a column is `*_json`). */
export function shapeOk(where: string, r: unknown, cols: Cols, bad: (m: string) => void): r is Row {
  if (!isObj(r)) return (bad(`${where} must be an object`), false);
  let ok = true;
  const no = (m: string) => ((ok = false), bad(`${where} ${m}`));
  for (const k of Object.keys(r)) if (!Object.hasOwn(cols, k)) no(`has an unknown column ${k}`);
  if (Object.values(r).reduce<number>((n, v) => n + (typeof v === "string" ? byteLength(v) : 0), 0) > MAX_ROW)
    no("is over 2 MB, more than a database row holds");
  for (const [c, kind] of Object.entries(cols)) {
    if (!Object.hasOwn(r, c)) {
      no(`has no column ${c}`);
      continue;
    }
    const v = r[c];
    const nullable = kind.endsWith("?");
    if (v === null ? !nullable : kind[0] === "t" ? typeof v !== "string" : !Number.isSafeInteger(v))
      no(`.${c} must be ${kind[0] === "t" ? "text" : "an integer"}${nullable ? " or null" : ""}`);
    else if (typeof v === "string" && c.endsWith("_json")) {
      try {
        JSON.parse(v);
      } catch {
        no(`.${c} is not JSON`);
      }
    } else if (v !== null && c.endsWith("_at") && !isInstant(v) && !isDate(v)) no(`.${c} is not a time`);
  }
  return ok;
}

type Change = { docId: string; baseSha: string; text: string };

/** An archive row's JSON holds exactly the keys the writers make: an extra key would be served to anonymous readers as it stands. */
export const onlyKeys = (o: object, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));
/** One line as a set's config and a proposal's draft take it (a cycle, a convention's name): of the line breaks, only a newline and a carriage return are refused. */
export const configLine = (v: unknown, max: number): boolean =>
  typeof v === "string" && v.trim() !== "" && !v.includes("\r") && oneLine(v.replace(new RegExp(LINE_BREAKS, "g"), "_"), max) !== undefined;
const parsed = (r: Row, k: string): unknown => (r[k] === null ? null : JSON.parse(str(r, k)));
/** The state a proposal's withdraw, restore, fold and cycle-closed events leave it in (the last of them counts; none means open). */
export const STATE_OF: Record<string, string> = { withdraw: "withdrawn", restore: "open", fold: "folded", "cycle-closed": "cycle-closed" };

type Bad = (message: string) => void;
const named = (where: string, value: unknown, bad: Bad) => isStoredName(value) || bad(`${where} is not a name the roster accepts`);

/** What New term's origin starts with (`originText`), and the longest it writes: two cycles, a report number, an outcome and a hold's reason. */
const CARRIED = "Carried forward from #";
const MAX_CARRIED = 2_600;

/** A revision's own fields, each held to the draft the propose and edit routes take (`parseDraft`), and to what seed and New term add to it. */
export function checkBackupRevision(where: string, r: Row, bad: Bad): void {
  const takes = (part: Row) => parseDraft({ title: "-", sections: [], changes: [], ...part }, true);
  if (!takes({ title: r["title"] })) bad(`${where}.title is not one line of at most 120 characters`);
  const blanks = parsed(r, "blanks_json");
  const alternatives = parsed(r, "alternatives_json");
  if (
    !takes({ sections: parsed(r, "sections_json") }) ||
    !(isObj(blanks) && (Object.keys(blanks).length === 0 || takes({ blanks }))) ||
    !(Array.isArray(alternatives) && takes({ alternatives })?.alternatives.length === alternatives.length)
  )
    bad(`${where} has a body, blanks or alternatives the readers cannot take`);
  const origin = r["origin_text"] as string | null;
  const carried = origin?.startsWith(CARRIED) === true;
  const condition = r["condition_text"] as string | null;
  // A carried line names the copies, whose letters may be longer than the ones that were typed: it is measured with the shortest.
  if (condition !== null && !takes({ condition: carried ? condition.replace(/#[A-Za-z0-9][A-Za-z0-9.-]*/g, "#A") : condition }))
    bad(`${where}.condition_text is not one line of at most 200 characters`);
  if (origin !== null && !configLine(origin, carried ? MAX_CARRIED : 1000)) bad(`${where}.origin_text is not one line a route writes`);
  if (r["report_number"] !== null && oneLine(r["report_number"], 1000) === undefined)
    bad(`${where}.report_number is not one line of at most 1,000 characters`);
}

/** What every event of one result for several proposals has in common. */
const GROUP_SHARES = ["set_id", "event_kind", "status_id", "recorded_date", "tally_json", "without_objection", "consensus"] as const;

export function checkBackupEvent(
  where: string,
  e: Row,
  targetProposal: Row | undefined,
  statuses: StatusConfig[] | undefined,
  references: { bound: boolean; from: boolean; reconsiders: boolean; aimed?: Row; twice: boolean; group?: Row; sibling: boolean },
  bad: Bad,
): void {
  const key = idOf(e, ["set_id", "proposal_id"]);
  if (targetProposal?.["number"] == null) bad(`${where}: belongs to no filed proposal`);
  named(`${where}: recorder_name`, e["recorder_name"], bad);
  const tally = tallyOf(parsed(e, "tally_json"));
  const roll = rollOf(parsed(e, "roll_json"));
  if ((e["tally_json"] !== null && !tally) || (e["roll_json"] !== null && !roll))
    bad(`${where}: tally_json or roll_json is not a tally or a roll`);
  else if (roll) {
    const counted = countedOf(tally, roll)!;
    if (!tally || (["yes", "no", "abstain"] as const).some((v) => tally[v] !== counted[v]))
      bad(`${where}: the tally is not its roll's count`);
  }
  if (!SET_ID.test(str(e, "status_id"))) bad(`${where}: status_id is no status`);
  if (e["recorded_date"] !== null && !isDate(e["recorded_date"])) bad(`${where}: recorded_date is not a date`);
  const note = e["note"] as string | null;
  if (note !== null) {
    // A close names its copy after the outcome, outside the outcome's own limit (`closeNote`); a first passage names its convention.
    const said = e["event_kind"] === "cycle-closed" ? note.replace(/(?:^Carried|; carried) forward as #[1-9]\d*$/, "") : note;
    if (!(said === "" && note !== "") && !(/^Passed first (?:at|in) /.test(note) ? configLine(said, MAX_NOTE) : oneLine(said, MAX_NOTE)))
      bad(`${where}: note is not one line of at most ${MAX_NOTE} characters`);
  }
  if (e["ballot"] !== null && !oneLine(e["ballot"], 200)) bad(`${where}: ballot is not one line of at most 200 characters`);
  if (e["question"] !== null && !oneLine(e["question"], 500)) bad(`${where}: question is not one line of at most 500 characters`);
  if (e["bound_rev"] !== null && (!references.bound || Number(e["bound_rev"]) < Number(targetProposal?.["filed_rev"])))
    bad(`${where}: bound_rev ${str(e, "bound_rev")} is no revision of the proposal`);
  if (e["from_rev"] !== null && (!references.from || Number(e["from_rev"]) < Number(targetProposal?.["filed_rev"])))
    bad(`${where}: from_rev ${str(e, "from_rev")} is no revision of the proposal`);
  // The same rules schema.sql's CHECKs hold a written row to (SPEC §5): a reported consensus carries no count, roll or consent, unanimous consent carries no count or roll, and agreed wording names the revision it replaced.
  const noVote = e["tally_json"] === null && e["roll_json"] === null && e["without_objection"] === 0;
  if (
    e["consensus"] === 1 &&
    ((e["event_kind"] !== "status" && e["event_kind"] !== "placement") || e["reconsiders_event_id"] !== null || !noVote)
  )
    bad(`${where}: consensus belongs to a decision recorded with no count, roll call or consent`);
  if (e["without_objection"] === 1 && (e["tally_json"] !== null || e["roll_json"] !== null))
    bad(`${where}: without objection belongs to a decision recorded with no count or roll call`);
  if ((e["from_rev"] === null) !== (e["event_kind"] !== "agree")) bad(`${where}: from_rev belongs to agreed wording and to nothing else`);
  if (
    e["event_kind"] === "agree" &&
    (!noVote ||
      e["reconsiders_event_id"] !== null ||
      e["as_amended"] !== 0 ||
      e["bound_rev"] === null ||
      e["from_rev"] === null ||
      Number(e["bound_rev"]) <= Number(e["from_rev"]))
  )
    bad(`${where}: agreed wording names a later revision and carries no vote`);
  if (
    !["status", "placement", "correction"].includes(e["event_kind"] as string)
      ? !noVote || e["ballot"] !== null || e["as_amended"] !== 0 || e["reconsiders_event_id"] !== null
      : e["reconsiders_event_id"] !== null && (!noVote || e["as_amended"] !== 0)
  )
    bad(`${where}: carries no vote`);
  if (e["event_kind"] === "goes-with" && note === null) bad(`${where}: a change of what it goes with says what it is`);
  const target = e["reconsiders_event_id"];
  if (target !== null && !((target as number) < (e["id"] as number) && references.reconsiders))
    bad(`${where}: reconsiders_event_id ${str(e, "reconsiders_event_id")} is no earlier event of the proposal`);
  // One result recorded for several proposals: each event after the first names it (SPEC §5).
  if (e["group_event_id"] !== null) {
    const first = references.group;
    const decides = statuses?.find((s) => s.id === e["status_id"] && s.applies_to.includes("proposal"))?.decided === true;
    if (e["event_kind"] !== "status" || e["reconsiders_event_id"] !== null || targetProposal?.["parent_id"] != null || !decides)
      bad(`${where}: group_event_id belongs to a decision on a top-level proposal`);
    else if (
      !first ||
      first["group_event_id"] !== null ||
      first["reconsiders_event_id"] !== null ||
      (first["id"] as number) >= (e["id"] as number) ||
      // Undo looks no further than that for the rest of it.
      (e["id"] as number) >= (first["id"] as number) + MAX_GROUP ||
      first["proposal_id"] === e["proposal_id"] ||
      references.sibling ||
      GROUP_SHARES.some((k) => first[k] !== e[k])
    )
      bad(`${where}: group_event_id ${str(e, "group_event_id")} is no first event of the same result`);
  }
  // A placement moves a standing decision within the report; a correction fixes the count of a decision or a placement vote; a hold-undone takes a hold-over back (SPEC §5).
  const kind = e["event_kind"];
  const aims = e["target_event_id"];
  const blank = (k: string) => typeof e[k] !== "string" || (e[k] as string).trim() === "";
  if ((aims !== null) !== (kind === "placement" || kind === "correction" || kind === "hold-undone" || kind === "outcome"))
    bad(`${where}: target_event_id belongs to a placement, a correction, a hold taken back or an outcome`);
  else if (aims !== null) {
    const aimed = references.aimed;
    if (!((aims as number) < (e["id"] as number) && aimed !== undefined && idOf(aimed, ["set_id", "proposal_id"]) === key))
      bad(`${where}: target_event_id ${str(e, "target_event_id")} is no earlier event of the proposal`);
    else if (
      kind === "placement" &&
      !(
        aimed?.["event_kind"] === "status" &&
        aimed["reconsiders_event_id"] === null &&
        statuses?.find((s) => s.id === aimed["status_id"] && s.applies_to.includes("proposal"))?.decided === true
      )
    )
      bad(`${where}: a placement targets a decision`);
    else if (kind === "placement" && e["bound_rev"] !== aimed?.["bound_rev"]) bad(`${where}: a placement is bound to the decided wording`);
    else if (
      kind === "correction" &&
      !(
        (aimed?.["event_kind"] === "status" || aimed?.["event_kind"] === "placement") &&
        (aimed["tally_json"] !== null || aimed["roll_json"] !== null)
      )
    )
      bad(`${where}: a correction corrects a recorded count`);
    else if (kind === "hold-undone" && aimed["event_kind"] !== "held-over")
      bad(`${where}: target_event_id ${str(e, "target_event_id")} is no earlier hold-over of the proposal`);
    else if (kind === "outcome" && aimed["event_kind"] !== "cycle-closed") bad(`${where}: an outcome belongs to the close of its proposal`);
    else if (kind === "hold-undone" && references.twice) bad(`${where}: takes back a hold that is already taken back`);
  }
  // A held-over item names the later date it was put off to and why (SPEC §5), as the hold-over route requires.
  if (kind === "held-over" && (!isDate(e["held_to"]) || !isDate(e["recorded_date"]) || e["held_to"] < e["recorded_date"] || blank("note")))
    bad(`${where}: a held-over item names a date no earlier than the meeting, and a note`);
  if (kind !== "held-over" && e["held_to"] !== null) bad(`${where}: held_to belongs to a held-over item and to nothing else`);
  const manner = e["tally_json"] !== null || e["roll_json"] !== null || e["without_objection"] === 1 || e["consensus"] === 1;
  if (kind === "outcome" && blank("note")) bad(`${where}: an outcome says what became of the proposal`);
  if (kind !== "placement" && (e["question"] !== null || e["placement"] !== null || e["carried"] !== null))
    bad(`${where}: a placement states its question, placement and outcome, and nothing else does`);
  if (
    (kind === "placement") !==
    (["primary", "reserve", "cut"].includes(e["placement"] as string) &&
      (e["carried"] === 0 || e["carried"] === 1) &&
      !blank("question") &&
      manner)
  )
    bad(`${where}: a placement states its question, placement and outcome, and nothing else does`);
  if (kind === "placement" && targetProposal?.["parent_id"] !== null) bad(`${where}: a placement belongs to a proposal, not an amendment`);
  if (kind === "placement" && (e["bound_rev"] === null || e["reconsiders_event_id"] !== null || e["as_amended"] !== 0))
    bad(`${where}: a placement is bound to the decided wording`);
  if (
    kind === "correction" &&
    (blank("note") ||
      blank("ballot") ||
      e["tally_json"] === null ||
      e["without_objection"] !== 0 ||
      e["consensus"] !== 0 ||
      e["as_amended"] !== 0 ||
      e["reconsiders_event_id"] !== null ||
      e["bound_rev"] !== null)
  )
    bad(`${where}: a correction carries a reason, a source and a count, and nothing else of a vote`);
}

export function checkBackupRationale(
  where: string,
  r: Row,
  owner: Row | undefined,
  decision: Row | undefined,
  before: Row | undefined,
  statuses: StatusConfig[] | undefined,
  bad: Bad,
): void {
  const key = idOf(r, ["set_id", "proposal_id"]);
  if (owner?.["number"] == null || owner["parent_id"] !== null) bad(`${where}: belongs to no top-level filed proposal`);
  const decides =
    decision &&
    idOf(decision, ["set_id", "proposal_id"]) === key &&
    decision["event_kind"] === "status" &&
    decision["reconsiders_event_id"] === null &&
    statuses?.find((st) => st.id === decision["status_id"] && st.applies_to.includes("proposal"))?.decided === true;
  if (!decides) bad(`${where}: decision_id ${str(r, "decision_id")} is no decision of the proposal`);
  else if (decision["bound_rev"] !== r["bound_rev"])
    bad(`${where}: bound_rev ${str(r, "bound_rev")} is not the revision its decision voted`);
  if (!text(r["heading"], 80) || str(r, "heading").includes("\n")) bad(`${where}: heading is not one line`);
  if (!text(r["text"], 10_000)) bad(`${where}: text is blank or too long`);
  named(`${where}: submitter_name`, r["submitter_name"], bad);
  for (const k of ["submitter_fingerprint", "acceptor_fingerprint", "decliner_fingerprint"])
    if (r[k] !== null && !HEX64.test(str(r, k))) bad(`${where}: ${k} is not 64 hex digits`);
  if ((r["acceptor_name"] === null) !== (r["accepted_at"] === null) || (r["acceptor_fingerprint"] !== null && r["acceptor_name"] === null))
    bad(`${where}: acceptor and acceptance time go together`);
  if (r["acceptor_name"] !== null) named(`${where}: acceptor_name`, r["acceptor_name"], bad);
  if ((r["decliner_name"] === null) !== (r["declined_at"] === null) || (r["decliner_fingerprint"] !== null && r["decliner_name"] === null))
    bad(`${where}: decliner and decline time go together`);
  if (r["decliner_name"] !== null) named(`${where}: decliner_name`, r["decliner_name"], bad);
  if (r["accepted_at"] !== null && r["declined_at"] !== null) bad(`${where}: accepted and declined cannot both be`);
  const prev = r["previous_accepted_id"];
  if (prev !== null) {
    if (
      !before ||
      (prev as number) >= (r["id"] as number) ||
      before["accepted_at"] === null ||
      idOf(before, ["set_id", "proposal_id"]) !== key ||
      before["decision_id"] !== r["decision_id"] ||
      before["heading"] !== r["heading"]
    )
      bad(`${where}: previous_accepted_id ${str(r, "previous_accepted_id")} is no earlier acceptance for the same decision and heading`);
  }
}

export function checkBackupComment(where: string, c: Row, target: Row | undefined, hasIdea: boolean, replyOk: boolean, bad: Bad): void {
  if (c["reply_to"] !== null && (c["committee_only"] !== 0 || !replyOk))
    bad(`${where}: reply_to ${str(c, "reply_to")} is no earlier public comment on the proposal`);
  if (c["withdrawn_at"] !== null && (c["committee_only"] !== 0 || !isInstant(c["withdrawn_at"])))
    bad(`${where}: withdrawn_at is not the time a public comment was withdrawn`);
  if (c["committee_only"] === 1) {
    if (!hasIdea || !IDEA_ID.test(str(c, "reply_id")) || !text(c["body"], 20_000) || c["quote"] !== null)
      bad(`${where}: invalid private reply`);
  } else {
    if (target?.["number"] == null) bad(`${where}: belongs to no filed proposal`);
    if (!text(c["body"], 20_000) || (c["quote"] !== null && !text(c["quote"], 5_000))) bad(`${where}: invalid body or quote`);
  }
  named(`${where}: author_name`, c["author_name"], bad);
}

/** The changes of a revision whose changes_json is not yet known to be well formed: none when it is not. */
export function safeChanges(r: Row): Change[] {
  try {
    const c = JSON.parse(str(r, "changes_json")) as Change[];
    return Array.isArray(c) ? c.filter((x) => isObj(x) && typeof x.docId === "string" && typeof x.text === "string") : [];
  } catch {
    return [];
  }
}

export const visibilityRank = (visibility: unknown): number => ["private", "redacted", "public"].indexOf(String(visibility));

/**
 * The archive's organization, with the live site's time zone when the archive names none: setup gave it to the new site, and a backup from before
 * there was one would otherwise clear it (SPEC §15). Bound twice.
 */
const ORGANIZATION =
  "json_patch(CASE WHEN json_extract(organization_json, '$.timeZone') IS NULL OR json_extract(?, '$.timeZone') IS NOT NULL THEN '{}' " +
  "ELSE json_object('timeZone', json_extract(organization_json, '$.timeZone')) END, ?)";

export function restorePreamble(ctx: Ctx, settings: Row, live: number, liveVisibility: unknown): D1Statement[] {
  const { db, member, now } = ctx;
  // When the Access settings are there the restore sets the sign-in marker, so it waits for any check that is running: that check read the
  // old tables and would clear the marker this sets.
  return [
    adminGuard(db, member.fingerprint),
    // Nothing has been written since the version read above: a write that landed would be replaced unseen.
    guard(db, "(SELECT data_version FROM instance_settings WHERE id = 1) = ?", live),
    // Machine reviews and their usage counts are not in the archive: a restore clears them; review_settings stays as it is,
    // except when the archive closes an open instance to private, where review turns off until an admin confirms the private warning.
    db.prepare("DELETE FROM rankings"),
    db.prepare("DELETE FROM meeting_now"),
    db.prepare("DELETE FROM reviews"),
    db.prepare("DELETE FROM review_usage"),
    // The members tables are replaced and the Access policy is not: the sign-in list may now be out of step, which Admin says until a clean
    // check (SPEC §10). Only when the Access settings are there: otherwise there is no policy, and no check could clear it. The lease is
    // not the archive's, so it stays as it is.
    ...(ctx.deps.access ? [markDriftStatement(db, "restore", now)] : []),
    ...(settings["visibility"] === "private" && liveVisibility !== "private"
      ? [db.prepare("UPDATE review_settings SET enabled = 0, confirmed_host = NULL WHERE id = 1")]
      : []),
    // The stored snapshot is derived from what is being replaced: dropped, not left to age out. Edit lists too, not left to the FK cascade.
    db.prepare("DELETE FROM snapshot_edits"),
    db.prepare("DELETE FROM snapshot_body"),
    db.prepare("DELETE FROM snapshot_paths"),
    // Not the log: restoring an old backup would otherwise erase the record of everything since (SPEC §20).
    ...[...NAMES]
      .reverse()
      .filter((k) => k !== "auditLog")
      .map((k) => db.prepare(`DELETE FROM ${TABLES[k]!.sql}`)),
    db
      .prepare(
        `UPDATE instance_settings SET visibility = ?, easter_eggs = ?, organization_json = ${ORGANIZATION}, branding_json = ?, minority_report_json = ?, data_version = MAX(data_version, ?) + 1, updated_at = ? WHERE id = 1`,
      )
      .bind(
        settings["visibility"],
        settings["easter_eggs"],
        settings["organization_json"],
        settings["organization_json"],
        settings["branding_json"],
        settings["minority_report_json"],
        settings["data_version"],
        now,
      ),
  ];
}
