// POST /api/admin/new-term (SPEC.md §11; §19): an admin closes the cycle. Admin only (the route refuses everyone else before the body is
// read, and the batch asserts it again). ONE transaction, guarded by the data_version the admin's list was read at, so a write landing between
// the preview and Close (a status, a new proposal, an edit, a second Close) makes the whole close a 409 and writes nothing.
// Every open filed proposal of the set is closed (`cycle-closed`, never withdrawn) with the outcome noted; the chosen top-level ones are carried
// into the new cycle as NEW proposals that copy the current revision as it is, so each old decision stays bound to its own wording (R3).
// The set's cycle, convention and committee rules change through the shared validator; the report order and the set's machine reviews go.
import { deriveState, type StatusConfig } from "../core/deriveState";
import { cycleSlug } from "../core/admin";
import { setZone } from "../core/format";
import { MAX_DETAIL, listed } from "../core/auditLog";
import { nextLetter } from "../core/ids";
import { renumbered } from "../core/dependsOn";
import { decidedEntries, decidedSet } from "../core/closingReport";
import { closeNote, closeRows, MAX_NOTE, originText, type CycleArchive } from "../core/newTerm";
import { keepsOut } from "../core/decision";
import { reportMarkdown } from "../core/interim";
import { heldOver } from "../core/proposalView";
import { redactSnapshot } from "../core/redact";
import { cycleProposals } from "../core/select";
import { validateSetConfig } from "../core/setConfig";
import type { D1Statement } from "./d1";
import { MAX_ROW } from "./backup";
import { adminGuard, lost, problems, endFounding } from "./admin";
import { auditRows } from "./auditLog";
import { FIELDS, mergeConfig } from "./committee";
import { refuse } from "./read";
import { badDate, callerDay } from "./status";
import { assembleSnapshot } from "./snapshot";
import { LINE_BREAKS, SET_ID, bump, byteLength, commit, created, guard, isObj, oneLine, readVersion, type Ctx, canon } from "./writeKit";

type Choice = { number: number; carry: boolean; note: string; ratifyStatus?: string };
type Open = {
  number: number;
  id: string;
  parent_id: string | null;
  status_id: string;
  cycle: string;
  proposer_fingerprint: string | null;
  proposer_name: string;
  current_rev: number;
  passed_first: string | null;
  group_id: number | null;
  report_number: string | null;
  condition_text: string | null;
  no_change: number;
};

const bad = () => refuse(400, "bad-request");

/** Open proposals one close can take. */
const MAX_ROWS = 2000;
/** The admin's choice for each row, or undefined when any is malformed or a number repeats. */
function parseRows(v: unknown): Choice[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Choice[] = [];
  for (const r of v) {
    if (!isObj(r) || Object.keys(r).some((k) => !["number", "outcome", "note", "ratifyStatus"].includes(k))) return undefined;
    const { number, outcome, note, ratifyStatus } = r;
    if (!Number.isSafeInteger(number) || (number as number) < 1 || (outcome !== "carry" && outcome !== "close")) return undefined;
    if (note !== undefined && note !== "" && oneLine(note, MAX_NOTE) === undefined) return undefined;
    if (ratifyStatus !== undefined && (outcome !== "carry" || typeof ratifyStatus !== "string")) return undefined;
    if (out.some((c) => c.number === number)) return undefined;
    out.push({
      number: number as number,
      carry: outcome === "carry",
      note: (note as string | undefined) ?? "",
      ...(ratifyStatus !== undefined && { ratifyStatus: ratifyStatus as string }),
    });
  }
  return out;
}

export async function newTerm(ctx: Ctx): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, expectedDataVersion, expected } = body;
  if (Array.isArray(body["rows"]) && body["rows"].length > MAX_ROWS) return refuse(409, "too-many-open");
  const rows = parseRows(body["rows"]);
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !Number.isSafeInteger(expectedDataVersion) ||
    !isObj(expected) ||
    Object.keys(expected).some((k) => !(FIELDS as readonly string[]).includes(k)) ||
    typeof body["cycle"] !== "string" ||
    !rows
  )
    return bad();
  // The instance's day, as the admin's browser sends it, dates everything the close records: the Worker's day or one either side, never a back-dated close.
  const date = callerDay(body["date"], now);
  if (date === undefined) return badDate();

  // Everything the close relies on, read in one transaction at one data_version.
  const [version, setRow, open, used, cycles, max] = (await db.batch([
    db.prepare("SELECT data_version AS v FROM instance_settings WHERE id = 1"),
    db.prepare("SELECT config_json, new_term_json FROM sets WHERE id = ?").bind(set),
    db
      .prepare(
        "SELECT p.number, p.id, p.parent_id, p.status_id, p.cycle, p.proposer_fingerprint, p.proposer_name, p.current_rev, p.passed_first, p.group_id, r.report_number, r.condition_text, r.changes_json = '[]' AS no_change FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.state = 'open' AND p.number IS NOT NULL ORDER BY p.number",
      )
      .bind(set),
    db.prepare("SELECT id FROM proposals WHERE set_id = ? AND number IS NOT NULL").bind(set),
    // Filed proposals only: an unfiled idea is not in any cycle's list, and filing it later puts it in the cycle current then.
    db.prepare("SELECT DISTINCT cycle FROM proposals WHERE set_id = ? AND number IS NOT NULL").bind(set),
    db.prepare("SELECT COALESCE(MAX(number), 0) AS n, COALESCE(MAX(group_id), 0) AS g FROM proposals"),
  ])) as Array<{ results: Array<Record<string, unknown>> }>;
  const read = setRow?.results[0]?.["config_json"] as string | undefined;
  if (read === undefined) return refuse(404, "not-found");
  if (version?.results[0]?.["v"] !== expectedDataVersion) return refuse(409, "conflict");
  const savedReceipt = setRow?.results[0]?.["new_term_json"];
  const prior = typeof savedReceipt === "string" ? (JSON.parse(savedReceipt) as CycleArchive) : null;
  if (prior && !prior.cleared) return refuse(409, "term-incomplete");
  const held = JSON.parse(read) as Record<string, unknown>;
  if (FIELDS.some((k) => canon(held[k]) !== canon(expected[k]))) return refuse(409, "conflict");

  const patch = Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  const { report_order: _report, agenda_order: _agenda, ...merged } = mergeConfig(held, patch);
  const checked = validateSetConfig(merged);
  if (!checked.config) return problems(400, "invalid-config", checked.errors);
  const cycle = checked.config.cycle;
  // The past-cycle view tells cycles apart by slug (SPEC §11): a label any proposal of the set already has, or the one being closed, is refused.
  const usedSlugs = new Set([String(held["cycle"]), ...(cycles?.results ?? []).map((c) => String(c["cycle"]))].map(cycleSlug));
  if (usedSlugs.has(cycleSlug(cycle))) return refuse(409, "cycle-used");

  const openRows = (open?.results ?? []) as unknown as Open[];
  if (rows.length !== openRows.length || openRows.some((p) => !rows.some((r) => r.number === p.number))) return refuse(409, "rows-changed");
  const statuses = checked.config.statuses as StatusConfig[];
  const byNumber = new Map(openRows.map((p) => [p.number, p]));
  for (const r of rows.filter((x) => x.carry)) {
    // Only a top-level proposal is carried: an amendment's wording is relative to an old revision of its parent (R6).
    if (byNumber.get(r.number)!.parent_id !== null) return bad();
    // A report that asks for no change answers a decision of the cycle that closes: carried, it would propose nothing.
    if (byNumber.get(r.number)!.no_change === 1) return refuse(409, "no-change-report");
    if (
      r.ratifyStatus !== undefined &&
      !statuses.some((s) => s.id === r.ratifyStatus && s.decided === true && s["in_package"] === true && s.applies_to.includes("proposal"))
    )
      return bad();
  }

  let initial: string;
  try {
    initial = deriveState([], statuses, "proposal").status;
  } catch {
    return refuse(500, "bad-config"); // a set with no default proposal status cannot take a carried proposal
  }
  // The report is frozen, and the reasons for hold-overs read, at the same revision the transaction guards.
  const raw = await assembleSnapshot(db, { now: () => now });
  if (raw.revision !== expectedDataVersion) return lost(db, member.fingerprint);
  const snapshot = raw.visibility === "redacted" ? redactSnapshot(raw) : raw;
  const found = snapshot.sets.find((s) => s.id === set);
  if (!found) return lost(db, member.fingerprint);
  // The convention that passed it: the one in the closing config, unless that is dated after today (the next one, set early).
  const convention =
    isObj(held["convention"]) && String(held["convention"]["date"]) <= date
      ? (held["convention"] as { name: string; date: string })
      : undefined;
  const heldNote = (id: string) => {
    const p = found.proposals.find((x) => x.id === id);
    return p && heldOver(found, p)?.note;
  };
  const ids = (used?.results ?? []).map((r) => String(r["id"]));
  let number = Number(max?.results[0]?.["n"] ?? 0);
  const cutoff = number;
  const carried: CycleArchive["carried"] = [];
  const carries: D1Statement[] = [];
  const carrying = rows.filter((x) => x.carry);
  const filed = new Set(ids);
  // What went together and is carried together stays so, under a number of its own: a closed proposal and its copy never share a group.
  // One carried without any it went with goes with nothing.
  let group = Number(max?.results[0]?.["g"] ?? 0);
  const together = new Map<number, number>();
  for (const r of carrying) {
    const held = byNumber.get(r.number)!.group_id;
    if (held !== null && !together.has(held) && carrying.filter((x) => byNumber.get(x.number)!.group_id === held).length > 1)
      together.set(held, ++group);
  }
  // Every new letter is chosen before any copy is written, since one carried line may name a proposal carried after it.
  const letters = new Map(
    carrying.map((r) => {
      const id = nextLetter(ids);
      ids.push(id);
      return [byNumber.get(r.number)!.id, id] as const;
    }),
  );
  for (const r of carrying) {
    const old = byNumber.get(r.number)!;
    const id = letters.get(old.id)!;
    number += 1;
    carried.push({ from: old.number, number, id, ...(r.ratifyStatus && { ratifyStatus: r.ratifyStatus }) });
    const passedFirst = r.ratifyStatus !== undefined;
    // Carried to be ratified a second time (not reached again): it still passed first when it first did.
    const firstPassage = old.passed_first ?? old.cycle;
    const origin = originText(
      { number: old.number, id: old.id, cycle: old.cycle, ...(old.report_number !== null && { reportNumber: old.report_number }) },
      passedFirst ? firstPassage : undefined,
      r.note,
      heldNote(old.id),
    );
    carries.push(
      db
        .prepare(
          "INSERT INTO proposals (set_id, id, number, cycle, parent_id, proposer_fingerprint, proposer_name, status_id, state, lock_state, current_rev, passed_first, group_id, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 'open', ?, 1, ?, ?, ?, ?)",
        )
        .bind(
          set,
          id,
          number,
          cycle,
          old.proposer_fingerprint,
          old.proposer_name,
          r.ratifyStatus ?? initial,
          passedFirst ? "decided" : "draft",
          passedFirst ? firstPassage : null,
          together.get(old.group_id ?? 0) ?? null,
          now,
          now,
        ),
      // The old current revision as it is: the same wording on the same base, so the new cycle brings it current with Update (SPEC §5, behind).
      // Its alternatives named proposals of the closed cycle, so they are not carried; nor is the old report number. Its Depends on
      // line is, naming the copies of those carried with it.
      db
        .prepare(
          "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_fingerprint, editor_name, reason, title, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, created_at) SELECT set_id, ?, 1, ?, ?, 'seed', title, sections_json, blanks_json, '[]', ?, ?, NULL, changes_json, ? FROM proposal_revisions WHERE set_id = ? AND proposal_id = ? AND rev = ?",
        )
        .bind(
          id,
          member.fingerprint,
          member.name,
          old.condition_text === null ? null : renumbered(old.condition_text, filed, letters),
          origin,
          now,
          set,
          old.id,
          old.current_rev,
        ),
      // The first passage was the convention's act (R5): recorded on the date of the convention that passed it. Carried again, the old
      // item's own first-passage record is copied.
      ...(passedFirst
        ? [
            db
              .prepare(
                "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_fingerprint, recorder_name, recorded_date, note, created_at) VALUES (?1, ?2, ?3, 'status', 1, ?4, ?5, COALESCE((SELECT recorded_date FROM status_events WHERE set_id = ?1 AND proposal_id = ?9 AND event_kind = 'status' AND bound_rev = 1 ORDER BY id LIMIT 1), ?6), COALESCE((SELECT note FROM status_events WHERE set_id = ?1 AND proposal_id = ?9 AND event_kind = 'status' AND bound_rev = 1 ORDER BY id LIMIT 1), ?7), ?8)",
              )
              .bind(
                set,
                id,
                r.ratifyStatus,
                member.fingerprint,
                member.name,
                old.passed_first === null && convention ? convention.date : date,
                old.passed_first === null && convention ? `Passed first at ${convention.name}` : `Passed first in ${firstPassage}`,
                now,
                old.passed_first !== null ? old.id : null,
              ),
          ]
        : []),
    );
  }
  const carriedAs = new Map(carried.map((c) => [c.from, c.number]));

  const priorCutoff = prior?.cutoff ?? 0;
  const included = cycleProposals(found, found.config.cycle).filter((p) => p.state === "open" || p.number > priorCutoff);
  const closing = { ...found, proposals: included };
  const receipt = { id: crypto.randomUUID(), cycle, previous: found.config.cycle, carried, closed: openRows.length, cleared: false };
  const noted = new Map(rows.map((r) => [r.number, r.note.replace(/\.$/, "")]));
  const decided = decidedEntries(closing, (p) => {
    const as = carried.find((c) => c.from === p.number)?.id;
    return closeNote(noted.get(p.number) ?? "", as) ?? "No outcome recorded";
  });
  const frozen = (comments: boolean) => {
    const options = { comments, closing: true, today: date, decided };
    // Its bare dates are the instance's days (SPEC §5, Dates). Nothing is awaited in between, so no other request sees the zone.
    setZone(snapshot.organization?.timeZone);
    try {
      return reportMarkdown(snapshot, decidedSet(closing), new Date(now), options);
    } finally {
      setZone();
    }
  };
  const archive: CycleArchive = {
    ...receipt,
    name: found.config.name,
    cutoff,
    included: included.map((p) => p.number),
    rows: closeRows(closing, snapshot),
    statuses: found.config.statuses.map((s) => [s.id, s.label, keepsOut(s)]),
    report: frozen(true),
  };

  const configJson = JSON.stringify(merged);
  let archiveJson = JSON.stringify(archive);
  // Reserve room for the SQLite row header, sort order, and later updates to the cleared flag.
  const tooLarge = () => byteLength(configJson) + byteLength(archiveJson) + byteLength(set) + byteLength(now) + 128 > MAX_ROW;
  // Posted comments cannot be shortened and anyone listed can add them, so they never refuse a close: they stay in D1 and the backup.
  if (tooLarge()) archiveJson = JSON.stringify({ ...archive, report: frozen(false) });
  if (tooLarge()) return refuse(409, "cycle-report-too-large");
  // The log names the year closed and the one begun, then what else changes. A cycle label may hold a break that a log line may not, so it
  // is flattened.
  const year = (label: unknown) => String(label).replace(new RegExp(LINE_BREAKS, "g"), " ");
  const years = `${year(held["cycle"])} to ${year(cycle)}`;
  const logged = listed([
    years.length <= MAX_DETAIL ? years : `to ${year(cycle)}`,
    ...(["convention", "committee_rules"] as const).filter((k) => canon(held[k]) !== canon(merged[k])),
  ]);
  const done = await commit(db, [
    adminGuard(db, member.fingerprint),
    guard(db, "(SELECT data_version FROM instance_settings WHERE id = 1) = ?", expectedDataVersion),
    guard(
      db,
      "EXISTS (SELECT 1 FROM sets WHERE id = ? AND config_json = ? AND (new_term_json IS NULL OR json_extract(new_term_json, '$.cleared') = 1))",
      set,
      read,
    ),
    // Each closed proposal's event names its status as it stands; events first, since they read the state the update changes.
    ...openRows.map((p) =>
      db
        .prepare(
          "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, created_at) SELECT set_id, id, status_id, 'cycle-closed', ?, ?, ?, ?, ? FROM proposals WHERE set_id = ? AND id = ?",
        )
        .bind(
          member.fingerprint,
          member.name,
          date,
          closeNote(rows.find((r) => r.number === p.number)!.note, carriedAs.get(p.number)),
          now,
          set,
          p.id,
        ),
    ),
    db
      .prepare("UPDATE proposals SET state = 'cycle-closed', updated_at = ? WHERE set_id = ? AND state = 'open' AND number IS NOT NULL")
      .bind(now, set),
    ...carries,
    db.prepare("UPDATE sets SET config_json = ?, new_term_json = ?, updated_at = ? WHERE id = ?").bind(configJson, archiveJson, now, set),
    // Machine reviews of the finished cycle do not carry into the new term.
    db.prepare("DELETE FROM rankings WHERE set_id = ?").bind(set),
    db.prepare("DELETE FROM meeting_now WHERE set_id = ?").bind(set),
    db.prepare("DELETE FROM reviews WHERE set_id = ?").bind(set),
    endFounding(db, set),
    ...auditRows(db, now, member.fingerprint, "new-term", { set, detail: logged }),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) return lost(db, member.fingerprint);
  return created({
    set,
    cycle,
    carried: carried.map(({ from, number, id }) => ({ from, number, id })),
    closed: openRows.length,
    receipt,
    dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"] ?? null,
  });
}
