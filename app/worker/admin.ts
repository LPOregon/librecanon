// The admin endpoints of the Worker (SPEC.md §7, §10, §12, §15): import a set, seed it, delete it. Admin (`members.admin = 1`), or the holder of a
// founding-chair grant within it (§10); asserted again INSIDE the write transaction (as the role is for the other writes), so a demotion takes effect at once.
// Each is one db.batch, guards first; a request refused by a check made beforehand changes nothing, and a lost race fails whole.
import { ended } from "../core/edit/draft";
import { tooDeep } from "../core/markdown";
import { FAILSAFE_SCHEMA, JSON_SCHEMA, load } from "js-yaml";
import { deriveState, type EventKind, type StatusConfig } from "../core/deriveState";
import { validateSetConfig } from "../core/setConfig";
import { cycleSlug } from "../core/admin";
import { listed } from "../core/auditLog";
import { inputProblems } from "../core/merge/blank-lines";
import { splitlines } from "../core/merge/merge";
import type { D1 } from "./d1";
import { sha256Hex } from "../core/hash";
import { auditRows } from "./auditLog";
import { refuse } from "./read";
import { planSeed } from "./seed";
import { revisionRow } from "./propose";
import {
  HIDDEN,
  LINE_BREAKS,
  SET_ID,
  bump,
  byteLength,
  canon,
  commit,
  created,
  guard,
  holds,
  isObj,
  readVersion,
  type Ctx,
} from "./writeKit";

const MAX_FILE = 1_000_000; // bytes: a D1 row holds at most 2 MB

/** A refusal that lists every problem found, so the admin fixes them in one pass. */
export const problems = (status: number, error: string, list: string[]): Response =>
  new Response(JSON.stringify({ error, problems: list }), { status, headers: refuse(status, error).headers });

const isAdmin = (db: D1, fingerprint: string) =>
  db
    .prepare("SELECT 1 AS ok FROM members WHERE fingerprint = ? AND admin = 1")
    .bind(fingerprint)
    .first()
    .then((r) => r !== null);
export const adminGuard = (db: D1, fingerprint: string) =>
  guard(db, "EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1)", fingerprint);
/** A founding grant not yet used: the holder may import one new set. */
const pendingGrant = (fingerprint: string): [string, unknown[]] => [
  "EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND founding = '')",
  [fingerprint],
];
/** The founder of `set`, still its chair: while it holds no filed proposal they may replace their import and seed it. */
const foundedBy = (fingerprint: string, set: string): [string, unknown[]] => [
  "EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND founding = ?) AND EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND set_id = ? AND role = 'chair')",
  [fingerprint, set, fingerprint, set],
];
/** An admin's change to a set ends its founder's right to replace or seed it (SPEC §10): their next upload must not undo it. */
export const endFounding = (db: D1, set: string) => db.prepare("UPDATE members SET founding = NULL WHERE founding = ?").bind(set);
const chairsFounded = (m: Ctx["member"]) => !!m.founding && m.roles[m.founding] === "chair";
/** Who, short of an admin, may reach each route (refused before the body is read); the handler holds them to their one set. */
export const mayFoundImport = (m: Ctx["member"]) => m.founding === "" || chairsFounded(m);
export const mayFoundSeed = chairsFounded;
/** After a failed batch of a founding chair's: their right is gone (403), what barred them has happened (409, named), or something else moved (409). */
const lostGrant = async (db: D1, grant: [string, unknown[]], barred: [string, unknown[]], code: string) =>
  !(await holds(db, grant)) ? refuse(403, "forbidden") : refuse(409, (await holds(db, barred)) ? code : "conflict");
const hasFiled = (set: string): [string, unknown[]] => ["EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND number IS NOT NULL)", [set]];

/** After a failed batch: the admin was demoted during the request (403), or someone else changed what it relied on (409). */
export const lost = async (db: D1, fingerprint: string) =>
  (await isAdmin(db, fingerprint)) ? refuse(409, "conflict") : refuse(403, "forbidden");

const parseYaml = (text: string, failsafe = false): unknown => {
  try {
    // JSON_SCHEMA: true/false and numbers, but a bare date stays text. FAILSAFE: every scalar is text (front matter).
    // No aliases: a few hundred bytes of them expand to megabytes.
    return load(text, { schema: failsafe ? FAILSAFE_SCHEMA : JSON_SCHEMA, maxAliases: 0 });
  } catch {
    return undefined;
  }
};

/** `source` and `adopted` from a document's front matter (the block between two `---` lines at the top), as text. */
function frontMatter(text: string): { source: string | null; adopted: string | null } | undefined {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return { source: null, adopted: null };
  const v = parseYaml(m[1] ?? "", true);
  if (!isObj(v)) return undefined;
  const pick = (k: string) => (typeof v[k] === "string" && v[k].length <= 500 ? v[k] : null);
  return { source: pick("source"), adopted: pick("adopted") };
}

/** What makes a document text unfit to store (SPEC §4, §15): every problem, so the admin fixes them in one pass. */
function documentProblems(text: string): string[] {
  return [
    ...(text.trim() === "" ? ["is empty"] : []),
    ...(byteLength(text) > MAX_FILE ? [`is longer than ${MAX_FILE} bytes`] : []),
    ...(LINE_BREAKS.test(text) || text.includes("\u0000") ? ["contains a line break other than a newline, or NUL"] : []),
    ...(HIDDEN.test(text) ? ["contains a text-direction control, a tag character or half of a surrogate pair"] : []),
    ...(tooDeep(text) ? ["nests quotes or lists more than 32 deep"] : []),
    ...inputProblems(splitlines(text)),
    ...(frontMatter(text) ? [] : ["has front matter that is not a mapping"]),
    ...frontTooLong(text),
  ];
}

/** Front-matter values the store would drop (`frontMatter` keeps at most 500 characters of each): refused, not silently lost. */
function frontTooLong(text: string): string[] {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const v = m ? parseYaml(m[1] ?? "", true) : undefined;
  return isObj(v)
    ? ["source", "adopted"]
        .filter((k) => typeof v[k] === "string" && v[k].length > 500)
        .map((k) => `front matter ${k} is longer than 500 characters`)
    : [];
}

type DocConfig = { id: string; file: string; title: string; kind?: string; amendment_rules?: unknown; default_rule?: unknown };

/** Whether changing the held cycle to `next` is refused: filed proposals sit under the held slug (a rename would orphan them; New term moves on) or already under the new one (a past cycle; SPEC §11). */
export const cycleTaken = (held: unknown, next: unknown, used: ReadonlyArray<unknown>): boolean => {
  const [from, to] = [cycleSlug(String(held)), cycleSlug(String(next))];
  return to !== from && used.some((c) => [from, to].includes(cycleSlug(String(c))));
};

/** POST /api/admin/import-set {config, files}: a set's `config.yml` as text, and each document it lists as `files[<file>]`. Creates the set or replaces its config and documents. */
export async function importSet({ db, member, body, now }: Ctx): Promise<Response> {
  // Someone who is not an admin reached here on a founding grant: a pending one imports a set that does not exist; a used one only replaces the set it made.
  const founder = !member.admin;
  const pending = founder && member.founding === "";
  const files = body["files"];
  if (typeof body["config"] !== "string" || body["config"].length > 200_000 || !isObj(files)) return refuse(400, "bad-request");
  const parsed = parseYaml(body["config"]);
  if (parsed === undefined) return refuse(400, "bad-yaml");
  const checked = validateSetConfig(parsed);
  if (!checked.config) return problems(400, "invalid-config", checked.errors);
  const config = checked.config;
  const set = config.id;
  if (!SET_ID.test(set)) return refuse(400, "bad-request");
  if (founder && !pending && member.founding !== set) return refuse(403, "forbidden");
  const docs = config.documents as DocConfig[];
  const statusIds = config.statuses.map((s) => s.id);
  const packaged = config.statuses.filter((s) => s.in_package === true).map((s) => s.id);

  // What the set holds now: its config, its documents, and every proposal and recorded event. The new config must read them as they are read today.
  const [held, existingDocs, proposals, events] = (await db.batch([
    db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set),
    // The texts are read only for a config-only import (no files uploaded), the one path that keeps them.
    db
      .prepare(
        Object.keys(files).length === 0
          ? "SELECT id, sha, text, source, adopted FROM documents WHERE set_id = ?"
          : "SELECT id, sha FROM documents WHERE set_id = ?",
      )
      .bind(set),
    db
      .prepare(
        "SELECT p.number, p.id, p.parent_id, p.status_id, p.lock_state, p.cycle, EXISTS (SELECT 1 FROM minority_reports m WHERE m.set_id = p.set_id AND m.proposal_id = p.id) AS declared FROM proposals p WHERE p.set_id = ? AND p.number IS NOT NULL",
      )
      .bind(set),
    db
      .prepare("SELECT id, proposal_id, event_kind, status_id, reconsiders_event_id FROM status_events WHERE set_id = ? ORDER BY id")
      .bind(set),
  ])) as Array<{ results: Array<Record<string, unknown>> }>;
  const heldConfig = held?.results[0]?.["config_json"] as string | undefined;
  if (pending && heldConfig !== undefined) return refuse(409, "set-exists");
  const heldParsed =
    heldConfig === undefined
      ? undefined
      : (JSON.parse(heldConfig) as { cycle?: unknown; documents?: DocConfig[]; report_order?: unknown; agenda_order?: unknown });
  const heldDocs = existingDocs?.results ?? [];
  const proposalRows = proposals?.results ?? [];
  const eventRows = events?.results ?? [];
  if (founder && proposalRows.length) return refuse(409, "not-empty"); // the proposal-count guard below holds it at none
  if (
    heldParsed &&
    cycleTaken(
      heldParsed.cycle,
      config.cycle,
      proposalRows.map((p) => p["cycle"]),
    )
  )
    return refuse(409, "cycle-used");
  // No files for a set that exists: the config alone. It must list the same documents under the same file names, and each text is the stored one.
  const configOnly = heldParsed !== undefined && Object.keys(files).length === 0;
  // The chair's two orders are kept unless the uploaded config sets them (SPEC §15).
  for (const key of ["report_order", "agenda_order"] as const)
    if (config[key] === undefined && heldParsed?.[key] !== undefined) (config as Record<string, unknown>)[key] = heldParsed[key];

  const list: string[] = [];
  const texts = new Map<string, { text: string; sha: string; source: string | null; adopted: string | null }>();
  if (configOnly) {
    for (const d of docs) {
      const was = heldParsed.documents?.find((h) => h.id === d.id);
      const row = heldDocs.find((r) => r["id"] === d.id);
      if (!was || !row) list.push(`${d.id}: a new document needs its file uploaded`);
      else if (was.file !== d.file)
        list.push(
          `${d.id}: file is ${d.file} but the stored document was uploaded as ${was.file}; to change a file name, upload the files too`,
        );
      else
        texts.set(d.id, {
          text: String(row["text"]),
          sha: String(row["sha"]),
          source: (row["source"] as string | null) ?? null,
          adopted: (row["adopted"] as string | null) ?? null,
        });
    }
  } else {
    for (const name of Object.keys(files)) if (!docs.some((d) => d.file === name)) list.push(`${name}: uploaded but no document lists it`);
    for (const d of docs) {
      const sent = Object.hasOwn(files, d.file) ? files[d.file] : undefined;
      if (typeof sent !== "string") {
        list.push(`${d.id}: no file uploaded as ${d.file}`);
        continue;
      }
      const text = ended(sent);
      const bad = documentProblems(text);
      const front = frontMatter(text);
      for (const m of bad) list.push(`${d.id}: ${m}`);
      if (!bad.length && front) texts.set(d.id, { text, sha: await sha256Hex(text), ...front });
    }
  }
  for (const r of heldDocs)
    if (!docs.some((d) => d.id === r["id"]))
      list.push(`${r["id"]}: document is in the set but not in this config (a document is never removed: proposals may rest on it)`);
  const inUse = new Set([...proposalRows, ...eventRows].map((r) => String(r["status_id"])));
  for (const id of inUse)
    if (!statusIds.includes(id)) list.push(`status ${id} is still used by a proposal or a recorded decision, so the config cannot drop it`);
  // The status and lock each proposal holds must still be what its recorded events give under the new config (SPEC §5; restore checks the same).
  for (const p of proposalRows) {
    if (p["declared"] === 1 && packaged.includes(String(p["status_id"])))
      list.push(`#${p["number"]}: a declared minority report cannot be among the recommended proposals`);
    if (!inUse.has(String(p["status_id"])) || !statusIds.includes(String(p["status_id"]))) continue;
    const mine = eventRows
      .filter((e) => e["proposal_id"] === p["id"])
      .map((e) => ({
        id: Number(e["id"]),
        kind: String(e["event_kind"]) as EventKind,
        status: String(e["status_id"]),
        reconsiders: e["reconsiders_event_id"] === null ? null : Number(e["reconsiders_event_id"]),
      }));
    const derived = deriveState(mine, config.statuses as StatusConfig[], p["parent_id"] === null ? "proposal" : "amendment");
    if (derived.status !== p["status_id"] || derived.lock !== p["lock_state"])
      list.push(
        `#${p["number"]}: ${p["status_id"]}/${p["lock_state"]} would read as ${derived.status}/${derived.lock} under this config (a status in use cannot change whether it decides, which kind it applies to, or the default of its kind)`,
      );
  }
  if (list.length) return problems(400, "invalid-set", list);
  const before = new Map(heldDocs.map((r) => [String(r["id"]), String(r["sha"])]));

  // The log says what this import changes: the chair a founding grant takes, the documents whose text differs, and the config of a set that had one.
  // The words that are not document ids hold a space, so none reads as one.
  const changes = [
    ...docs.filter((d) => before.get(d.id) !== texts.get(d.id)!.sha).map((d) => d.id),
    ...(heldConfig !== undefined && canon(JSON.parse(heldConfig)) !== canon(config) ? ["the configuration"] : []),
  ];
  const logged = listed([...(pending ? ["founding chair"] : []), ...(changes.length ? changes : ["no change"])]);

  const grant = pending ? pendingGrant(member.fingerprint) : foundedBy(member.fingerprint, set);
  const done = await commit(db, [
    founder ? guard(db, grant[0], ...grant[1]) : adminGuard(db, member.fingerprint),
    // What the checks above read, still as read: the config (another import landed), the events and the proposals (a decision or an item arrived).
    guard(
      db,
      heldConfig === undefined
        ? "NOT EXISTS (SELECT 1 FROM sets WHERE id = ?)"
        : "EXISTS (SELECT 1 FROM sets WHERE id = ? AND config_json = ?)",
      set,
      ...(heldConfig === undefined ? [] : [heldConfig]),
    ),
    ...(packaged.length
      ? [
          guard(
            db,
            "NOT EXISTS (SELECT 1 FROM minority_reports m JOIN proposals p ON p.set_id = m.set_id AND p.id = m.proposal_id WHERE m.set_id = ? AND p.status_id IN (SELECT value FROM json_each(?)))",
            set,
            JSON.stringify(packaged),
          ),
        ]
      : []),
    // Each held text is still the one read: a config-only import writes those back, and the log's list of changed texts was drawn against them.
    // (An import that changed only a text leaves the config as it was, so the config guard does not see it.)
    ...heldDocs.map((r) => guard(db, "EXISTS (SELECT 1 FROM documents WHERE set_id = ? AND id = ? AND sha = ?)", set, r["id"], r["sha"])),
    guard(
      db,
      "(SELECT COALESCE(MAX(id), 0) FROM status_events WHERE set_id = ?) = ? AND (SELECT COUNT(*) FROM proposals WHERE set_id = ? AND number IS NOT NULL) = ?",
      set,
      eventRows.reduce((m, e) => Math.max(m, Number(e["id"])), 0),
      set,
      proposalRows.length,
    ),
    db
      .prepare(
        "INSERT INTO sets (id, sort_order, config_json, updated_at) VALUES (?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM sets), ?, ?) ON CONFLICT (id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at",
      )
      .bind(set, JSON.stringify(config), now),
    ...docs.flatMap((d, i) => {
      const t = texts.get(d.id)!;
      return [
        db
          .prepare(
            "INSERT INTO documents (set_id, id, sort_order, title, kind, source, adopted, amendment_rules_json, default_rule_json, text, sha) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
              "ON CONFLICT (set_id, id) DO UPDATE SET sort_order = excluded.sort_order, title = excluded.title, kind = excluded.kind, source = excluded.source, adopted = excluded.adopted, amendment_rules_json = excluded.amendment_rules_json, default_rule_json = excluded.default_rule_json, text = excluded.text, sha = excluded.sha, previous_sha = CASE WHEN documents.sha = excluded.sha THEN documents.previous_sha ELSE documents.sha END",
          )
          .bind(
            set,
            d.id,
            i,
            d.title,
            d.kind ?? null,
            t.source,
            t.adopted,
            JSON.stringify(d.amendment_rules ?? []),
            d.default_rule === undefined ? null : JSON.stringify(d.default_rule),
            t.text,
            t.sha,
          ),
        // The old text stays here by hash: a proposal written on it is rebased from it (SPEC §6, §7). A config-only import leaves the texts as they are.
        ...(configOnly
          ? []
          : [
              db.prepare("INSERT OR IGNORE INTO base_texts (set_id, doc_id, sha, text) VALUES (?, ?, ?, ?)").bind(set, d.id, t.sha, t.text),
            ]),
      ];
    }),
    // The founding chair takes the chair of the set they made, and the grant names it from now on.
    ...(pending
      ? [
          db.prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, ?, 'chair')").bind(member.fingerprint, set),
          db.prepare("UPDATE members SET founding = ? WHERE fingerprint = ?").bind(set, member.fingerprint),
        ]
      : []),
    ...(founder ? [] : [endFounding(db, set)]),
    ...auditRows(db, now, member.fingerprint, "import-set", { set, detail: logged }),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict)
    return !founder
      ? lost(db, member.fingerprint)
      : pending
        ? lostGrant(db, grant, ["EXISTS (SELECT 1 FROM sets WHERE id = ?)", [set]], "set-exists")
        : lostGrant(db, grant, hasFiled(set), "not-empty");
  return created({
    set,
    documents: docs.map((d) => ({ id: d.id, sha: texts.get(d.id)!.sha, changed: before.get(d.id) !== texts.get(d.id)!.sha })),
    ignored: checked.ignored,
    dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"] ?? null,
  });
}

/** POST /api/admin/seed {seed}: a seed file as text. Writes each proposal it holds, in one transaction, or none. */
export async function seed(ctx: Ctx): Promise<Response> {
  const { db, member, body, now } = ctx;
  if (typeof body["seed"] !== "string" || byteLength(body["seed"]) > MAX_FILE) return refuse(400, "bad-request");
  const parsed = parseYaml(body["seed"]);
  if (!isObj(parsed)) return refuse(400, "bad-yaml");
  const set = parsed["set"];
  if (typeof set !== "string" || !SET_ID.test(set)) return refuse(400, "bad-request");
  const founder = !member.admin;
  if (founder && member.founding !== set) return refuse(403, "forbidden");

  const [setRow, docs, ids] = (await db.batch([
    db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set),
    db.prepare("SELECT id, text, sha FROM documents WHERE set_id = ?").bind(set),
    db.prepare("SELECT id FROM proposals WHERE set_id = ? AND number IS NOT NULL").bind(set),
  ])) as Array<{ results: Array<Record<string, string>> }>;
  const configJson = setRow?.results[0]?.["config_json"];
  if (configJson === undefined) return refuse(404, "not-found"); // import the set first
  if (founder && ids?.results.length) return refuse(409, "not-empty");
  const config = JSON.parse(configJson) as { cycle: string; statuses: never; template: never; documents: Array<{ id: string }> };
  const adopted = new Map((docs?.results ?? []).map((d) => [String(d["id"]), String(d["text"])]));
  const shas = new Map((docs?.results ?? []).map((d) => [String(d["id"]), String(d["sha"])]));

  const { plan, skipped, errors } = await planSeed(parsed, config, adopted, new Set((ids?.results ?? []).map((r) => String(r["id"]))));
  if (errors.length) return problems(400, "invalid-seed", errors);
  if (!plan.length) return created({ set, proposals: [], skipped, dataVersion: null });

  const grant = foundedBy(member.fingerprint, set);
  const done = await commit(db, [
    founder ? guard(db, grant[0], ...grant[1]) : adminGuard(db, member.fingerprint),
    ...(founder ? [guard(db, "NOT EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND number IS NOT NULL)", set)] : []),
    // The base the plan was built on: the set's config and every adopted text must be as they were read, and each text kept by hash so a rebase can find it.
    guard(db, "EXISTS (SELECT 1 FROM sets WHERE id = ? AND config_json = ?)", set, configJson),
    ...[...shas].map(([doc, sha]) =>
      guard(
        db,
        "EXISTS (SELECT 1 FROM documents WHERE set_id = ? AND id = ? AND sha = ?) AND EXISTS (SELECT 1 FROM base_texts WHERE set_id = ? AND doc_id = ? AND sha = ?)",
        set,
        doc,
        sha,
        set,
        doc,
        sha,
      ),
    ),
    // Parents come before their amendments in the seed, so each insert finds its parent. The number is taken inside the transaction.
    ...plan.flatMap((p) => [
      db
        .prepare(
          "INSERT INTO proposals (set_id, id, number, cycle, parent_id, proposer_fingerprint, proposer_name, status_id, state, lock_state, current_rev, created_at, updated_at) VALUES (?, ?, (SELECT COALESCE(MAX(number), 0) + 1 FROM proposals), ?, ?, NULL, ?, ?, 'open', 'draft', 1, ?, ?)",
        )
        .bind(set, p.id, config.cycle, p.parent, p.proposer, p.status, now, now),
      revisionRow(db, set, p.id, 1, "seed", ctx, p.draft, { origin: p.origin, report: p.report }),
    ]),
    // Declarations after every proposal, so a report may answer one listed after it. An import has no declarer (SPEC §5).
    ...plan
      .filter((p) => p.minority !== null)
      .map((p) =>
        db
          .prepare(
            "INSERT INTO minority_reports (set_id, proposal_id, for_id, declarer_fingerprint, declarer_name, created_at) VALUES (?, ?, ?, NULL, NULL, ?)",
          )
          .bind(set, p.id, p.minority, now),
      ),
    bump(db, now),
    db.prepare("SELECT id, number FROM proposals WHERE set_id = ? AND number IS NOT NULL ORDER BY number").bind(set),
    readVersion(db),
  ]);
  if (done.conflict) return founder ? lostGrant(db, grant, hasFiled(set), "not-empty") : lost(db, member.fingerprint);
  const n = done.results.length;
  const wanted = new Set(plan.map((p) => p.id));
  return created({
    set,
    proposals: (done.results[n - 2]?.results ?? [])
      .filter((r) => wanted.has(String(r["id"])))
      .map((r) => ({ id: r["id"], number: r["number"] })),
    skipped,
    dataVersion: done.results[n - 1]?.results?.[0]?.["dataVersion"] ?? null,
  });
}

/**
 * POST /api/admin/import-document {set, doc, expectedSha, text}: replace one adopted text with the organization's published one (SPEC §11, §19). `expectedSha` is the text the admin saw; a text imported meanwhile is a conflict. The same text again writes nothing.
 */
export async function importDocument({ db, member, body, now }: Ctx): Promise<Response> {
  const { set, doc, expectedSha, text: sent } = body;
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    typeof doc !== "string" ||
    doc.length > 200 ||
    typeof expectedSha !== "string" ||
    !/^[0-9a-f]{64}$/.test(expectedSha) ||
    typeof sent !== "string"
  )
    return refuse(400, "bad-request");
  const text = ended(sent);
  const [row] = (await db.batch([db.prepare("SELECT sha FROM documents WHERE set_id = ? AND id = ?").bind(set, doc)])) as Array<{
    results: Array<{ sha: string }>;
  }>;
  const held = row?.results[0]?.sha;
  if (held === undefined) return refuse(404, "not-found");
  const bad = documentProblems(text);
  if (bad.length) return problems(400, "invalid-document", bad);
  if (held !== expectedSha) return refuse(409, "conflict");
  const sha = await sha256Hex(text);
  if (sha === held) return created({ set, doc, sha, changed: false, dataVersion: null });
  const front = frontMatter(text)!;
  const done = await commit(db, [
    adminGuard(db, member.fingerprint),
    guard(db, "EXISTS (SELECT 1 FROM documents WHERE set_id = ? AND id = ? AND sha = ?)", set, doc, expectedSha),
    db
      .prepare("UPDATE documents SET previous_sha = sha, text = ?, sha = ?, source = ?, adopted = ? WHERE set_id = ? AND id = ?")
      .bind(text, sha, front.source, front.adopted, set, doc),
    // The old text is already here by its hash; the new one joins it, so a proposal on either can be rebased (SPEC §6, §7).
    db.prepare("INSERT OR IGNORE INTO base_texts (set_id, doc_id, sha, text) VALUES (?, ?, ?, ?)").bind(set, doc, sha, text),
    endFounding(db, set),
    ...auditRows(db, now, member.fingerprint, "import-document", { set, detail: doc }),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) return lost(db, member.fingerprint);
  return created({
    set,
    doc,
    sha,
    changed: true,
    dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"] ?? null,
  });
}

/** What a set owns, child before parent so each DELETE passes its foreign-key checks. Its people (`member_roles`) are not here: they leave through `clear-set`. Nor is `audit_log`: the log outlives the set. */
const SET_TABLES = [
  "passage_suggestions",
  "comments",
  "passage_ideas",
  "minority_signers",
  "minority_reports",
  "report_rationales",
  "status_events",
  "snapshot_edits",
  "snapshot_paths",
  "proposal_revisions",
  "rankings",
  "meeting_now",
  "reviews",
  "proposals",
  "editions",
  "base_texts",
  "documents",
] as const;

/**
 * POST /api/admin/delete-set {set, expectedDataVersion}: delete a set and everything it owns (SPEC §7, §15). `expectedDataVersion` is the record
 * the admin saw. While anyone still holds a role in the set it is refused `409 has-people`: `clear-set` (members.ts) removes them first.
 */
export async function deleteSet({ db, member, body, now }: Ctx): Promise<Response> {
  const { set, expectedDataVersion } = body;
  if (typeof set !== "string" || !SET_ID.test(set) || typeof expectedDataVersion !== "number" || !Number.isSafeInteger(expectedDataVersion))
    return refuse(400, "bad-request");
  const done = await commit(db, [
    adminGuard(db, member.fingerprint),
    guard(db, "EXISTS (SELECT 1 FROM sets WHERE id = ?)", set),
    guard(db, "(SELECT data_version FROM instance_settings WHERE id = 1) = ?", expectedDataVersion),
    guard(db, "NOT EXISTS (SELECT 1 FROM member_roles WHERE set_id = ?)", set),
    ...auditRows(db, now, member.fingerprint, "delete-set", { set }),
    ...SET_TABLES.map((table) => db.prepare(`DELETE FROM ${table} WHERE set_id = ?`).bind(set)),
    db.prepare("DELETE FROM sets WHERE id = ?").bind(set),
    endFounding(db, set),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) {
    const refusal = await lost(db, member.fingerprint);
    if (refusal.status !== 409) return refusal;
    if (!(await db.prepare("SELECT 1 FROM sets WHERE id = ?").bind(set).first())) return refuse(404, "not-found");
    // A record that moved is told before its people: the screen's next step (`clear-set`) would otherwise run against a record the admin never saw.
    const live = await db.prepare("SELECT data_version AS v FROM instance_settings WHERE id = 1").first<{ v: number }>();
    if (live?.v !== expectedDataVersion) return refusal;
    if (await db.prepare("SELECT 1 FROM member_roles WHERE set_id = ?").bind(set).first()) return refuse(409, "has-people");
    return refusal;
  }
  return created({ set, dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"] ?? null });
}
