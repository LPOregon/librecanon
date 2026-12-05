// POST /api/admin/export and POST /api/admin/restore (SPEC.md §7, Portable backups; §10, §20). Admin only (a route flag in write.ts).
// The archive is the tables as they are, with the columns they have, so a restore is a replacement and never a migration.
// Restore checks the whole archive in memory first (shape, hashes, keys between tables, the status and lock each proposal's events
// derive) and then replaces the instance in ONE db.batch: a request refused by a check changes nothing, and a lost race fails whole.
import { deriveState, type EventKind, type StatusConfig } from "../src/core/deriveState";
import { applySuggestion } from "../src/core/edit/suggestionTarget";
import { cycleArchiveOf, originText, type CycleArchive } from "../src/core/newTerm";
import { branding, minorityRule, organization } from "../src/core/instanceSettings";
import { isSafeName } from "../src/core/members";
import { validateSetConfig } from "../src/core/setConfig";
import { IDEA_ID } from "../src/core/passageIdeas";
import { excerptOf, parseRange, parseSuggestionRange } from "./passageIdeas";
import { markDriftStatement, withLease } from "./signInState";
import { BACKUP_FORMAT, BACKUP_PAGE_BYTES, BACKUP_TABLES, MAX_BACKUP_ROW_BYTES } from "../src/core/backupFile";
import { BACKUP_FORMAT_V } from "../src/core/snapshot";
import { adminGuard, lost, problems } from "./admin";
import type { D1, D1Statement } from "./d1";
import { sha256Hex } from "../src/core/hash";
import { MAX_CHAIN, PROPOSAL_ID, parseBlanks } from "./propose";
import { editionDoc, refuse } from "./read";
import { HIDDEN, SET_ID, byteLength, clockOf, commit, created, guard, isObj, oneLine, readVersion, text, type Ctx } from "./writeKit";

export const MAX_BACKUP_BYTES = 10_000_000;
// Admin adds this field when a restore would open the destination to a wider audience.
export function fitsRestoreRequest(archiveBytes: number, visibility: unknown): boolean {
  const confirmationBytes = visibility === "private" ? 0 : ',"confirmOpen":true'.length;
  return archiveBytes + confirmationBytes <= MAX_BACKUP_BYTES;
}

const MAX_PROBLEMS = 50;
const MAX_ECHO = 300; // characters of a problem: an archive value in it is cut, so a huge id cannot make a huge refusal
export const MAX_ROW = MAX_BACKUP_ROW_BYTES; // bytes: what a D1 row holds
const MAX_TEXT = 1_000_000; // bytes of one document, as import-set takes
export const MAX_NUMBER = 9_999_999_999; // the routes match [1-9]\d{0,9}
export const MAX_VERSION = 2 ** 52; // past this, adding one is no longer exact

type Row = Record<string, unknown>;
/** text or integer, `?` when null is allowed. */
type Kind = "t" | "t?" | "i" | "i?";
type Cols = Record<string, Kind>;
type Table = { sql: string; pk: string[]; order?: string[]; cols: Cols };

/** instance_settings is one row, `id = 1`, which the schema inserts: restore updates it. */
export const SETTINGS: Cols = { visibility: "t", easter_eggs: "i", organization_json: "t", branding_json: "t", minority_report_json: "t", data_version: "i", updated_at: "t" };
/** In the order rows are written (parents first); deletes run the other way. Keys are the archive's names. */
export const TABLES: Record<string, Table> = {
  sets: { sql: "sets", pk: ["id"], cols: { id: "t", sort_order: "i", config_json: "t", new_term_json: "t?", updated_at: "t" } },
  documents: { sql: "documents", pk: ["set_id", "id"], cols: { set_id: "t", id: "t", sort_order: "i", title: "t", kind: "t?", source: "t?", adopted: "t?", amendment_rules_json: "t", default_rule_json: "t?", text: "t", sha: "t" } },
  baseTexts: { sql: "base_texts", pk: ["set_id", "doc_id", "sha"], cols: { set_id: "t", doc_id: "t", sha: "t", text: "t" } },
  members: { sql: "members", pk: ["fingerprint"], order: ["id"], cols: { id: "i", fingerprint: "t", name: "t", admin: "i", created_at: "t", founding: "t?" } },
  memberRoles: { sql: "member_roles", pk: ["fingerprint", "set_id"], cols: { fingerprint: "t", set_id: "t", role: "t" } },
  proposals: { sql: "proposals", pk: ["set_id", "id"], order: ["number"], cols: { set_id: "t", id: "t", number: "i?", filed_rev: "i?", cycle: "t", parent_id: "t?", proposer_fingerprint: "t?", proposer_name: "t", status_id: "t", state: "t", lock_state: "t", current_rev: "i", passed_first: "t?", created_at: "t", updated_at: "t" } },
  proposalRevisions: {
    sql: "proposal_revisions",
    pk: ["set_id", "proposal_id", "rev"],
    cols: { set_id: "t", proposal_id: "t", rev: "i", editor_fingerprint: "t?", editor_name: "t", reason: "t", title: "t", sections_json: "t", blanks_json: "t", alternatives_json: "t", condition_text: "t?", origin_text: "t?", report_number: "t?", changes_json: "t", created_at: "t" },
  },
  passageIdeas: { sql: "passage_ideas", pk: ["idea_id"], cols: { idea_id: "t", set_id: "t", proposal_id: "t", doc_id: "t", base_sha: "t", start_line: "i", end_line: "i", question: "t", resolved_by: "t?", resolved_at: "t?" } },
  passageSuggestions: { sql: "passage_suggestions", pk: ["suggestion_id"], order: ["rowid"], cols: { suggestion_id: "t", set_id: "t", proposal_id: "t", source_rev: "i", doc_id: "t", source_sha: "t", start_line: "i", end_line: "i", start_column: "i?", end_column: "i?", excerpt: "t", replacement: "t", author_fingerprint: "t", author_name: "t", created_at: "t", reviewed_by: "t?", reviewed_at: "t?", applied_rev: "i?", offered_id: "t?" } },
  minorityReports: { sql: "minority_reports", pk: ["set_id", "proposal_id"], cols: { set_id: "t", proposal_id: "t", for_id: "t", declarer_fingerprint: "t?", declarer_name: "t?", created_at: "t" } },
  minoritySigners: { sql: "minority_signers", pk: ["set_id", "proposal_id", "fingerprint"], cols: { set_id: "t", proposal_id: "t", fingerprint: "t", name: "t", note: "t?", created_at: "t" } },
  comments: { sql: "comments", pk: ["id"], cols: { id: "i", set_id: "t", proposal_id: "t", author_fingerprint: "t?", author_name: "t", quote: "t?", body: "t", committee_only: "i", reply_id: "t?", created_at: "t" } },
  statusEvents: {
    sql: "status_events",
    pk: ["id"],
    cols: { id: "i", set_id: "t", proposal_id: "t", status_id: "t", event_kind: "t", bound_rev: "i?", from_rev: "i?", recorder_fingerprint: "t?", recorder_name: "t", recorded_date: "t?", note: "t?", ballot: "t?", tally_json: "t?", roll_json: "t?", without_objection: "i", consensus: "i", as_amended: "i", reconsiders_event_id: "i?", target_event_id: "i?", placement: "t?", carried: "i?", question: "t?", created_at: "t" },
  },
  reportRationales: {
    sql: "report_rationales",
    pk: ["id"],
    cols: { id: "i", set_id: "t", proposal_id: "t", decision_id: "i", bound_rev: "i", heading: "t", text: "t", submitter_fingerprint: "t?", submitter_name: "t", submitted_at: "t", previous_accepted_id: "i?", acceptor_fingerprint: "t?", acceptor_name: "t?", accepted_at: "t?" },
  },
  editions: { sql: "editions", pk: ["set_id", "slug"], cols: { set_id: "t", slug: "t", title: "t", designation: "t", published_by_name: "t", published_at: "t", snapshot_json: "t" } },
};
const NAMES = BACKUP_TABLES;

export const backupResponse = (body: Record<string, unknown>): Response =>
  Response.json(body, { headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });

/** Fails its batch when the legacy archive would pass the restore limit, so the reads after it never load such a record. */
function exportSizeGuard(db: D1, now: string): D1Statement {
  // Never above the written size: a value too big to quote safely in SQL counts unescaped, and the finished file is checked again.
  const jsonBytes = (cols: Cols) => {
    const fields = Object.entries(cols);
    const overhead = 2 + fields.length - 1 + fields.reduce((total, [key]) => total + byteLength(JSON.stringify(key)) + 1, 0);
    return `(${overhead} + ${fields.map(([key]) => `CASE WHEN coalesce(octet_length(${key}), 0) <= 300000 THEN octet_length(json_quote(${key})) ELSE octet_length(${key}) + 2 END`).join(" + ")})`;
  };
  const envelope = JSON.stringify({ format: BACKUP_FORMAT, v: BACKUP_FORMAT_V, exportedAt: now, instanceSettings: {}, ...Object.fromEntries(NAMES.map((k) => [k, []])) });
  const arrays = NAMES.map((k) => `(SELECT coalesce(sum(${jsonBytes(TABLES[k]!.cols)} + 1) - 1, 0) FROM ${TABLES[k]!.sql})`);
  const settings = `(SELECT ${jsonBytes(SETTINGS)} + CASE WHEN visibility = 'private' THEN 0 ELSE ? END FROM instance_settings WHERE id = 1)`;
  return guard(db, `? + ${settings} + ${arrays.join(" + ")} <= ?`, byteLength(envelope) - 2, ',"confirmOpen":true'.length, MAX_BACKUP_BYTES);
}

export function pageSizeExpression(columns: Record<string, string>): string {
  return Object.entries(columns).map(([key, kind]) =>
    kind[0] === "t"
      ? '(' + (key.length + 8) + ' + CASE WHEN coalesce(octet_length(' + key + '), 0) <= 300000 '
        + 'THEN octet_length(json_quote(' + key + ')) ELSE 6 * octet_length(' + key + ') + 2 END)'
      : String(key.length + 25),
  ).join(" + ");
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
export const pageRange = (column: string, page: string[]): [string, (string | null)[]] =>
  [column + " BETWEEN CAST(? AS INTEGER) AND CAST(? AS INTEGER)", [page[0] ?? null, page.at(-1) ?? null]];

const tooLarge = (): Response => problems(409, "invalid-archive", ["Backup exceeds the 10 MB restore limit."]);

/** POST /api/admin/export: the whole instance as one download. Every table is read in ONE batch, so the archive is one moment of it. */
// Legacy JSON endpoint. Admin uses the bounded export and restore endpoints for larger files.
export async function exportArchive({ db, now, member }: Ctx): Promise<Response> {
  const select = (sql: string, cols: Cols, order: string[], where = "") => db.prepare(`SELECT ${Object.keys(cols).join(", ")} FROM ${sql}${where} ORDER BY ${order.join(", ")}`);
  const read = await commit(db, [exportSizeGuard(db, now), select("instance_settings", SETTINGS, ["id"], " WHERE id = 1"), ...NAMES.map((k) => select(TABLES[k]!.sql, TABLES[k]!.cols, TABLES[k]!.order ?? TABLES[k]!.pk))]);
  if (read.conflict) return tooLarge(); // the guard is the only statement here that can fail so
  const out = read.results.slice(1) as Array<{ results: Row[] }>;
  const settings = out[0]?.results[0];
  if (!settings) throw new Error("instance_settings row is missing");
  const archive = { format: BACKUP_FORMAT, v: BACKUP_FORMAT_V, exportedAt: now, instanceSettings: settings, ...Object.fromEntries(NAMES.map((k, i) => [k, out[i + 1]?.results ?? []])) };
  const serialized = JSON.stringify(archive);
  if (!fitsRestoreRequest(byteLength(serialized), settings["visibility"])) return tooLarge();
  const { list, lockout } = await check(archive, member.fingerprint);
  if (lockout) return refuse(409, "no-admin-in-archive");
  if (list.length) return problems(409, "invalid-archive", list);
  return new Response(serialized, {
    headers: { "content-type": "application/json", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-disposition": `attachment; filename="librecanon-backup-${now.slice(0, 10)}.json"` },
  });
}

const str = (r: Row, k: string): string => String(r[k]);
const idOf = (r: Row, cols: readonly string[]): string => cols.map((c) => str(r, c)).join("/");
export const HEX64 = /^[0-9a-f]{64}$/;

export function normalizeBackupRow(table: string, row: unknown): unknown {
  return table === "passageSuggestions" && isObj(row) && !("start_column" in row) && !("end_column" in row)
    ? { ...row, start_column: null, end_column: null } : row;
}

/** The row has exactly these columns, of these types (and JSON where a column is `*_json`). */
export function shapeOk(where: string, r: unknown, cols: Cols, bad: (m: string) => void): r is Row {
  if (!isObj(r)) return (bad(`${where} must be an object`), false);
  let ok = true;
  const no = (m: string) => ((ok = false), bad(`${where} ${m}`));
  for (const k of Object.keys(r)) if (!Object.hasOwn(cols, k)) no(`has an unknown column ${k}`);
  if (Object.values(r).reduce<number>((n, v) => n + (typeof v === "string" ? byteLength(v) : 0), 0) > MAX_ROW) no("is over 2 MB, more than a database row holds");
  for (const [c, kind] of Object.entries(cols)) {
    if (!Object.hasOwn(r, c)) {
      no(`has no column ${c}`);
      continue;
    }
    const v = r[c];
    const nullable = kind.endsWith("?");
    if (v === null ? !nullable : kind[0] === "t" ? typeof v !== "string" : !Number.isSafeInteger(v)) no(`.${c} must be ${kind[0] === "t" ? "text" : "an integer"}${nullable ? " or null" : ""}`);
    else if (typeof v === "string" && c.endsWith("_json")) {
      try {
        JSON.parse(v);
      } catch {
        no(`.${c} is not JSON`);
      }
    }
  }
  return ok;
}

type Change = { docId: string; baseSha: string; text: string };

const isText = (v: unknown): v is string => typeof v === "string";
const isCount = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0;
/** The shapes the readers (the snapshot assembler and redaction) take for granted: a column that parses is not yet a column they can read. */
/** An archive row's JSON holds exactly the keys the writers make: an extra key would be served to anonymous readers as it stands (#96 U4). */
export const onlyKeys = (o: object, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));
export const sectionsOk = (v: unknown): boolean => Array.isArray(v) && v.every((x) => isObj(x) && onlyKeys(x, ["heading", "text"]) && isText(x["heading"]) && isText(x["text"]));
export const blanksOk = (v: unknown): boolean => isObj(v) && (Object.keys(v).length === 0 || parseBlanks(v) !== undefined);
// Exactly these keys: a count or a roll entry carries nothing else into the snapshot or a frozen edition.
const tallyOk = (v: unknown): boolean => isObj(v) && Object.keys(v).length === 3 && isCount(v["yes"]) && isCount(v["no"]) && isCount(v["abstain"]);
const rollOk = (v: unknown): boolean => Array.isArray(v) && v.every((x) => isObj(x) && Object.keys(x).length === 2 && isText(x["member"]) && isText(x["vote"]));
const parsed = (r: Row, k: string): unknown => (r[k] === null ? null : JSON.parse(str(r, k)));
/** The state a proposal's withdraw, restore, fold and cycle-closed events leave it in (the last of them counts; none means open). */
export const STATE_OF: Record<string, string> = { withdraw: "withdrawn", restore: "open", fold: "folded", "cycle-closed": "cycle-closed" };

type Bad = (message: string) => void;
const named = (where: string, value: unknown, bad: Bad) => isSafeName(value) || bad(`${where} is not a name the roster accepts`);

export function checkBackupEvent(where: string, e: Row, targetProposal: Row | undefined, statuses: StatusConfig[] | undefined,
  references: { bound: boolean; from: boolean; reconsiders: boolean; aimed?: Row }, bad: Bad): void {
  const key = idOf(e, ["set_id", "proposal_id"]);
  if (targetProposal?.["number"] == null) bad(`${where}: belongs to no filed proposal`);
  named(`${where}: recorder_name`, e["recorder_name"], bad);
  if ((e["tally_json"] !== null && !tallyOk(parsed(e, "tally_json"))) || (e["roll_json"] !== null && !rollOk(parsed(e, "roll_json")))) bad(`${where}: tally_json or roll_json is not a tally or a roll`);
  if (e["bound_rev"] !== null && (!references.bound || Number(e["bound_rev"]) < Number(targetProposal?.["filed_rev"]))) bad(`${where}: bound_rev ${str(e, "bound_rev")} is no revision of the proposal`);
  if (e["from_rev"] !== null && (!references.from || Number(e["from_rev"]) < Number(targetProposal?.["filed_rev"]))) bad(`${where}: from_rev ${str(e, "from_rev")} is no revision of the proposal`);
  // The same rules schema.sql's CHECKs hold a written row to (SPEC §5): a reported consensus carries no count, roll or consent, and agreed wording names the revision it replaced.
  const noVote = e["tally_json"] === null && e["roll_json"] === null && e["without_objection"] === 0;
  if (e["consensus"] === 1 && ((e["event_kind"] !== "status" && e["event_kind"] !== "placement") || e["reconsiders_event_id"] !== null || !noVote)) bad(`${where}: consensus belongs to a decision recorded with no count, roll call or consent`);
  if ((e["from_rev"] === null) !== (e["event_kind"] !== "agree")) bad(`${where}: from_rev belongs to agreed wording and to nothing else`);
  if (e["event_kind"] === "agree" && (!noVote || e["reconsiders_event_id"] !== null || e["as_amended"] !== 0 || e["bound_rev"] === null || e["from_rev"] === null || Number(e["bound_rev"]) <= Number(e["from_rev"]))) bad(`${where}: agreed wording names a later revision and carries no vote`);
  const target = e["reconsiders_event_id"];
  if (target !== null && !((target as number) < (e["id"] as number) && references.reconsiders)) bad(`${where}: reconsiders_event_id ${str(e, "reconsiders_event_id")} is no earlier event of the proposal`);
  // A placement moves a standing decision within the report; a correction fixes the count of a decision or a placement vote (SPEC §5).
  const kind = e["event_kind"];
  const aims = e["target_event_id"];
  const blank = (k: string) => typeof e[k] !== "string" || (e[k] as string).trim() === "";
  if ((aims !== null) !== (kind === "placement" || kind === "correction")) bad(`${where}: target_event_id belongs to a placement or a correction`);
  else if (aims !== null) {
    const aimed = references.aimed;
    if (!((aims as number) < (e["id"] as number) && aimed !== undefined && idOf(aimed, ["set_id", "proposal_id"]) === key)) bad(`${where}: target_event_id ${str(e, "target_event_id")} is no earlier event of the proposal`);
    else if (kind === "placement" && !(aimed?.["event_kind"] === "status" && aimed["reconsiders_event_id"] === null
      && statuses?.find((s) => s.id === aimed["status_id"] && s.applies_to.includes("proposal"))?.decided === true)) bad(`${where}: a placement targets a decision`);
    else if (kind === "placement" && e["bound_rev"] !== aimed?.["bound_rev"]) bad(`${where}: a placement is bound to the decided wording`);
    else if (kind === "correction" && !((aimed?.["event_kind"] === "status" || aimed?.["event_kind"] === "placement") && (aimed["tally_json"] !== null || aimed["roll_json"] !== null))) bad(`${where}: a correction corrects a recorded count`);
  }
  const manner = e["tally_json"] !== null || e["roll_json"] !== null || e["without_objection"] === 1 || e["consensus"] === 1;
  if ((kind === "placement") !== (["primary", "reserve", "cut"].includes(e["placement"] as string) && (e["carried"] === 0 || e["carried"] === 1) && !blank("question") && manner)) bad(`${where}: a placement states its question, placement and outcome, and nothing else does`);
  if (kind === "placement" && targetProposal?.["parent_id"] !== null) bad(`${where}: a placement belongs to a proposal, not an amendment`);
  if (kind === "placement" && (e["bound_rev"] === null || e["reconsiders_event_id"] !== null || e["as_amended"] !== 0)) bad(`${where}: a placement is bound to the decided wording`);
  if (kind === "correction" && e["roll_json"] !== null && e["tally_json"] !== null && rollOk(parsed(e, "roll_json")) && tallyOk(parsed(e, "tally_json"))) {
    const roll = parsed(e, "roll_json") as Array<{ vote: string }>;
    const tally = parsed(e, "tally_json") as Record<string, number>;
    if (["yes", "no", "abstain"].some((v) => roll.filter((r) => r.vote === v).length !== tally[v])) bad(`${where}: a correction's tally is not its roll's count`);
  }
  if (kind === "correction" && (blank("note") || blank("ballot") || e["tally_json"] === null || e["without_objection"] !== 0 || e["consensus"] !== 0 || e["as_amended"] !== 0 || e["reconsiders_event_id"] !== null || e["bound_rev"] !== null)) bad(`${where}: a correction carries a reason, a source and a count, and nothing else of a vote`);
}

export function checkBackupRationale(where: string, r: Row, owner: Row | undefined, decision: Row | undefined, before: Row | undefined,
  statuses: StatusConfig[] | undefined, bad: Bad): void {
  const key = idOf(r, ["set_id", "proposal_id"]);
  if (owner?.["number"] == null || owner["parent_id"] !== null) bad(`${where}: belongs to no top-level filed proposal`);
  const decides = decision && idOf(decision, ["set_id", "proposal_id"]) === key && decision["event_kind"] === "status" && decision["reconsiders_event_id"] === null
    && statuses?.find((st) => st.id === decision["status_id"] && st.applies_to.includes("proposal"))?.decided === true;
  if (!decides) bad(`${where}: decision_id ${str(r, "decision_id")} is no decision of the proposal`);
  else if (decision["bound_rev"] !== r["bound_rev"]) bad(`${where}: bound_rev ${str(r, "bound_rev")} is not the revision its decision voted`);
  if (!text(r["heading"], 80) || str(r, "heading").includes("\n")) bad(`${where}: heading is not one line`);
  if (!text(r["text"], 10_000)) bad(`${where}: text is blank or too long`);
  named(`${where}: submitter_name`, r["submitter_name"], bad);
  for (const k of ["submitter_fingerprint", "acceptor_fingerprint"]) if (r[k] !== null && !HEX64.test(str(r, k))) bad(`${where}: ${k} is not 64 hex digits`);
  if ((r["acceptor_name"] === null) !== (r["accepted_at"] === null) || (r["acceptor_fingerprint"] !== null && r["acceptor_name"] === null)) bad(`${where}: acceptor and acceptance time go together`);
  if (r["acceptor_name"] !== null) named(`${where}: acceptor_name`, r["acceptor_name"], bad);
  const prev = r["previous_accepted_id"];
  if (prev !== null) {
    if (!before || (prev as number) >= (r["id"] as number) || before["accepted_at"] === null || idOf(before, ["set_id", "proposal_id"]) !== key
        || before["decision_id"] !== r["decision_id"] || before["heading"] !== r["heading"]) bad(`${where}: previous_accepted_id ${str(r, "previous_accepted_id")} is no earlier acceptance for the same decision and heading`);
  }
}

export function checkBackupComment(where: string, c: Row, target: Row | undefined, hasIdea: boolean, bad: Bad): void {
  if (c["committee_only"] === 1) {
    if (!hasIdea || !IDEA_ID.test(str(c, "reply_id")) || !text(c["body"], 20_000) || c["quote"] !== null) bad(`${where}: invalid private reply`);
  } else if (target?.["number"] == null) bad(`${where}: belongs to no filed proposal`);
  named(`${where}: author_name`, c["author_name"], bad);
}

/** Everything wrong with the archive, found in memory before anything is written; `lockout` when the caller would not be an admin in it. */
async function check(a: Record<string, unknown>, caller: string): Promise<{ list: string[]; lockout?: true }> {
  const list: string[] = [];
  const bad = (m: string) => void (list.length < MAX_PROBLEMS && list.push(m.length > MAX_ECHO ? `${m.slice(0, MAX_ECHO)}…` : m));
  if (a["format"] !== BACKUP_FORMAT || a["v"] !== BACKUP_FORMAT_V) bad(`format must be "${BACKUP_FORMAT}" with v ${BACKUP_FORMAT_V}`);
  if (typeof a["exportedAt"] !== "string") bad("exportedAt must be text");
  const settingsOk = shapeOk("instanceSettings", a["instanceSettings"], SETTINGS, bad);
  if (settingsOk) {
    const st = a["instanceSettings"] as Row;
    if ((st["data_version"] as number) < 0 || (st["data_version"] as number) > MAX_VERSION) bad("instanceSettings.data_version is out of range");
    // The settings endpoint's own rules: a value written here reaches readers like one written there (accent into a stylesheet, a logo into an image).
    for (const [k, check] of [["minority_report_json", minorityRule], ["organization_json", organization], ["branding_json", branding]] as const) if (check(JSON.parse(str(st, k))) === undefined) bad(`instanceSettings.${k} does not pass the settings rules`);
  }
  const rows: Record<string, Row[]> = {};
  for (const [k, t] of Object.entries(TABLES)) {
    const given = a[k];
    if (!Array.isArray(given)) {
      bad(`${k} must be a list`);
      continue;
    }
    const compatible = k === "passageSuggestions" ? given.map((row) => normalizeBackupRow(k, row)) : given;
    rows[k] = compatible.filter((r, i) => shapeOk(`${k}[${i}]`, r, t.cols, bad));
  }
  if (list.length) return { list }; // later checks read these rows as what they claim to be

  const R = (k: string): Row[] => rows[k]!;
  if (!R("members").some((m) => m["fingerprint"] === caller && m["admin"] === 1)) return { list, lockout: true };

  for (const [k, t] of Object.entries(TABLES)) {
    const seen = new Set<string>();
    for (const r of R(k)) {
      const id = idOf(r, t.pk);
      if (seen.has(id)) bad(`${k}: ${id} appears twice`);
      seen.add(id);
    }
  }
  const numbers = new Set<unknown>();
  for (const p of R("proposals")) {
    if (p["number"] === null) continue;
    if (numbers.has(p["number"])) bad(`proposals: number ${str(p, "number")} is used twice`);
    numbers.add(p["number"]);
  }

  const statuses = new Map<string, StatusConfig[]>();
  const configDocs = new Map<string, string[]>();
  const receipts = new Map<string, CycleArchive>();
  for (const s of R("sets")) {
    let raw: unknown;
    try {
      raw = JSON.parse(str(s, "config_json"));
    } catch {
      /* shapeOk made sure it parses */
    }
    const checked = validateSetConfig(raw);
    if (s["new_term_json"] !== null) {
      const receipt = cycleArchiveOf(parsed(s, "new_term_json"));
      if (!receipt) bad(`sets: ${str(s, "id")} has an invalid new-term receipt`);
      else receipts.set(str(s, "id"), receipt);
    }
    const config = checked.config;
    if (config && config.id === s["id"]) {
      statuses.set(str(s, "id"), config.statuses as StatusConfig[]);
      configDocs.set(str(s, "id"), (config.documents as Array<{ id: string }>).map((d) => d.id));
    }
    else bad(`sets: ${str(s, "id")} does not hold a valid v2 config${checked.errors?.length ? ` (${checked.errors.slice(0, 3).join("; ")})` : ""}`);
  }
  const hasSet = (where: string, set: unknown) => statuses.has(String(set)) || bad(`${where} set ${String(set)} is not in the archive`);
  const named = (where: string, v: unknown) => isSafeName(v) || bad(`${where} is not a name the roster accepts`);

  const documents = new Map<string, Row>();
  for (const [i, d] of R("documents").entries()) {
    hasSet(`documents[${i}]`, d["set_id"]);
    documents.set(idOf(d, ["set_id", "id"]), d);
    if ((await sha256Hex(str(d, "text"))) !== d["sha"]) bad(`documents: ${idOf(d, ["set_id", "id"])} text does not match its hash`);
    if (HIDDEN.test(str(d, "text"))) bad(`documents: ${idOf(d, ["set_id", "id"])} text holds a text-direction control or a tag character`);
    if (byteLength(str(d, "text")) > MAX_TEXT) bad(`documents: ${idOf(d, ["set_id", "id"])} is longer than ${MAX_TEXT} bytes`);
  }
  // A set holds exactly the documents its config lists (import-set never removes one).
  for (const [set, ids] of configDocs) for (const id of ids) documents.has(`${set}/${id}`) || bad(`documents: ${set}/${id} is listed by the set's config and missing`);
  for (const key of documents.keys()) (configDocs.get(key.split("/")[0]!) ?? []).includes(key.slice(key.indexOf("/") + 1)) || bad(`documents: ${key} is not listed by the set's config`);
  const baseKeys = new Map<string, string>();
  for (const b of R("baseTexts")) {
    const id = idOf(b, TABLES["baseTexts"]!.pk);
    if (!documents.has(idOf(b, ["set_id", "doc_id"]))) bad(`baseTexts: ${id} belongs to no document`);
    if ((await sha256Hex(str(b, "text"))) !== b["sha"]) bad(`baseTexts: ${id} text does not match its hash`);
    if (HIDDEN.test(str(b, "text"))) bad(`baseTexts: ${id} text holds a text-direction control or a tag character`);
    baseKeys.set(id, str(b, "text"));
  }
  for (const [id, d] of documents) baseKeys.has(`${id}/${str(d, "sha")}`) || bad(`baseTexts: ${id} has no entry for its current text`);

  const fingerprints = new Set<string>();
  const memberIds = new Set<unknown>();
  for (const [i, m] of R("members").entries()) {
    if (!HEX64.test(str(m, "fingerprint"))) bad(`members[${i}]: fingerprint is not 64 hex digits`);
    // The id is the handle the roster hands the browser: a positive whole number, never shared by two people.
    if (!Number.isSafeInteger(m["id"]) || (m["id"] as number) < 1 || (m["id"] as number) > MAX_VERSION) bad(`members[${i}]: id is not a positive whole number the roster can count past`);
    if (memberIds.has(m["id"])) bad(`members[${i}]: id ${str(m, "id")} is used twice`);
    memberIds.add(m["id"]);
    named(`members[${i}]: name`, m["name"]);
    if (m["founding"] !== null && m["founding"] !== "" && !SET_ID.test(str(m, "founding"))) bad(`members[${i}]: founding is not empty or a set id`);
    fingerprints.add(str(m, "fingerprint"));
  }
  for (const [i, r] of R("memberRoles").entries()) {
    hasSet(`memberRoles[${i}]`, r["set_id"]);
    fingerprints.has(str(r, "fingerprint")) || bad(`memberRoles[${i}]: fingerprint belongs to no member`);
  }
  for (const [i, e] of R("editions").entries()) {
    hasSet(`editions[${i}]`, e["set_id"]);
    named(`editions[${i}]: published_by_name`, e["published_by_name"]);
    try {
      const edition = editionDoc(e, str(e, "set_id"), str(e, "slug"), true);
      for (const [sha, text] of Object.entries(edition.baseTexts)) {
        if (await sha256Hex(text) !== sha) throw new Error("edition base does not match its hash");
      }
    } catch {
      bad(`editions[${i}]: snapshot_json is not a frozen edition the reader can open`);
    }
  }

  // A proposal's parent is an earlier proposal (a number is taken at creation), so the order is also the order to insert in.
  const proposals = [...R("proposals")].sort((x, y) => Number(x["number"]) - Number(y["number"]));
  const byKey = new Map<string, Row>();
  const revisions = new Map<string, Row[]>();
  for (const r of R("proposalRevisions")) revisions.set(idOf(r, ["set_id", "proposal_id"]), [...(revisions.get(idOf(r, ["set_id", "proposal_id"])) ?? []), r]);
  const depth = new Map<string, number>();
  for (const p of proposals) {
    const key = idOf(p, ["set_id", "id"]);
    hasSet(`proposals: ${key}`, p["set_id"]);
    if (p["number"] === null) {
      if (!str(p, "id").startsWith("~") || !IDEA_ID.test(str(p, "id").slice(1)) || p["filed_rev"] !== null || p["parent_id"] !== null || p["state"] !== "open" || p["lock_state"] !== "draft") bad(`proposals: ${key} is not a preparatory item`);
    } else {
      if (!PROPOSAL_ID.test(str(p, "id")) || (p["parent_id"] !== null && !PROPOSAL_ID.test(str(p, "parent_id")))) bad(`proposals: ${key} is not an id a proposal can have`);
      if ((p["number"] as number) < 1 || (p["number"] as number) > MAX_NUMBER) bad(`proposals: ${key} has number ${str(p, "number")}, which no route can reach`);
      if (p["filed_rev"] === null || Number(p["filed_rev"]) < 1 || Number(p["filed_rev"]) > Number(p["current_rev"])) bad(`proposals: ${key} has an invalid filing revision`);
    }
    named(`proposals: ${key} proposer_name`, p["proposer_name"]);
    // Only New term's carry sets it, on a filed top-level proposal, to a cycle label (SPEC §5, §19).
    if (p["passed_first"] !== null && (p["parent_id"] !== null || p["number"] === null || oneLine(p["passed_first"], 200) === undefined)) bad(`proposals: ${key} has a passed_first that only a filed top-level proposal can have, as one line`);
    depth.set(key, p["parent_id"] === null ? 0 : (depth.get(`${str(p, "set_id")}/${str(p, "parent_id")}`) ?? 0) + 1);
    if (depth.get(key)! > MAX_CHAIN) bad(`proposals: ${key} is an amendment more than ${MAX_CHAIN} deep`);
    if (p["parent_id"] !== null && byKey.get(`${str(p, "set_id")}/${str(p, "parent_id")}`)?.["number"] == null) bad(`proposals: ${key} has parent ${str(p, "parent_id")}, which is not an earlier proposal of the set`);
    // The writers add current_rev + 1: revisions are 1..n with the last current, or the next edit would collide and fail for ever.
    const revs = (revisions.get(key) ?? []).map((r) => r["rev"] as number).sort((x, y) => x - y);
    if (revs.length === 0 || revs.some((n, i) => n !== i + 1) || p["current_rev"] !== revs.length) bad(`proposals: ${key} has current_rev ${str(p, "current_rev")}, but its revisions are [${revs.join(", ")}] (they must be 1..n with n current)`);
    byKey.set(key, p);
  }

  // Each revision's base must be findable, or a rebase of it could not be computed (SPEC §5, §6).
  const hashes = new Map<string, Promise<string>>();
  const hashOf = (text: string) => hashes.get(text) ?? (hashes.set(text, sha256Hex(text)), hashes.get(text)!);
  const changesOf = (r: Row): Change[] => JSON.parse(str(r, "changes_json")) as Change[];
  for (const r of R("proposalRevisions")) {
    const pkey = idOf(r, ["set_id", "proposal_id"]);
    const who = `proposal ${str(r, "proposal_id")} rev ${str(r, "rev")} (${str(r, "set_id")})`;
    if (!byKey.has(pkey)) {
      bad(`proposalRevisions: ${who} belongs to no proposal`);
      continue;
    }
    named(`proposalRevisions: ${who} editor_name`, r["editor_name"]);
    if (!sectionsOk(parsed(r, "sections_json")) || !blanksOk(parsed(r, "blanks_json")) || !(Array.isArray(parsed(r, "alternatives_json")) && (parsed(r, "alternatives_json") as unknown[]).every(isText))) bad(`proposalRevisions: ${who} has a body, blanks or alternatives the readers cannot take`);
    let changes: Change[];
    try {
      changes = changesOf(r);
      if (!Array.isArray(changes) || changes.some((c) => !isObj(c) || !onlyKeys(c, ["docId", "baseSha", "text"]) || [c.docId, c.baseSha, c.text].some((v) => typeof v !== "string") || HIDDEN.test(c.text))) throw new Error();
    } catch {
      bad(`proposalRevisions: ${who} changes_json is not a list of {docId, baseSha, text}`);
      continue;
    }
    for (const c of changes) {
      const base = `${str(r, "set_id")}/${c.docId}`;
      if (baseKeys.has(`${base}/${c.baseSha}`) || documents.get(base)?.["sha"] === c.baseSha) continue;
      let found = false;
      for (let anc = byKey.get(pkey)!["parent_id"], n = 0; anc !== null && !found && n < 100; n++) {
        const up = byKey.get(`${str(r, "set_id")}/${String(anc)}`);
        for (const rev of revisions.get(`${str(r, "set_id")}/${String(anc)}`) ?? []) {
          if (Number(rev["rev"]) < Number(up?.["filed_rev"])) continue;
          for (const ac of safeChanges(rev)) found ||= ac.docId === c.docId && (await hashOf(ac.text)) === c.baseSha;
        }
        anc = up ? up["parent_id"] : null;
      }
      found || bad(`proposalRevisions: ${who} was written on baseSha ${c.baseSha.slice(0, 8)} of ${c.docId}, which is no base text, document or ancestor revision`);
    }
  }

  const ideaKeys = new Set<string>();
  for (const [i, idea] of R("passageIdeas").entries()) {
    const key = idOf(idea, ["set_id", "proposal_id"]);
    const proposal = byKey.get(key);
    const uuid = str(idea, "idea_id");
    const range = parseRange({ docId: idea["doc_id"], sha: idea["base_sha"], start: idea["start_line"], end: idea["end_line"] });
    const original = range && baseKeys.get(`${str(idea, "set_id")}/${range.docId}/${range.sha}`);
    if (!proposal || proposal["parent_id"] !== null || !IDEA_ID.test(uuid) || ideaKeys.has(key)
        || (proposal["number"] === null ? proposal["id"] !== `~${uuid}` : Number(proposal["filed_rev"]) < 2)
        || !text(idea["question"], 20_000) || !range || original === undefined || !excerptOf(original, range)) {
      bad(`passageIdeas[${i}]: invalid proposal, identity or adopted anchor`);
    }
    if (idea["resolved_by"] !== null) named(`passageIdeas[${i}]: resolved_by`, idea["resolved_by"]);
    ideaKeys.add(key);
  }
  for (const [key, proposal] of byKey) {
    const filed = proposal["filed_rev"];
    if (!ideaKeys.has(key) && filed !== 1) bad(`proposals: ${key} has no passage idea for its private history`);
    if (filed !== null && filed !== 1) {
      const first = (revisions.get(key) ?? []).find((r) => r["rev"] === filed);
      if (first?.["reason"] !== "file" || safeChanges(first).length === 0) bad(`proposals: ${key} has no wording at filing`);
    }
  }
  for (const [i, s] of R("passageSuggestions").entries()) {
    const set = str(s, "set_id");
    const key = idOf(s, ["set_id", "proposal_id"]);
    const proposal = byKey.get(key);
    const revs = revisions.get(key) ?? [];
    const source = revs.find((r) => r["rev"] === s["source_rev"]);
    const applied = s["applied_rev"] === null || revs.some((r) => r["rev"] === s["applied_rev"]
      // An authorless proposal's accepting edit is the chair's (SPEC §9): there is no author to match.
      && ((r["reason"] === "edit" && r["editor_name"] === s["reviewed_by"] && r["created_at"] === s["reviewed_at"]
        && (proposal?.["proposer_fingerprint"] === null || r["editor_fingerprint"] === proposal?.["proposer_fingerprint"])) || r["reason"] === "agree"));
    const range = parseSuggestionRange({
      docId: s["doc_id"], sha: s["source_sha"], start: s["start_line"], end: s["end_line"],
      ...((s["start_column"] !== null || s["end_column"] !== null) && { startColumn: s["start_column"], endColumn: s["end_column"] }),
    });
    const offer = s["offered_id"] === null ? null : byKey.get(`${set}/${str(s, "offered_id")}`);
    if (!proposal || !source || !applied || !range || !IDEA_ID.test(str(s, "suggestion_id"))
        || !HEX64.test(str(s, "author_fingerprint")) || str(s, "replacement").length > 20_000 || str(s, "replacement").includes("\u0000")
        || (offer !== null && (offer?.["number"] == null || offer["parent_id"] !== s["proposal_id"] || s["reviewed_at"] !== null))) {
      bad(`passageSuggestions[${i}]: invalid target or revision references`);
      continue;
    }
    named(`passageSuggestions[${i}]: author_name`, s["author_name"]);
    if (s["reviewed_by"] !== null) named(`passageSuggestions[${i}]: reviewed_by`, s["reviewed_by"]);
    const own = safeChanges(source).find((c) => c.docId === range.docId);
    const adopted = baseKeys.get(`${set}/${range.docId}/${range.sha}`);
    let original = own ? (await hashOf(own.text) === range.sha ? own.text : undefined) : adopted;
    for (let ancestor = proposal["parent_id"], depth = 0; !own && !original && typeof ancestor === "string" && depth < MAX_CHAIN; depth++) {
      const up = byKey.get(`${set}/${ancestor}`);
      if (!up) break;
      for (const rev of revisions.get(`${set}/${ancestor}`) ?? []) {
        if (Number(rev["rev"]) < Number(up["filed_rev"])) continue;
        for (const c of safeChanges(rev)) if (c.docId === range.docId && await hashOf(c.text) === range.sha) original = c.text;
      }
      ancestor = up["parent_id"];
    }
    if (!original || applySuggestion(original, range, "")?.excerpt !== s["excerpt"]) bad(`passageSuggestions[${i}]: source excerpt does not match the archived text`);
  }

  // A declaration belongs to a proposal and answers another top-level proposal of the same set that is not itself a minority report (SPEC §5);
  // its declarer is a fingerprint with a name, or (an import's) neither.
  const declared = new Set(R("minorityReports").map((m) => idOf(m, ["set_id", "proposal_id"])));
  for (const [i, m] of R("minorityReports").entries()) {
    const key = idOf(m, ["set_id", "proposal_id"]);
    const owner = byKey.get(key);
    (owner?.["number"] != null && owner["parent_id"] === null) || bad(`minorityReports[${i}]: belongs to no filed top-level proposal`);
    const forKey = idOf({ set_id: m["set_id"], proposal_id: m["for_id"] }, ["set_id", "proposal_id"]);
    const target = byKey.get(forKey);
    (m["for_id"] !== m["proposal_id"] && target?.["number"] != null && target["parent_id"] === null && !declared.has(forKey)) || bad(`minorityReports[${i}]: for_id is no other top-level proposal of its set that is not itself a minority report`);
    // A minority report is not the committee's report, so it never holds a recommendation (SPEC §5, #96 U3).
    statuses.get(str(m, "set_id"))?.find((st) => st.id === owner?.["status_id"])?.["in_package"] !== true || bad(`minorityReports[${i}]: is a standing recommendation, so it cannot be a minority report`);
    const print = m["declarer_fingerprint"];
    if (print === null) m["declarer_name"] === null || bad(`minorityReports[${i}]: declarer_name without a declarer_fingerprint`);
    else {
      HEX64.test(String(print)) || bad(`minorityReports[${i}]: declarer_fingerprint is not 64 hex digits`);
      m["declarer_name"] === null ? bad(`minorityReports[${i}]: declarer_fingerprint without a declarer_name`) : named(`minorityReports[${i}]: declarer_name`, m["declarer_name"]);
    }
  }
  // A signature belongs to a declared minority report, under a fingerprint (not necessarily a current member's: a signer may have left), a name the
  // roster accepts, and a note the signing endpoint would take (RONR 51:71).
  for (const [i, m] of R("minoritySigners").entries()) {
    const key = idOf(m, ["set_id", "proposal_id"]);
    byKey.has(key) ? declared.has(key) || bad(`minoritySigners[${i}]: is on no minority report`) : bad(`minoritySigners[${i}]: belongs to no proposal`);
    m["note"] === null || oneLine(m["note"], 500) !== undefined || bad(`minoritySigners[${i}]: note is not one line of at most 500 characters`);
    HEX64.test(str(m, "fingerprint")) || bad(`minoritySigners[${i}]: fingerprint is not 64 hex digits`);
    named(`minoritySigners[${i}]: name`, m["name"]);
  }
  const revKeys = new Set(R("proposalRevisions").map((r) => idOf(r, TABLES["proposalRevisions"]!.pk)));
  for (const [i, c] of R("comments").entries()) {
    const key = idOf(c, ["set_id", "proposal_id"]);
    const target = byKey.get(key);
    checkBackupComment(`comments[${i}]`, c, target, ideaKeys.has(key), bad);
  }
  const eventsBy = new Map<string, Row[]>();
  const eventProposal = new Map<number, string>();
  const eventById = new Map<number, Row>();
  for (const e of R("statusEvents")) {
    eventProposal.set(e["id"] as number, idOf(e, ["set_id", "proposal_id"]));
    eventById.set(e["id"] as number, e);
  }
  for (const [i, e] of R("statusEvents").entries()) {
    const key = idOf(e, ["set_id", "proposal_id"]);
    const targetProposal = byKey.get(key);
    checkBackupEvent(`statusEvents[${i}]`, e, targetProposal, statuses.get(str(e, "set_id")), {
      bound: revKeys.has(`${key}/${str(e, "bound_rev")}`),
      from: revKeys.has(`${key}/${str(e, "from_rev")}`),
      reconsiders: eventProposal.get(e["reconsiders_event_id"] as number) === key,
      aimed: eventById.get(e["target_event_id"] as number),
    }, bad);
    eventsBy.set(key, [...(eventsBy.get(key) ?? []), e]);
  }
  if (receipts.size) {
    const byNumber = new Map(proposals.filter((p) => p["number"] !== null).map((p) => [p["number"], p]));
    for (const [set, receipt] of receipts) {
      const included = new Set(receipt.included);
      const closed = new Set<number>();
      const carried = new Map<number, Row>();
      let invalid = receipt.cutoff > Number(proposals.at(-1)?.["number"] ?? 0) || included.size !== receipt.included.length
        || receipt.included.some((number) => number > receipt.cutoff || byNumber.get(number)?.["set_id"] !== set);
      for (const row of receipt.rows) {
        const key = `${set}/${row.id}`;
        const proposal = byKey.get(key);
        const event = eventsBy.get(key)?.filter((e) => e["event_kind"] === "cycle-closed")
          .sort((a, b) => Number(b["id"]) - Number(a["id"]))[0];
        if (closed.has(row.number) || !included.has(row.number) || !proposal || proposal["number"] !== row.number || !event) {
          invalid = true;
          continue;
        }
        closed.add(row.number);
        const note = str(event, "note");
        const suffix = /(?:^Carried forward as #|; carried forward as #)([1-9][0-9]*)$/.exec(note);
        if (!suffix) continue;
        const number = Number(suffix[1]);
        const into = byNumber.get(number);
        if (!into || into["set_id"] !== set || into["cycle"] !== receipt.cycle || into["parent_id"] !== null || number <= receipt.cutoff) continue;
        // A freeform close note alone is not evidence of a carry. The matching seed was created in the same write.
        const seed = revisions.get(`${set}/${str(into, "id")}`)?.find((r) => r["rev"] === 1);
        if (seed?.["reason"] !== "seed" || seed["created_at"] !== event["created_at"]) continue;
        const oldRevision = revisions.get(key)?.find((r) => r["rev"] === proposal["current_rev"]);
        const origin = originText({ number: row.number, id: row.id, cycle: str(proposal, "cycle"), reportNumber: oldRevision?.["report_number"] ? str(oldRevision, "report_number") : undefined },
          into["passed_first"] === null ? undefined : str(into, "passed_first"), note.slice(0, suffix.index));
        if (seed["origin_text"] === origin) carried.set(row.number, into);
      }
      const from = new Set<number>();
      for (const carry of receipt.carried) {
        const into = carried.get(carry.from);
        if (from.has(carry.from) || !into || into["number"] !== carry.number || into["id"] !== carry.id
          || (carry.ratifyStatus !== undefined) !== (into["passed_first"] !== null)) invalid = true;
        from.add(carry.from);
      }
      if (invalid || carried.size !== receipt.carried.length) bad(`sets: ${set} has invalid proposal references in its new-term receipt`);
    }
  }
  // Report rationales (SPEC §5, #65): each is bound to a decision of its own top-level proposal and the revision that decision voted, and a
  // correction names an earlier acceptance for the same decision and heading. A stale submission is history, not a problem.
  const rationales = new Map<number, Row>(R("reportRationales").map((r) => [r["id"] as number, r]));
  const replaced = new Set<string>(); // decision/heading/previous of each acceptance: two acceptances never replace the same one
  for (const [i, r] of R("reportRationales").entries()) {
    const key = idOf(r, ["set_id", "proposal_id"]);
    const owner = byKey.get(key);
    checkBackupRationale(`reportRationales[${i}]`, r, owner, eventById.get(r["decision_id"] as number),
      rationales.get(r["previous_accepted_id"] as number), statuses.get(str(r, "set_id")), bad);
    if (r["accepted_at"] !== null) {
      const lineage = JSON.stringify([key, r["decision_id"], r["heading"], r["previous_accepted_id"]]);
      if (replaced.has(lineage)) bad(`reportRationales[${i}]: another acceptance already replaces the same one`);
      replaced.add(lineage);
    }
  }
  // The status and lock a proposal holds are what its events give (SPEC §5): the one function every writer uses.
  for (const p of proposals) {
    if (p["number"] === null) continue;
    const config = statuses.get(str(p, "set_id"));
    if (!config) continue;
    const events = eventsBy.get(idOf(p, ["set_id", "id"])) ?? [];
    const lastState = [...events].sort((x, y) => (x["id"] as number) - (y["id"] as number)).filter((e) => Object.hasOwn(STATE_OF, str(e, "event_kind"))).pop();
    const state = lastState ? STATE_OF[str(lastState, "event_kind")] : "open";
    if (p["state"] !== state) bad(`#${str(p, "number")}: state ${str(p, "state")} would read as ${state} from its recorded events`);
    const mine = events.map((e) => ({ id: e["id"] as number, kind: str(e, "event_kind") as EventKind, status: str(e, "status_id"), reconsiders: e["reconsiders_event_id"] as number | null }));
    try {
      const d = deriveState(mine, config, p["parent_id"] === null ? "proposal" : "amendment");
      if (d.status !== p["status_id"] || d.lock !== p["lock_state"]) bad(`${idOf(p, ["set_id", "id"])} #${str(p, "number")}: ${str(p, "status_id")}/${str(p, "lock_state")} would read as ${d.status}/${d.lock} from its recorded events`);
    } catch {
      bad(`#${str(p, "number")}: its set has no default status for it`);
    }
  }
  return { list };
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

export const visibilityRank = (visibility: unknown): number =>
  ["private", "redacted", "public"].indexOf(String(visibility));

export function restorePreamble(ctx: Ctx, settings: Row, live: number, liveVisibility: unknown): D1Statement[] {
  const { db, member, now } = ctx;
  // When the Access settings are there the restore sets the sign-in marker, so it waits for any check that is running: that check read the
  // old tables and would clear the marker this sets (#77).
  return [
    adminGuard(db, member.fingerprint),
    // Nothing has been written since the version read above: a write that landed would be replaced unseen.
    guard(db, "(SELECT data_version FROM instance_settings WHERE id = 1) = ?", live),
    // Machine reviews and their usage counts are not in the archive (#70, D3): a restore clears them; review_settings stays as it is,
    // except when the archive closes an open instance to private, where review turns off until an admin confirms the private warning.
    db.prepare("DELETE FROM reviews"),
    db.prepare("DELETE FROM review_usage"),
    // The members tables are replaced and the Access policy is not: the sign-in list may now be out of step, which Admin says until a clean
    // check (SPEC §10). Only when the Access settings are there: otherwise there is no policy, and no check could clear it. The lease is
    // not the archive's, so it stays as it is.
    ...(ctx.deps.access ? [markDriftStatement(db, "restore", now)] : []),
    ...(settings["visibility"] === "private" && liveVisibility !== "private" ? [db.prepare("UPDATE review_settings SET enabled = 0, confirmed_host = NULL WHERE id = 1")] : []),
    // The stored snapshot is derived from what is being replaced (#97): dropped, not left to age out. Its edit lists go with their revisions.
    db.prepare("DELETE FROM snapshot_body"),
    db.prepare("DELETE FROM snapshot_paths"),
    ...[...NAMES].reverse().map((k) => db.prepare(`DELETE FROM ${TABLES[k]!.sql}`)),
    db
      .prepare("UPDATE instance_settings SET visibility = ?, easter_eggs = ?, organization_json = ?, branding_json = ?, minority_report_json = ?, data_version = MAX(data_version, ?) + 1, updated_at = ? WHERE id = 1")
      .bind(settings["visibility"], settings["easter_eggs"], settings["organization_json"], settings["branding_json"], settings["minority_report_json"], settings["data_version"], now),
  ];
}

/** POST /api/admin/restore <archive>: replaces everything the instance holds with the archive, or nothing. */
export async function restore(ctx: Ctx): Promise<Response> {
  const { db, member, body } = ctx;
  // Read through a batch, as the other admin handlers do, so the race tests see it as the handler's first read.
  const liveRow = ((await db.batch([db.prepare("SELECT data_version, visibility FROM instance_settings WHERE id = 1")])) as Array<{ results: Row[] }>)[0]?.results[0];
  const live = liveRow?.["data_version"];
  if (!liveRow || typeof live !== "number") throw new Error("instance_settings row is missing");

  const { list, lockout } = await check(body, member.fingerprint);
  if (lockout) return refuse(409, "no-admin-in-archive"); // the caller would be locked out of the instance they restore
  if (list.length) return problems(400, "invalid-archive", list);
  // The archive's visibility is a change of visibility like any other: opening the instance up needs the admin's explicit word (SPEC §15).
  if (visibilityRank((body["instanceSettings"] as Row)["visibility"]) > visibilityRank(liveRow["visibility"]) && body["confirmOpen"] !== true) return refuse(409, "confirm-required");

  const rows = (k: string) => body[k] as Row[];
  const insert = (t: Table, r: Row): D1Statement => {
    const cols = Object.keys(t.cols);
    return db.prepare(`INSERT INTO ${t.sql} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).bind(...cols.map((c) => r[c]));
  };
  const t = (k: string) => TABLES[k]!;
  const by = (k: string, ...cols: string[]) => {
    const m = new Map<string, Row[]>();
    for (const r of rows(k)) m.set(idOf(r, cols), [...(m.get(idOf(r, cols)) ?? []), r]);
    return m;
  };
  const revisions = by("proposalRevisions", "set_id", "proposal_id");
  const settings = body["instanceSettings"] as Row;
  const write = () => commit(db, [
      ...restorePreamble(ctx, settings, live, liveRow["visibility"]),
      ...["sets", "documents", "baseTexts", "members", "memberRoles"].flatMap((k) => rows(k).map((r) => insert(t(k), r))),
      // A proposal comes with its revisions: its current_rev is a deferred key to them.
      ...[...rows("proposals")]
        .sort((x, y) => Number(x["number"]) - Number(y["number"]))
        .flatMap((p) => [insert(t("proposals"), p), ...(revisions.get(idOf(p, ["set_id", "id"])) ?? []).map((r) => insert(t("proposalRevisions"), r))]),
      ...rows("passageIdeas").map((r) => insert(t("passageIdeas"), r)),
      ...rows("passageSuggestions").map((r) => insert(t("passageSuggestions"), normalizeBackupRow("passageSuggestions", r) as Row)),
      ...rows("minorityReports").map((r) => insert(t("minorityReports"), r)),
      ...rows("minoritySigners").map((r) => insert(t("minoritySigners"), r)),
      ...rows("comments").map((r) => insert(t("comments"), r)),
      ...[...rows("statusEvents")].sort((x, y) => Number(x["id"]) - Number(y["id"])).map((r) => insert(t("statusEvents"), r)),
      // A correction names an earlier acceptance: written in id order.
      ...[...rows("reportRationales")].sort((x, y) => Number(x["id"]) - Number(y["id"])).map((r) => insert(t("reportRationales"), r)),
      ...rows("editions").map((r) => insert(t("editions"), r)),
      readVersion(db),
    ]).catch((e: unknown) => {
      // A rule of the schema the checks above do not look at (an enum, a range): the batch rolled back whole. The database's own text is not passed on.
      if (e instanceof Error && /constraint|TOOBIG|too big/i.test(e.message)) return "schema" as const;
      throw e;
    });
  const done = ctx.deps.access ? await withLease(db, clockOf(ctx), write) : await write();
  if (done === "busy") return refuse(409, "sign-in-busy");
  if (done === "schema") return problems(400, "invalid-archive", ["a row breaks a rule of the database schema, so nothing was restored"]);
  if (done.conflict) return lost(db, member.fingerprint);
  return created({ restored: Object.fromEntries(NAMES.map((k) => [k, rows(k).length])), dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"] ?? null });
}
