import { BACKUP_TABLES, isInstant, type BackupRow as Row, type BackupTable } from "../core/backupFile";
import { advanceOrderedState, EVENT_KINDS, type StateEvent, type StatusConfig } from "../core/deriveState";
import { sha256Hex } from "../core/hash";
import { branding, minorityRule, organization } from "../core/instanceSettings";
import { isSafeName } from "../core/members";
import { cycleArchiveOf, originText } from "../core/newTerm";
import { IDEA_ID } from "../core/passageIdeas";
import { MAX_TIED } from "../core/goesWith";
import { REVISION_REASONS } from "../core/revisions";
import { validateSetConfig } from "../core/setConfig";
import { applySuggestion } from "../core/edit/suggestionTarget";
import {
  HEX64,
  MAX_NUMBER,
  MAX_VERSION,
  SETTINGS,
  STATE_OF,
  TABLES,
  checkBackupComment,
  checkBackupEvent,
  checkBackupRationale,
  checkBackupRevision,
  configLine,
  pageRange,
  onlyKeys,
  pageSizeExpression,
  safeChanges,
  shapeOk,
  takePage,
} from "./backup";
import type { D1, D1Statement } from "./d1";
import { excerptOf, parseRange, parseSuggestionRange } from "./passageIdeas";
import { MAX_CHAIN, PROPOSAL_ID } from "./propose";
import { editionDoc } from "./read";
import { HIDDEN, LINE_BREAKS, SET_ID, byteLength, canon, isObj, oneLine, text } from "./writeKit";
import { tooDeep } from "../core/markdown";
import { AUDIT_ACTIONS, MAX_DETAIL } from "../core/auditLog";

const REVISION_INDEX = "backup_validation_revisions";
/**
 * Rows checked per step, bounded in bytes too. Each D1 call a row makes costs about a millisecond of Worker CPU against Workers Free's
 * 10 (measured live), so a table that looks something up per row takes few rows; one that does not takes many.
 */
const STEP_ROWS: Record<BackupTable, number> = {
  sets: 4,
  documents: 8,
  baseTexts: 8,
  members: 256,
  memberRoles: 8,
  proposals: 4,
  proposalRevisions: 8,
  passageIdeas: 8,
  passageSuggestions: 3,
  minorityReports: 8,
  minoritySigners: 8,
  comments: 128,
  statusEvents: 8,
  reportRationales: 8,
  editions: 4,
  auditLog: 128,
};
const INDEX_ROWS = 32;
const INDEX_CHANGES = 32; // revision hashes worked out and written per step
const CLOSED_ROWS = 3; // a cycle receipt's closed proposals per step, up to three calls each

type Position = { table: number; after: string | null };
export type ValidationCursor = Position & {
  changeOffset?: number;
  events?: { after: number | null; state: string; progress?: ReturnType<typeof advanceOrderedState> };
  receipt?: { closed: number; carried: number };
};

export type ArchiveSource = {
  table(table: BackupTable): string;
  scope: string;
  settings: Row;
  /** The time of this request: nothing in an admin log can be much later. */
  now: string;
};

export type ValidationStep = {
  cursor: ValidationCursor | null;
  problems: string[];
  lockout?: boolean;
  writes: D1Statement[];
};

export const startValidation: ValidationCursor = { table: -2, after: null };

export const ensureValidationIndex = (db: D1) =>
  db.prepare(
    "CREATE TABLE IF NOT EXISTS " +
      REVISION_INDEX +
      " (scope TEXT NOT NULL, set_id TEXT NOT NULL, proposal_id TEXT NOT NULL, rev INTEGER NOT NULL, doc_id TEXT NOT NULL, sha TEXT NOT NULL, PRIMARY KEY(scope, set_id, proposal_id, doc_id, sha, rev)) STRICT",
  );
export const deleteValidationIndex = (db: D1, scope: string) =>
  db.prepare("DELETE FROM " + REVISION_INDEX + " WHERE scope = ?").bind(scope);

const str = (row: Row, key: string) => String(row[key]);

/** A cursor advances only after its checks and any revision index writes commit. */
export async function validateStep(db: D1, source: ArchiveSource, cursor: ValidationCursor, caller: string): Promise<ValidationStep> {
  const problems: string[] = [];
  const writes: D1Statement[] = [];
  const bad = (problem: string) => {
    if (problems.length < 20) problems.push(problem.slice(0, 300));
  };
  const result = (next: ValidationCursor | null, lockout?: boolean): ValidationStep => ({ cursor: next, problems, lockout, writes });
  const table = source.table;

  function select(name: BackupTable, where: string, args: unknown[], projection = "*") {
    return db.prepare("SELECT " + projection + " FROM " + table(name) + " WHERE " + where).bind(...args);
  }
  async function get(name: BackupTable, where: string, args: unknown[], projection?: string) {
    return (await select(name, where, args, projection).first<Row>()) ?? undefined;
  }
  async function related(statements: D1Statement[]): Promise<(Row | undefined)[]> {
    return ((await db.batch(statements)) as { results: Row[] }[]).map(({ results }) => results[0]);
  }
  const named = (value: unknown, label: string) => {
    if (!isSafeName(value)) bad(label + " is not a name the roster accepts");
  };

  if (cursor.table === -2) {
    if (shapeOk("instanceSettings", source.settings, SETTINGS, bad)) {
      const settings = source.settings;
      if ((settings.data_version as number) < 0 || (settings.data_version as number) > MAX_VERSION)
        bad("instanceSettings.data_version is out of range");
      for (const [key, check] of [
        ["minority_report_json", minorityRule],
        ["organization_json", organization],
        ["branding_json", branding],
      ] as const) {
        if (check(JSON.parse(str(settings, key))) === undefined) bad("instanceSettings." + key + " does not pass the settings rules");
      }
    }
    const admin = await get("members", "fingerprint = ? AND admin = 1", [caller], "1");
    return result({ table: -1, after: null }, !admin);
  }

  // Skip empty tables in one query. A blank instance needs only a few validation requests.
  if (cursor.after === null && !cursor.events && !cursor.receipt) {
    const order = ["proposalRevisions", ...BACKUP_TABLES] as const;
    const terms = order.flatMap((name, index) =>
      index - 1 < cursor.table ? [] : ["WHEN EXISTS (SELECT 1 FROM " + table(name) + " LIMIT 1) THEN " + (index - 1)],
    );
    if (!terms.length) return result(null);
    const next = await db
      .prepare("SELECT CASE " + terms.join(" ") + " ELSE ? END AS position")
      .bind(BACKUP_TABLES.length)
      .first<{ position: number }>();
    if (!next || next.position >= BACKUP_TABLES.length) return result(null);
    cursor = { ...cursor, table: next.position };
  }

  const indexing = cursor.table === -1;
  const name = indexing ? "proposalRevisions" : BACKUP_TABLES[cursor.table];
  if (!name) return result(null);
  const { cols } = TABLES[name]!;
  const count = indexing ? INDEX_ROWS : STEP_ROWS[name];
  const after = cursor.after;
  const candidates = await db
    .prepare(
      "SELECT CAST(rowid AS TEXT) AS cursor, " +
        pageSizeExpression(cols) +
        " AS bytes FROM " +
        table(name) +
        " " +
        (after === null ? "" : "WHERE rowid > CAST(? AS INTEGER) ") +
        "ORDER BY rowid LIMIT " +
        (count + 1),
    )
    .bind(...(after === null ? [] : [after]))
    .all<{ cursor: string; bytes: number }>();
  const page = takePage(candidates.results.slice(0, count));
  if (!page.length) return result({ table: cursor.table + 1, after: null });

  const comments = name === "comments";
  const prefix = comments ? "c." : "";
  const payload = Object.keys(cols)
    .map((key) => prefix + key)
    .join(", ");
  const alias = comments ? " c" : "";
  // The EXISTS projections keep comment validation independent of the number of comments on a proposal.
  const relationships = comments
    ? ", (SELECT number FROM " +
      table("proposals") +
      " p WHERE p.set_id = c.set_id AND p.id = c.proposal_id) AS owner_number," +
      " EXISTS (SELECT 1 FROM " +
      table("passageIdeas") +
      " i WHERE i.set_id = c.set_id AND i.proposal_id = c.proposal_id) AS has_idea," +
      // A reply answers an earlier public comment on the same proposal, as the write route requires.
      " EXISTS (SELECT 1 FROM " +
      table("comments") +
      " r WHERE r.set_id = c.set_id AND r.proposal_id = c.proposal_id AND r.id = c.reply_to AND r.committee_only = 0 AND r.id < c.id) AS reply_ok"
    : "";
  const [range, bounds] = pageRange(prefix + "rowid", page);
  const { results } = await db
    .prepare(
      "SELECT CAST(" +
        prefix +
        "rowid AS TEXT) AS cursor, " +
        payload +
        relationships +
        " FROM " +
        table(name) +
        alias +
        " WHERE " +
        range +
        " ORDER BY " +
        prefix +
        "rowid",
    )
    .bind(...bounds)
    .all<Row>();
  // A proposal and its ancestors, each with the revision it was filed at: where an amendment's base text may come from.
  const parents = (anchor: string) =>
    "WITH RECURSIVE parents(id, parent_id, filed_rev, depth) AS (" +
    "SELECT id, parent_id, filed_rev, 1 FROM " +
    table("proposals") +
    " WHERE set_id = ? AND id = " +
    anchor +
    " UNION ALL SELECT p.id, p.parent_id, p.filed_rev, parents.depth + 1 FROM " +
    table("proposals") +
    " p JOIN parents ON p.id = parents.parent_id WHERE p.set_id = ? AND parents.depth < ?) ";

  let changeOffset = cursor.changeOffset ?? 0;
  let events = cursor.events;
  let receipt = cursor.receipt;
  let closedRows = CLOSED_ROWS;
  for (const entry of results) {
    const { cursor: rowid, owner_number, has_idea, reply_ok, ...row } = entry;
    const where = name + "[" + rowid + "]";
    if (!shapeOk(where, row, cols, bad)) return result(null);
    if (indexing) {
      const changes = revisionChanges(row);
      if (!changes) {
        bad(where + ".changes_json is not a list of {docId, baseSha, text}");
        return result(null);
      }
      const end = Math.min(changes.length, changeOffset + INDEX_CHANGES - writes.length);
      for (const change of changes.slice(changeOffset, end)) {
        writes.push(
          db
            .prepare("INSERT OR IGNORE INTO " + REVISION_INDEX + " VALUES (?, ?, ?, ?, ?, ?)")
            .bind(source.scope, row.set_id, row.proposal_id, row.rev, change.docId, await sha256Hex(change.text)),
        );
      }
      if (end < changes.length) return result({ table: cursor.table, after: previousRow(cursor, results, rowid), changeOffset: end });
      changeOffset = 0;
      continue;
    }
    if (comments) {
      checkBackupComment(where, row, { number: owner_number }, has_idea === 1, reply_ok === 1, bad);
      continue;
    }

    const set = row.set_id ?? null;
    const proposalId = row.proposal_id ?? row.id ?? null;
    const configStmt = select("sets", "id = ?", [set], "config_json");
    const proposalStmt = select("proposals", "set_id = ? AND id = ?", [set, proposalId]);
    const revStmt = (id: unknown, rev: unknown, projection?: string) =>
      select("proposalRevisions", "set_id = ? AND proposal_id = ? AND rev = ?", [set, id, rev], projection);
    const baseStmt = (doc: unknown, sha: unknown, projection?: string) =>
      select("baseTexts", "set_id = ? AND doc_id = ? AND sha = ?", [set, doc, sha], projection);
    const statusesOf = (config: Row | undefined) =>
      config ? (JSON.parse(str(config, "config_json")) as { statuses: StatusConfig[] }).statuses : [];
    async function ancestorText(owner: Row, doc: string, hash: string, withText: boolean) {
      const target = await db
        .prepare(
          parents("?") +
            "SELECT x.proposal_id, x.rev FROM parents JOIN " +
            REVISION_INDEX +
            " x ON x.proposal_id = parents.id AND x.rev >= coalesce(parents.filed_rev, 0) WHERE x.scope = ? AND x.set_id = ? AND x.doc_id = ? AND x.sha = ? LIMIT 1",
        )
        .bind(set, owner.parent_id, set, MAX_CHAIN, source.scope, set, doc, hash)
        .first<Row>();
      if (!target || !withText) return target;
      return (await revStmt(target.proposal_id, target.rev, "changes_json").first<Row>()) ?? undefined;
    }

    if (name === "sets") {
      const config = validateSetConfig(JSON.parse(str(row, "config_json"))).config;
      if (!config || config.id !== row.id) bad(where + " does not hold a valid v2 config");
      // Readers are served the stored column whole, and an import stores exactly what the validator returns.
      else if (canon(config) !== canon(JSON.parse(str(row, "config_json")))) bad(where + " config is not as an import stores it");
      if (config) {
        const docs = await get("documents", "set_id = ?", [row.id], "count(*) AS count");
        if (docs?.count !== config.documents.length) bad(where + " does not hold exactly the configured documents");
      }
      if (row.new_term_json !== null && !problems.length) {
        const archive = cycleArchiveOf(JSON.parse(str(row, "new_term_json")));
        if (!archive) bad(where + " has an invalid new-term receipt");
        else {
          const included = new Set(archive.included);
          const closed = new Set(archive.rows.map((r) => r.number));
          const carried = new Map(archive.carried.map((r) => [r.from, r]));
          let at = receipt ?? { closed: 0, carried: 0 };
          if (included.size !== archive.included.length || closed.size !== archive.rows.length || carried.size !== archive.carried.length) {
            bad(where + " has duplicate proposal references in its new-term receipt");
            return result(null);
          }
          if (at.closed === 0) {
            const [all, found] = await related([
              select("proposals", "1", [], "max(number) AS cutoff"),
              select(
                "proposals",
                "set_id = ? AND number IN (SELECT value FROM json_each(?))",
                [row.id, JSON.stringify(archive.included)],
                "count(*) AS count",
              ),
            ]);
            if (archive.cutoff > Number(all?.cutoff ?? 0)) bad(where + " has an invalid new-term cutoff");
            if (archive.included.some((number) => number > archive.cutoff) || found?.count !== included.size)
              bad(where + " has an invalid included proposal");
          }
          for (; closedRows > 0 && at.closed < archive.rows.length; closedRows--) {
            const old = archive.rows[at.closed++]!;
            const [proposal, event] = await related([
              select("proposals", "set_id = ? AND id = ?", [row.id, old.id]),
              select("statusEvents", "set_id = ? AND proposal_id = ? AND event_kind = 'cycle-closed' ORDER BY id DESC LIMIT 1", [
                row.id,
                old.id,
              ]),
            ]);
            if (!included.has(old.number) || proposal?.number !== old.number || !event) bad(where + " has an invalid closed proposal");
            else {
              const note = str(event, "note");
              const suffix = /(?:^Carried forward as #|; carried forward as #)([1-9][0-9]*)$/.exec(note);
              const number = Number(suffix?.[1]);
              const into =
                suffix && number > archive.cutoff
                  ? await get("proposals", "number = ? AND set_id = ? AND cycle = ? AND parent_id IS NULL", [number, row.id, archive.cycle])
                  : undefined;
              const carry = carried.get(old.number);
              let matched = false;
              if (into && suffix) {
                const [seed, current, hold] = await related([
                  select(
                    "proposalRevisions",
                    "set_id = ? AND proposal_id = ? AND rev = 1",
                    [row.id, into.id],
                    "reason, created_at, origin_text",
                  ),
                  select(
                    "proposalRevisions",
                    "set_id = ? AND proposal_id = ? AND rev = ?",
                    [row.id, old.id, proposal.current_rev],
                    "report_number",
                  ),
                  select(
                    "statusEvents",
                    "set_id = ? AND proposal_id = ? AND event_kind = 'held-over' AND id < ? AND id NOT IN (SELECT target_event_id FROM " +
                      table("statusEvents") +
                      " WHERE set_id = ? AND proposal_id = ? AND event_kind = 'hold-undone') ORDER BY id DESC LIMIT 1",
                    [row.id, old.id, event.id, row.id, old.id],
                    "note",
                  ),
                ]);
                const origin = (held?: string) =>
                  originText(
                    {
                      number: old.number,
                      id: old.id,
                      cycle: str(proposal, "cycle"),
                      reportNumber: current?.report_number ? str(current, "report_number") : undefined,
                    },
                    into.passed_first === null ? undefined : str(into, "passed_first"),
                    note.slice(0, suffix.index),
                    held,
                  );
                matched =
                  seed?.reason === "seed" &&
                  seed.created_at === event.created_at &&
                  (seed.origin_text === origin() || (!!hold && seed.origin_text === origin(str(hold, "note"))));
              }
              if (
                matched !== !!carry ||
                (carry &&
                  (carry.number !== into?.number ||
                    carry.id !== into.id ||
                    (carry.ratifyStatus !== undefined) !== (into.passed_first !== null)))
              )
                bad(where + " has an invalid carried proposal");
              if (matched) at.carried++;
            }
          }
          if (at.closed < archive.rows.length) return result({ ...cursor, after: previousRow(cursor, results, rowid), receipt: at });
          if (at.carried !== archive.carried.length) bad(where + " has an invalid carried proposal count");
          receipt = undefined;
        }
      }
    } else if (name === "documents" || name === "baseTexts") {
      const document = name === "documents";
      if ((await sha256Hex(str(row, "text"))) !== row.sha) bad(where + " text does not match its hash");
      if (HIDDEN.test(str(row, "text"))) bad(where + " text holds a text-direction control, a tag character or half of a surrogate pair");
      if (LINE_BREAKS.test(str(row, "text"))) bad(where + " text holds a line break other than a newline");
      if (tooDeep(str(row, "text"))) bad(where + " text nests quotes or lists more than 32 deep");
      if (document) {
        if (byteLength(str(row, "text")) > 1_000_000) bad(where + " is longer than 1,000,000 bytes");
        const [config, base, earlier] = await related([
          configStmt,
          baseStmt(row.id, row.sha, "1"),
          baseStmt(row.id, row.previous_sha, "1"),
        ]);
        const docs = config && (JSON.parse(str(config, "config_json")) as { documents: { id: string }[] }).documents;
        if (!docs?.some((doc) => doc.id === row.id)) bad(where + " is not listed by the set's config");
        if (!base) bad(where + " has no entry for its current text");
        if (row.previous_sha !== null && (!earlier || row.previous_sha === row.sha)) bad(where + " has no entry for its earlier text");
      } else if (!(await get("documents", "set_id = ? AND id = ?", [set, row.doc_id], "1"))) bad(where + " belongs to no document");
    } else if (name === "members") {
      if (!HEX64.test(str(row, "fingerprint"))) bad(where + " has an invalid fingerprint");
      if (Number(row.id) < 1 || Number(row.id) > MAX_VERSION) bad(where + " has an invalid member ID");
      if (row.founding !== null && row.founding !== "" && !SET_ID.test(str(row, "founding"))) bad(where + " has an invalid founding grant");
      named(row.name, where + ".name");
    } else if (name === "memberRoles") {
      const [config, member] = await related([configStmt, select("members", "fingerprint = ?", [row.fingerprint], "1")]);
      if (!config || !member) bad(where + " belongs to no set or member");
    } else if (name === "auditLog") {
      const person = (id: unknown) => Number(id) >= 1 && Number(id) <= MAX_VERSION;
      if (!IDEA_ID.test(str(row, "uid"))) bad(where + " has an invalid uid");
      // With seconds, since rows are ordered by this text. A day's grace for clocks: a later row would head the log for good, as a
      // restore never removes one.
      if (!isInstant(row.at) || !/T\d\d:\d\d:\d\d/.test(row.at) || Date.parse(row.at) > Date.parse(source.now) + 86_400_000)
        bad(where + " has an invalid time");
      if (!Object.hasOwn(AUDIT_ACTIONS, str(row, "action"))) bad(where + " has an unknown action");
      if (!person(row.actor_id)) bad(where + " has an invalid member ID");
      named(row.actor_name, where + ".actor_name");
      if ((row.target_id === null) !== (row.target_name === null)) bad(where + " names half a person");
      else if (row.target_id !== null) {
        if (!person(row.target_id)) bad(where + " has an invalid member ID");
        named(row.target_name, where + ".target_name");
      }
      if (row.set_id !== null && !(SET_ID.test(str(row, "set_id")) && str(row, "set_id").length <= 40))
        bad(where + " has an invalid set id");
      if (row.detail !== null && oneLine(row.detail, MAX_DETAIL) === undefined) bad(where + " has an invalid detail");
    } else if (name === "editions") {
      if (!(await get("sets", "id = ?", [set], "1"))) bad(where + " belongs to no set");
      named(row.published_by_name, where + ".published_by_name");
      try {
        const edition = editionDoc(row, str(row, "set_id"), str(row, "slug"), true);
        if (tooDeep(edition.notes ?? "")) bad(where + " notes nest quotes or lists more than 32 deep");
        for (const [sha, text] of Object.entries(edition.baseTexts)) {
          if ((await sha256Hex(text)) !== sha) bad(where + " edition base does not match its hash");
        }
      } catch {
        bad(where + " does not hold a frozen edition the reader can open");
      }
    } else if (name === "proposals") {
      const [config, revisions, idea, first, ancestry] = await related([
        configStmt,
        select(
          "proposalRevisions",
          "set_id = ? AND proposal_id = ?",
          [set, row.id],
          "count(*) AS count, min(rev) AS low, max(rev) AS high",
        ),
        select("passageIdeas", "set_id = ? AND proposal_id = ?", [set, row.id], "1"),
        revStmt(row.id, row.filed_rev, "reason, changes_json"),
        db
          .prepare(
            "WITH RECURSIVE parents(number, parent_id, depth) AS (" +
              "SELECT number, parent_id, 1 FROM " +
              table(name) +
              " WHERE set_id = ? AND id = ? " +
              "UNION ALL SELECT p.number, p.parent_id, parents.depth + 1 FROM " +
              table(name) +
              " p JOIN parents ON p.id = parents.parent_id WHERE p.set_id = ? AND parents.depth <= ?) " +
              "SELECT max(depth) AS depth, sum(number IS NULL OR number >= ?) AS invalid FROM parents",
          )
          .bind(set, row.parent_id, set, MAX_CHAIN, row.number),
      ]);
      if (!config) bad(where + " belongs to no set");
      if (row.number === null) {
        if (
          !str(row, "id").startsWith("~") ||
          !IDEA_ID.test(str(row, "id").slice(1)) ||
          row.filed_rev !== null ||
          row.parent_id !== null ||
          row.state !== "open" ||
          row.lock_state !== "draft"
        )
          bad(where + " is not a preparatory item");
      } else {
        if (!PROPOSAL_ID.test(str(row, "id")) || (row.parent_id !== null && !PROPOSAL_ID.test(str(row, "parent_id"))))
          bad(where + " has an invalid proposal ID");
        if (Number(row.number) < 1 || Number(row.number) > MAX_NUMBER) bad(where + " has an unreachable proposal number");
        if (row.filed_rev === null || Number(row.filed_rev) < 1 || Number(row.filed_rev) > Number(row.current_rev))
          bad(where + " has an invalid filing revision");
      }
      named(row.proposer_name, where + ".proposer_name");
      if (!configLine(row.cycle, 200)) bad(where + " has an invalid cycle");
      if (
        (row.filing_key_hash !== null || row.filing_body_hash !== null) &&
        (row.number === null ||
          row.filed_rev !== 1 ||
          row.proposer_fingerprint === null ||
          !HEX64.test(str(row, "filing_key_hash")) ||
          !HEX64.test(str(row, "filing_body_hash")))
      )
        bad(where + " has an invalid filing key or body hash");
      if (row.passed_first !== null && (row.parent_id !== null || row.number === null || !configLine(row.passed_first, 200)))
        bad(where + " has an invalid passed_first");
      // What goes with what (SPEC §5): only filed top-level proposals, two at least, never a declared report. Competing versions within
      // one are looked for with the revision that names them.
      if (row.group_id !== null) {
        if (row.number === null || row.parent_id !== null) bad(where + " goes with others and is not a filed top-level proposal");
        if (Number(row.group_id) < 1 || Number(row.group_id) > MAX_NUMBER) bad(where + " has an invalid group");
        const [group, declared] = await related([
          select("proposals", "set_id = ? AND group_id = ?", [set, row.group_id], "count(*) AS count"),
          select("minorityReports", "set_id = ? AND proposal_id = ?", [set, row.id], "1"),
        ]);
        if (Number(group?.count) < 2) bad(where + " is in a group of one");
        if (Number(group?.count) > MAX_TIED) bad(where + ` is in a group of more than ${MAX_TIED}`);
        if (declared) bad(where + " is a minority report in a group");
      }
      if (row.parent_id !== null && (!ancestry?.depth || Number(ancestry.depth) > MAX_CHAIN || ancestry.invalid !== 0))
        bad(where + " has an invalid parent or amendment depth");
      if (revisions?.count !== row.current_rev || revisions?.low !== 1 || revisions?.high !== row.current_rev)
        bad(where + " has an incomplete revision history");
      if (!idea && row.filed_rev !== 1) bad(where + " has no passage idea for its private history");
      if (row.filed_rev !== null && row.filed_rev !== 1 && (first?.reason !== "file" || !safeChanges(first).length))
        bad(where + " has no wording at filing");
      if (row.number !== null && config && !problems.length) {
        const previous = events ?? { after: null, state: "open" };
        const { results: history } = await select(
          "statusEvents",
          "set_id = ? AND proposal_id = ? " + (previous.after === null ? "" : "AND id > ? ") + "ORDER BY id LIMIT 65",
          previous.after === null ? [set, row.id] : [set, row.id, previous.after],
          "id, event_kind, status_id, reconsiders_event_id",
        ).all<Row>();
        const batch = history.slice(0, 64);
        const state = batch.reduce((value, event) => STATE_OF[str(event, "event_kind")] ?? value, previous.state);
        let progress;
        try {
          progress = advanceOrderedState(
            batch.map(
              (event) =>
                ({
                  id: event.id,
                  kind: event.event_kind,
                  status: event.status_id,
                  reconsiders: event.reconsiders_event_id,
                }) as StateEvent,
            ),
            statusesOf(config),
            row.parent_id === null ? "proposal" : "amendment",
            previous.progress,
          );
        } catch {
          bad(where + " has no default status");
          return result(null);
        }
        if (history.length > 64)
          return result({
            ...cursor,
            after: previousRow(cursor, results, rowid),
            events: { after: Number(batch.at(-1)?.id), state, progress },
          });
        if (state !== row.state || progress.status !== row.status_id || progress.lock !== row.lock_state)
          bad(where + " state, status or lock does not match its history");
        events = undefined;
      }
    } else if (name === "proposalRevisions") {
      // One indexed query covers every change in the row, including a base from a filed ancestor revision; another, every competing version.
      const [owner, missing, competing] = await related([
        proposalStmt,
        db
          .prepare(
            parents("(SELECT parent_id FROM " + table("proposals") + " WHERE set_id = ? AND id = ?)") +
              "SELECT 1 AS missing FROM " +
              table("proposalRevisions") +
              " r, json_each(r.changes_json) c " +
              "WHERE r.set_id = ? AND r.proposal_id = ? AND r.rev = ? " +
              "AND NOT EXISTS (SELECT 1 FROM " +
              table("baseTexts") +
              " b WHERE b.set_id = r.set_id AND b.doc_id = c.value ->> '$.docId' AND b.sha = c.value ->> '$.baseSha') " +
              "AND NOT EXISTS (SELECT 1 FROM parents JOIN " +
              REVISION_INDEX +
              " x ON x.proposal_id = parents.id " +
              "WHERE x.scope = ? AND x.set_id = r.set_id AND x.rev >= coalesce(parents.filed_rev, 0) AND x.doc_id = c.value ->> '$.docId' AND x.sha = c.value ->> '$.baseSha') LIMIT 1",
          )
          .bind(set, set, proposalId, set, MAX_CHAIN, set, proposalId, row.rev, source.scope),
        // A competing version is another filed proposal of the set, neither above nor below this one (`alternativesRefusal`).
        db
          .prepare(
            "WITH RECURSIVE named(id) AS (SELECT a.value FROM " +
              table(name) +
              " r, json_each(r.alternatives_json) a WHERE r.set_id = ?1 AND r.proposal_id = ?2 AND r.rev = ?3), " +
              "up(start, id) AS (SELECT id, id FROM named UNION SELECT ?2, ?2 UNION SELECT up.start, p.parent_id FROM " +
              table("proposals") +
              " p JOIN up ON p.id = up.id WHERE p.set_id = ?1 AND p.parent_id IS NOT NULL) " +
              "SELECT 'absent' AS problem FROM named n WHERE NOT EXISTS (SELECT 1 FROM " +
              table("proposals") +
              " p WHERE p.set_id = ?1 AND p.id = n.id AND p.number IS NOT NULL) " +
              "OR EXISTS (SELECT 1 FROM up WHERE (up.start = ?2 AND up.id = n.id) OR (up.start = n.id AND up.id = ?2)) " +
              // The current revision names one its proposal goes with.
              "UNION ALL SELECT 'tied' FROM named n, " +
              table("proposals") +
              " me, " +
              table("proposals") +
              " mate WHERE me.set_id = ?1 AND me.id = ?2 AND me.current_rev = ?3 AND mate.set_id = ?1 AND mate.group_id = me.group_id " +
              "AND mate.id = n.id AND mate.id <> me.id LIMIT 1",
          )
          .bind(set, proposalId, row.rev),
      ]);
      if (!owner) bad(where + " belongs to no proposal");
      named(row.editor_name, where + ".editor_name");
      if (!(REVISION_REASONS as readonly unknown[]).includes(row.reason)) bad(where + " has an unknown reason");
      checkBackupRevision(where, row, bad);
      if (competing?.problem === "absent") bad(where + " names a competing version that is not there, or that it amends or is amended by");
      if (competing?.problem === "tied") bad(where + " names a competing version that it goes with");
      if (owner && missing) bad(where + " has a baseSha absent from the adopted texts and ancestor revisions");
    } else if (name === "passageIdeas") {
      const range = parseRange({ docId: row.doc_id, sha: row.base_sha, start: row.start_line, end: row.end_line });
      const [proposal, base, rev] = await related([
        proposalStmt,
        baseStmt(row.doc_id, row.base_sha, "text"),
        // Only read to check a wording-only idea; the live API refuses one with neither a question nor a change.
        select(
          "proposalRevisions",
          "set_id = ? AND proposal_id = ? AND rev = (SELECT current_rev FROM " + table("proposals") + " WHERE set_id = ? AND id = ?)",
          [set, proposalId, set, proposalId],
          "changes_json",
        ),
      ]);
      if (
        !proposal ||
        proposal.parent_id !== null ||
        !IDEA_ID.test(str(row, "idea_id")) ||
        (proposal.number === null ? proposal.id !== "~" + row.idea_id : Number(proposal.filed_rev) < 2) ||
        // A wording-only suggestion stores an empty question (passageIdeas.ts: wording may stand in for the question).
        (row.question !== "" ? !text(row.question, 20_000) : !rev || str(rev, "changes_json") === "[]") ||
        (row.quote !== null && !text(row.quote, 5_000)) ||
        !range ||
        !base ||
        !excerptOf(str(base, "text"), range)
      )
        bad(where + " has an invalid proposal, identity or adopted anchor");
      if (row.resolved_by !== null) named(row.resolved_by, where + ".resolved_by");
    } else if (name === "passageSuggestions") {
      const range = parseSuggestionRange({
        docId: row.doc_id,
        sha: row.source_sha,
        start: row.start_line,
        end: row.end_line,
        ...((row.start_column !== null || row.end_column !== null) && { startColumn: row.start_column, endColumn: row.end_column }),
      });
      const [owner, sourceRev, applied, offer, base] = await related([
        proposalStmt,
        revStmt(proposalId, row.source_rev, "changes_json"),
        revStmt(proposalId, row.applied_rev, "reason, editor_name, created_at"),
        select("proposals", "set_id = ? AND id = ?", [set, row.offered_id]),
        baseStmt(row.doc_id, row.source_sha, "text"),
      ]);
      if (row.reason !== null) bad(where + ".reason is set, and nothing stores one yet"); // #217
      if (HIDDEN.test(str(row, "replacement"))) bad(where + ".replacement has a hidden character");
      if (
        !owner ||
        !sourceRev ||
        !range ||
        !IDEA_ID.test(str(row, "suggestion_id")) ||
        !HEX64.test(str(row, "author_fingerprint")) ||
        str(row, "replacement").length > 20_000 ||
        str(row, "replacement").includes("\u0000") ||
        LINE_BREAKS.test(str(row, "replacement")) ||
        tooDeep(str(row, "replacement")) ||
        (row.withdrawn === 1 && (row.reviewed_by === null || row.applied_rev !== null || row.offered_id !== null)) ||
        (row.applied_rev !== null &&
          !(
            applied &&
            (applied.reason === "agree" ||
              (applied.reason === "edit" && applied.editor_name === row.reviewed_by && applied.created_at === row.reviewed_at))
          )) ||
        (row.offered_id !== null && (offer?.number == null || offer.parent_id !== row.proposal_id || row.applied_rev !== null))
      ) {
        bad(where + " has invalid target or revision references");
      } else {
        named(row.author_name, where + ".author_name");
        if (row.reviewed_by !== null) named(row.reviewed_by, where + ".reviewed_by");
        const own = safeChanges(sourceRev).find((c) => c.docId === range.docId);
        let original = own ? ((await sha256Hex(own.text)) === range.sha ? own.text : undefined) : base && str(base, "text");
        if (!own && !original) {
          const ancestor = await ancestorText(owner, range.docId, range.sha, true);
          for (const change of ancestor ? safeChanges(ancestor) : []) {
            if (change.docId === range.docId && (await sha256Hex(change.text)) === range.sha) original = change.text;
          }
        }
        if (!original || applySuggestion(original, range, "")?.excerpt !== row.excerpt)
          bad(where + " source excerpt does not match the archived text");
      }
    } else if (name === "minorityReports") {
      const [owner, target, declared, history, config] = await related([
        proposalStmt,
        select("proposals", "set_id = ? AND id = ?", [set, row.for_id]),
        select(name, "set_id = ? AND proposal_id = ?", [set, row.for_id], "1"),
        select(
          "statusEvents",
          "set_id = ? AND proposal_id = ?",
          [set, proposalId],
          "json_group_array(json_array(id, status_id, reconsiders_event_id)) AS events",
        ),
        configStmt,
      ]);
      // A minority report is not the committee's report, so it never holds a recommendation (SPEC §5).
      if (owner && statusesOf(config).find((s) => s.id === owner.status_id)?.["in_package"] === true)
        bad(where + " is a standing recommendation, so it cannot be a minority report");
      if (owner?.number == null || owner.parent_id !== null) bad(where + " belongs to no filed top-level proposal");
      // It may answer the decision on itself (SPEC §5): one that stands, or one against it since reconsidered. That row is then its own declared one.
      const self = row.for_id === proposalId;
      const events = JSON.parse(str(history!, "events")) as [number, string, number | null][];
      const reopenedAgainst = events.some(
        ([id, status]) => events.some((e) => e[2] === id) && statusesOf(config).find((s) => s.id === status)?.["in_package"] !== true,
      );
      if (target?.number == null || target.parent_id !== null || (self ? target.lock_state !== "decided" && !reopenedAgainst : declared))
        bad(where + (self ? " answers no decided top-level proposal" : " does not answer another filed top-level proposal"));
      if (row.declarer_fingerprint === null) {
        if (row.declarer_name !== null) bad(where + " has a declarer name without a fingerprint");
      } else {
        if (!HEX64.test(str(row, "declarer_fingerprint"))) bad(where + " has an invalid declarer fingerprint");
        named(row.declarer_name, where + ".declarer_name");
      }
    } else if (name === "minoritySigners") {
      if (!(await get("minorityReports", "set_id = ? AND proposal_id = ?", [set, proposalId], "1")))
        bad(where + " is on no minority report");
      if (row.note !== null && oneLine(row.note, 500) === undefined) bad(where + " has an invalid note");
      if (!HEX64.test(str(row, "fingerprint"))) bad(where + " has an invalid signer fingerprint");
      named(row.name, where + ".name");
    } else if (name === "statusEvents") {
      const eventCols =
        "id, set_id, proposal_id, event_kind, status_id, reconsiders_event_id, bound_rev, (CASE WHEN tally_json IS NULL THEN NULL ELSE 1 END) AS tally_json, (CASE WHEN roll_json IS NULL THEN NULL ELSE 1 END) AS roll_json";
      const [owner, config, bound, from, reconsidered, aimed, group, sibling, undone] = await related([
        proposalStmt,
        configStmt,
        revStmt(proposalId, row.bound_rev, "1"),
        revStmt(proposalId, row.from_rev, "1"),
        select(name, "id = ? AND set_id = ? AND proposal_id = ?", [row.reconsiders_event_id, set, proposalId], "1"),
        select(name, "id = ?", [row.target_event_id], eventCols),
        select(
          name,
          "id = ?",
          [row.group_event_id],
          "id, set_id, proposal_id, event_kind, status_id, recorded_date, tally_json, without_objection, consensus, reconsiders_event_id, group_event_id",
        ),
        // The same proposal twice in one result.
        select(
          name,
          "? IS NOT NULL AND set_id = ? AND proposal_id = ? AND group_event_id = ? AND id < ?",
          [row.group_event_id, set, proposalId, row.group_event_id, row.id],
          "1",
        ),
        // By proposal, the indexed pair; the constant term spares every other kind of event the lookup.
        select(
          name,
          "set_id = ? AND proposal_id = ? AND ? = 'hold-undone' AND target_event_id = ? AND event_kind = 'hold-undone' AND id < ?",
          [set, proposalId, row.event_kind, row.target_event_id, row.id],
          "1",
        ),
      ]);
      if (!(EVENT_KINDS as readonly unknown[]).includes(row.event_kind)) bad(where + " has an unknown event kind");
      checkBackupEvent(
        where,
        row,
        owner,
        statusesOf(config),
        { bound: !!bound, from: !!from, reconsiders: !!reconsidered, aimed, group, sibling: !!sibling, twice: !!undone },
        bad,
      );
    } else if (name === "reportRationales") {
      const [owner, config, decision, before, rival] = await related([
        proposalStmt,
        configStmt,
        select("statusEvents", "id = ?", [row.decision_id], "set_id, proposal_id, event_kind, status_id, reconsiders_event_id, bound_rev"),
        select(name, "id = ?", [row.previous_accepted_id], "id, accepted_at, set_id, proposal_id, decision_id, heading"),
        select(
          name,
          "set_id = ? AND proposal_id = ? AND decision_id = ? AND heading = ? AND previous_accepted_id IS ? AND accepted_at IS NOT NULL AND id <> ?",
          [set, proposalId, row.decision_id, row.heading, row.previous_accepted_id, row.id],
          "1",
        ),
      ]);
      if (row.accepted_at !== null && rival) bad(where + ": another acceptance already replaces the same one");
      checkBackupRationale(where, row, owner, decision, before, statusesOf(config), bad);
    }
    if (problems.length) return result(null);
  }
  return result(
    page.length < candidates.results.length ? { table: cursor.table, after: page.at(-1)! } : { table: cursor.table + 1, after: null },
  );
}

function previousRow(cursor: Position, rows: Row[], rowid: unknown): string | null {
  const index = rows.findIndex((row) => row.cursor === rowid);
  return index > 0 ? String(rows[index - 1]!.cursor) : cursor.after;
}

function revisionChanges(row: Row): { docId: string; text: string }[] | undefined {
  const changes: unknown = JSON.parse(str(row, "changes_json"));
  if (
    !Array.isArray(changes) ||
    !changes.every(
      (change) =>
        isObj(change) &&
        onlyKeys(change, ["docId", "baseSha", "text"]) &&
        [change.docId, change.baseSha, change.text].every((value) => typeof value === "string") &&
        !HIDDEN.test(change.text as string) &&
        !LINE_BREAKS.test(change.text as string) &&
        !tooDeep(change.text as string),
    )
  )
    return undefined;
  return changes;
}
