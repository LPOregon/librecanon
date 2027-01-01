// The stored snapshot (SPEC §7; §10; §20): the private snapshot body in D1, so a full read costs one row instead of an assembly.
// It is derived. A write made during a meeting patches it in its own batch, after the version bump, and only while the body is the one
// revision before that; every other write just leaves it behind, and the next read assembles, serves and stores it. A save never depends
// on the body: if preparing or committing a patch fails, the write is saved without one. The values a patch writes are worked out with
// the assembler's own functions (snapshot.ts), except comments, rebuilt in SQL so the batch can read them back; stored.test.ts holds
// each patched route to a fresh assembly.
import { editsOf, type Edit } from "../core/merge/difflib";
import { mergedLines, mergeEdits, splitlines } from "../core/merge/merge";
import { rebaseProposal } from "../core/compute";
import { sha256Hex } from "../core/hash";
import type { Wording } from "../core/snapshot";
import type { D1, D1Statement } from "./d1";
import { chainBases, type Draft } from "./propose";
import { textAt } from "./rebase";
import {
  behindOf,
  considerationEntry,
  diffTexts,
  editsAgainst,
  layered,
  placementEntryOf,
  proposalEntry,
  revisionWording,
  SERVED,
  statusEntry,
  REVISED_AT,
  WORDING_REV,
  type Adopted,
  type Change,
  type Effective,
  type Row,
} from "./snapshot";
import { NOW_AT, storingEngine } from "./storedBody";
import { refuse } from "./read";
import { commit, guard, meteredDb, type Ctx } from "./writeKit";

/** A patch that declines itself: the write commits without it. Thrown when its queries run out or the shape is not patched; the reason is logged, so it holds no content. */
class PatchDeclined extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "PatchDeclined";
  }
}

// Workers Free allows 50 D1 queries a request, a batch counting as one. A patch may take PATCH_QUERIES of them, and no more than keeps
// the request's total within WRITE_AND_PATCH, which leaves the commit, a retry and an automatic review their share.
const PATCH_QUERIES = 16;
const WRITE_AND_PATCH = 34;
/** Requests that already prepared a patch: a retry reuses the write's guards, never a second patch. */
const attempted = new WeakSet<object>();
const CURRENT = `SELECT b.revision FROM snapshot_body b WHERE b.id = 1 AND b.engine = ? AND b.revision = ${NOW_AT}`;

/** The statements that bring the stored body up to a write, run in its batch after the version bump; none when there is nothing to patch. */
export type Patch = (engine: string) => Promise<D1Statement[]>;

/** `commitPatched`, with the audience the form showed held through the write (SPEC §9). The results are the write's own. */
export async function commitStored(ctx: Ctx, statements: D1Statement[], patch: Patch): ReturnType<typeof commit> {
  if (ctx.shown === undefined) return commitPatched(ctx, statements, patch);
  const held = guard(ctx.db, "EXISTS (SELECT 1 FROM instance_settings WHERE id = 1 AND visibility = ?)", ctx.shown);
  const done = await commitPatched(ctx, [held, ...statements], patch);
  return done.conflict ? done : { conflict: false, results: done.results.slice(1) };
}

/** After a failed batch: the refusal when the audience the form showed is no longer the one that reads this, else null. */
export async function shownRefusal(ctx: Ctx): Promise<Response | null> {
  if (ctx.shown === undefined) return null;
  const row = await ctx.db.prepare("SELECT visibility FROM instance_settings WHERE id = 1").first<{ visibility: string }>();
  return row?.visibility === ctx.shown ? null : refuse(409, "visibility-changed");
}

/** For a write the stored body has no patch for: it is left behind, and the next read assembles it. */
export const noPatch: Patch = async () => [];

/** `commit`, with the patch the write makes to the stored body in the same batch (SPEC §7). The results are the write's own. */
async function commitPatched(ctx: Ctx, statements: D1Statement[], patch: Patch): ReturnType<typeof commit> {
  const route = ctx.route ?? "write";
  const engine = storingEngine(ctx.deps);
  const note = (why: string) => `write: snapshot patch declined (${route}, ${why})`;
  const declined = (why: string): void => console.warn(note(why));
  if (!engine || attempted.has(ctx)) {
    // A retry gets no second patch: preparing one per attempt could spend the request's queries before a commit lands,
    // failing the save with "outcome unknown" (SPEC §20).
    if (engine) console.log(note("retry")); // ordinary contention, not a fault
    return commit(ctx.db, statements);
  }
  attempted.add(ctx);
  // The patch reads ctx.db when it runs: a handle that throws past the cap, so preparing it cannot spend the queries the commit needs.
  const prev = ctx.db;
  let left = Math.min(PATCH_QUERIES, WRITE_AND_PATCH - (ctx.queries?.() ?? 0));
  ctx.db = meteredDb(prev, (n) => {
    left -= n;
    if (left < 0) throw new PatchDeclined("budget");
  });
  let extra: D1Statement[] = [];
  try {
    extra = await patch(engine);
  } catch (e) {
    declined(e instanceof PatchDeclined ? `${e.name}: ${e.message}` : e instanceof Error ? e.name : "Error");
    return commit(prev, statements);
  } finally {
    ctx.db = prev;
  }
  if (!extra.length) return commit(prev, statements);
  try {
    const done = await commit(prev, [...statements, ...extra]);
    return done.conflict ? done : { conflict: false, results: done.results.slice(0, statements.length) };
  } catch (e) {
    // A database error means the batch rolled back whole, whichever statement raised it: save the write without the patch. Anything else may have committed, and is never repeated (SPEC §20).
    if (!(e instanceof Error && e.message.includes("SQLITE_"))) throw e;
    console.error(`write: batch rolled back, saving without the snapshot patch (${route}, ${e.name})`);
    return commit(prev, statements);
  }
}

// A patch claims the body by negating its revision, so each of its statements applies only if the claim did; the last one names the new
// revision. All of it is in one transaction, so no reader sees a claimed body.
const CLAIMED = "WHERE id = 1 AND revision < 0";
const change = (db: D1, expression: string, ...params: unknown[]): D1Statement =>
  db.prepare(`UPDATE snapshot_body SET body = ${expression} ${CLAIMED}`).bind(...params);

/** `changes` to the body, applied only if it is the one revision before this write's, still the one they were worked out from (`read`), and `when` holds. */
function patched(ctx: Ctx, engine: string, changes: D1Statement[], read?: number, when?: [string, unknown[]]): D1Statement[] {
  return [
    ctx.db
      .prepare(
        `UPDATE snapshot_body SET revision = -(revision + 1) WHERE id = 1 AND engine = ? AND revision = ${NOW_AT} - 1${read === undefined ? "" : " AND revision = ?"}${when ? ` AND ${when[0]}` : ""}`,
      )
      .bind(engine, ...(read === undefined ? [] : [read]), ...(when?.[1] ?? [])),
    ...changes,
    ctx.db
      .prepare(
        `UPDATE snapshot_body SET revision = -revision, body = json_set(body, '$.revision', -revision, '$.generatedAt', ?) ${CLAIMED}`,
      )
      .bind(ctx.now),
  ];
}

/** Sets each path to its value. D1 binds at most 100 parameters to a statement. */
function setAll(db: D1, values: Array<[path: string, value: unknown]>): D1Statement[] {
  const out: D1Statement[] = [];
  for (let from = 0; from < values.length; from += 40) {
    const chunk = values.slice(from, from + 40);
    out.push(
      change(
        db,
        `json_set(body${", ?, json(?)".repeat(chunk.length)})`,
        ...chunk.flatMap(([path, value]) => [path, JSON.stringify(value)]),
      ),
    );
  }
  return out;
}
/** Fields to set and, for an optional one without a value, to remove: gathered so that few statements rewrite the body. */
function fields(db: D1) {
  const set: Array<[string, unknown]> = [];
  const gone: string[] = [];
  return {
    set: (path: string, value: unknown): void => void (value === undefined ? gone.push(path) : set.push([path, value])),
    statements(): D1Statement[] {
      const out = setAll(db, set);
      for (let from = 0; from < gone.length; from += 90) {
        const chunk = gone.slice(from, from + 90);
        out.push(change(db, `json_remove(body${", ?".repeat(chunk.length)})`, ...chunk));
      }
      return out;
    },
  };
}
/** Creates `empty` at `path` when nothing is there: an array or object the snapshot leaves out while empty. */
const ensure = (db: D1, path: string, empty: "[]" | "{}"): D1Statement =>
  change(db, `json_set(body, ?1, json(coalesce(json_extract(body, ?1), '${empty}')))`, path);
/** Appends to the array at `path`. `id` names the new row, whose id is known only inside the batch: the newest of its proposal's events. */
const append = (db: D1, path: string, value: unknown, id?: { set: string; proposal: string }): D1Statement =>
  id
    ? change(
        db,
        "json_insert(body, ? || '[#]', json_set(json(?), '$.id', CAST((SELECT MAX(id) FROM status_events WHERE set_id = ? AND proposal_id = ?) AS TEXT)))",
        path,
        JSON.stringify(value),
        id.set,
        id.proposal,
      )
    : change(db, "json_insert(body, ? || '[#]', json(?))", path, JSON.stringify(value));
const setPathOf = (proposalPath: string): string => proposalPath.slice(0, proposalPath.indexOf(".proposals"));
/** The earlier texts a patched wording needs, added to the set's `baseTexts` (SPEC §7). */
function keptTexts(db: D1, setPath: string, kept: Map<string, string>): D1Statement[] {
  if (!kept.size) return [];
  return [
    ensure(db, `${setPath}.baseTexts`, "{}"),
    ...setAll(
      db,
      [...kept].map(([sha, text]) => [`${setPath}.baseTexts."${sha}"`, text]),
    ),
  ];
}

/** A write that changes nothing the snapshot shows (committee-only drafts, suggestions, replies, unaccepted rationales): only the revision moves. */
export const revisionOnly =
  (ctx: Ctx): Patch =>
  async (engine) =>
    patched(ctx, engine, []);

/** A comment: that proposal's comments, read back in the batch. */
export const commentPatch =
  (ctx: Ctx, set: string, id: string): Patch =>
  async (engine) =>
    patched(
      ctx,
      engine,
      [
        change(
          ctx.db,
          `json_set(body, (SELECT path FROM snapshot_paths WHERE set_id = ?1 AND id = ?2) || '.comments', json((SELECT json_group_array(json(c)) FROM (SELECT json_patch(json_object('id', id, 'by', author_name, 'createdAt', created_at, 'body', CASE WHEN ${SERVED} THEN comments.body ELSE '' END), json_object('quote', CASE WHEN ${SERVED} THEN quote END, 'replyTo', reply_to, 'withdrawnAt', withdrawn_at)) AS c FROM comments WHERE set_id = ?1 AND proposal_id = ?2 AND committee_only = 0 ORDER BY created_at, id))))`,
          set,
          id,
        ),
      ],
      undefined,
      ["EXISTS (SELECT 1 FROM snapshot_paths WHERE set_id = ? AND id = ?)", [set, id]],
    );

type Results = Array<{ results: Row[] }>;
/** `reads` in one transaction with the body's revision. Null when the body is not current: there is nothing to patch, and nothing more is read. */
async function whileCurrent(db: D1, engine: string, reads: D1Statement[]): Promise<{ revision: number; results: Row[][] } | null> {
  if (!(await db.prepare(CURRENT).bind(engine).first())) return null;
  const [current, ...rest] = (await db.batch([db.prepare(CURRENT).bind(engine), ...reads])) as Results;
  const revision = current?.results[0]?.["revision"];
  return typeof revision === "number" ? { revision, results: rest.map((r) => r.results) } : null;
}
const pathsOf = (db: D1, set: string, ids: string[]): D1Statement =>
  db.prepare(`SELECT id, path FROM snapshot_paths WHERE set_id = ? AND id IN (${ids.map(() => "?").join(", ")})`).bind(set, ...ids);
const documentsOf = (db: D1, set: string): D1Statement => db.prepare("SELECT id, sha, text FROM documents WHERE set_id = ?").bind(set);
const adoptedOf = (rows: Row[]): Adopted => new Map(rows.map((d) => [String(d["id"]), { text: String(d["text"]), sha: String(d["sha"]) }]));
const changesOf = (row: Row): Change[] => JSON.parse(String(row["changes_json"])) as Change[];

type Position = { id: string; parent_id: string | null; current_rev: number };
export type Recorded = { id: string; next: { status: string; lock: string }; event: Row };

/** The wording revision `boundRev` of a proposal had, read and worked out as the assembler does (SPEC §5). */
async function boundWording(
  db: D1,
  set: string,
  p: Position,
  boundRev: number,
  keep: (sha: string, text: string) => void,
): Promise<Wording | undefined> {
  const bases = await chainBases(db, set, p.parent_id);
  const [revisions, documents, lists] = (await db.batch([
    db
      .prepare("SELECT rev, changes_json, blanks_json FROM proposal_revisions WHERE set_id = ? AND proposal_id = ? AND rev IN (?, ?)")
      .bind(set, p.id, p.current_rev, boundRev),
    documentsOf(db, set),
    db.prepare("SELECT doc_id, edits_json FROM snapshot_edits WHERE set_id = ? AND proposal_id = ? AND rev = ?").bind(set, p.id, boundRev),
  ])) as Results;
  const rows = new Map(revisions!.results.map((r) => [Number(r["rev"]), r]));
  const bound = rows.get(boundRev);
  const current = rows.get(p.current_rev);
  if (!bound || !current) throw new Error("revision missing");
  const behind = bases.behind || changesOf(current).some((c) => bases.expected.get(c.docId) !== c.baseSha);
  const listed = new Map(lists!.results.map((r) => [String(r["doc_id"]), JSON.parse(String(r["edits_json"])) as Edit[]]));
  return revisionWording(
    { boundRev, changes: changesOf(bound), blanks: JSON.parse(String(bound["blanks_json"])) as Wording["blanks"] },
    p.parent_id === null && boundRev === p.current_rev && !behind,
    adoptedOf(documents!.results),
    (c) => textAt(db, set, c.docId, c.baseSha, bases),
    keep,
    (c, base) => listed.get(c.docId) ?? diffTexts(base, c.text),
  );
}

/** The history entry an event row adds: a status (with its new id) or a consideration step. */
function historyAdd(db: D1, set: string, path: string, r: Recorded, wording?: Wording): D1Statement {
  return r.event["event_kind"] === "status"
    ? append(db, `${path}.statusHistory`, statusEntry({ ...r.event, id: 0 }, wording), { set, proposal: r.id })
    : append(db, `${path}.considerationHistory`, considerationEntry({ ...r.event, id: 0 }, wording, undefined), { set, proposal: r.id });
}

/**
 * A status, decision, consideration step or reconsideration on `target`, with the decisions above it reopened in the same write. Not patched
 * while any of them holds an accepted rationale: which of those apply follows the decision that stands, and the next read works it out.
 */
export const statusPatch =
  (ctx: Ctx, set: string, at: Position, target: Recorded, reopened: Recorded[]): Patch =>
  async (engine) => {
    const { db, now } = ctx;
    const all = [target, ...reopened];
    const ids = all.map((r) => r.id);
    const held = await whileCurrent(db, engine, [
      pathsOf(db, set, ids),
      db
        .prepare(
          `SELECT 1 FROM report_rationales WHERE set_id = ? AND proposal_id IN (${ids.map(() => "?").join(", ")}) AND accepted_at IS NOT NULL LIMIT 1`,
        )
        .bind(set, ...ids),
    ]);
    if (!held) return [];
    // An acceptance landing after this read moves the revision, which declines the patch below.
    if (held.results[1]!.length) throw new PatchDeclined("accepted rationale");
    const paths = new Map(held.results[0]!.map((r) => [String(r["id"]), String(r["path"])]));
    if (ids.some((id) => !paths.has(id))) throw new PatchDeclined("no path");
    const kept = new Map<string, string>();
    const boundRev = target.event["bound_rev"];
    const wording =
      boundRev == null ? undefined : await boundWording(db, set, at, Number(boundRev), (sha, text) => void kept.set(sha, text));
    const changes = all.flatMap((r) => {
      const path = paths.get(r.id)!;
      return [
        ...setAll(db, [
          [`${path}.status`, r.next.status],
          [`${path}.locked`, r.next.lock !== "draft"],
          [`${path}.updatedAt`, now],
        ]),
        historyAdd(db, set, path, r, r === target ? wording : undefined),
      ];
    });
    return patched(ctx, engine, [...changes, ...keptTexts(db, setPathOf(paths.get(target.id)!), kept)], held.revision);
  };

/** A placement vote: one more entry in that proposal's placement history. */
export const placementPatch =
  (ctx: Ctx, set: string, id: string, event: Row): Patch =>
  async (engine) => {
    const held = await whileCurrent(ctx.db, engine, [pathsOf(ctx.db, set, [id])]);
    if (!held) return [];
    const path = held.results[0]![0]?.["path"];
    if (typeof path !== "string") throw new PatchDeclined("no path");
    return patched(
      ctx,
      engine,
      [
        ensure(ctx.db, `${path}.placementHistory`, "[]"),
        append(ctx.db, `${path}.placementHistory`, placementEntryOf({ ...event, id: 0 }, undefined), { set, proposal: id }),
      ],
      held.revision,
    );
  };

/** An amendment's edits against the text it was written on, kept for a later parent edit; undefined unless applying them gives its text back. */
type Listed = { edits: Edit[]; eol: boolean };
const applied = (base: string, { edits, eol }: Listed): string => {
  const lines = splitlines(base);
  for (const [from, to, replacement] of [...edits].reverse()) lines.splice(from, to - from, ...replacement);
  return lines.join("\n") + (eol ? "\n" : "");
};
function listOf(base: string, text: string): Listed | undefined {
  const list = { edits: diffTexts(base, text), eol: text.endsWith("\n") };
  return applied(base, list) === text ? list : undefined;
}
const storeList = (db: D1, set: string, id: string, rev: number, doc: string, list: Listed): D1Statement =>
  db
    .prepare("INSERT OR REPLACE INTO snapshot_edits (set_id, proposal_id, rev, doc_id, edits_json, eol) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(set, id, rev, doc, JSON.stringify(list.edits), list.eol ? 1 : 0);

/**
 * Finds the text a hash names, as the assembler does: a revision of the ancestors named (those whose texts are already in hand first), or an
 * adopted text (the current one is already in hand). The lookups that need D1 are bounded: Workers Free allows 50 queries a request, the write's included.
 */
function texts(db: D1, set: string, adopted: Adopted) {
  const known = new Map<string, string>();
  let left = 8;
  return {
    async hold(...held: string[]): Promise<void> {
      for (const text of held) known.set(await sha256Hex(text), text);
    },
    async find(docId: string, sha: string, chain: string[]): Promise<string | undefined> {
      const current = adopted.get(docId);
      const here = known.get(sha) ?? (current?.sha === sha ? current.text : undefined);
      if (here !== undefined) return here;
      if (left-- <= 0) throw new PatchDeclined("earlier texts");
      const found = await textAt(db, set, docId, sha, { chain: chain.map((id) => ({ id })) });
      if (found !== undefined) known.set(sha, found);
      return found;
    },
  };
}

/** The ancestors of a proposal read root first, each layered over the one above (full texts: there are at most a few). */
async function lineage(
  rows: Row[],
  adopted: Adopted,
  find: ReturnType<typeof texts>,
): Promise<{ above: Effective | undefined; chain: string[] }> {
  let above: Effective | undefined;
  const chain: string[] = []; // nearest first
  for (const row of rows) {
    const changes = changesOf(row);
    const higher = [...chain];
    above = await layered(above, adopted, changes, {
      own: (c) => c.text,
      old: (c) => find.find(c.docId, c.baseSha, higher),
      rebase: (c, old, base) => rebaseProposal(old, base, c.text),
    });
    await find.hold(...changes.map((c) => c.text));
    chain.unshift(String(row["id"]));
  }
  return { above, chain };
}
/** A proposal and everything it amends, root first, each at its current revision (?1 set, ?2 the proposal; none for null). */
const upward = (db: D1, set: string, id: string | null): D1Statement =>
  db
    .prepare(
      "WITH RECURSIVE a(id, depth) AS (SELECT ?2, 0 UNION ALL SELECT p.parent_id, a.depth + 1 FROM proposals p JOIN a ON p.set_id = ?1 AND p.id = a.id WHERE p.parent_id IS NOT NULL AND a.depth < 100) SELECT p.id, p.parent_id, p.current_rev, r.changes_json, r.blanks_json FROM a JOIN proposals p ON p.set_id = ?1 AND p.id = a.id JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev ORDER BY a.depth DESC",
    )
    .bind(set, id);

type Filed = {
  set: string;
  id: string;
  parent: string | null;
  rev: number;
  cycle: string;
  status: string;
  proposer: string;
  origin: string | null;
  draft: Draft;
};

/** A new proposal or amendment: its entry appended to its set (its number is the instance's highest, so it goes last), its path, and, for an amendment, its edit lists. */
export const filingPatch =
  (ctx: Ctx, f: Filed): Patch =>
  async (engine) => {
    const { db, now } = ctx;
    const held = await whileCurrent(db, engine, [
      db.prepare("SELECT id FROM sets ORDER BY sort_order, id"),
      documentsOf(db, f.set),
      upward(db, f.set, f.parent),
    ]);
    if (!held) return [];
    const [sets, documents, ancestors] = held.results as [Row[], Row[], Row[]];
    const index = sets.findIndex((r) => r["id"] === f.set);
    if (index < 0) throw new PatchDeclined("no set");
    const adopted = adoptedOf(documents);
    const find = texts(db, f.set, adopted);
    const { above, chain } = await lineage(ancestors, adopted, find);
    const eff = await layered(above, adopted, f.draft.changes, {
      own: (c) => c.text,
      old: (c) => find.find(c.docId, c.baseSha, chain),
      rebase: (c, old, base) => rebaseProposal(old, base, c.text),
    });
    const entry = proposalEntry(
      {
        id: f.id,
        title: f.draft.title,
        number: 0,
        state: "open",
        proposer_name: f.proposer,
        cycle: f.cycle,
        status_id: f.status,
        current_rev: f.rev,
        wording_rev: f.rev,
        parent_id: f.parent,
        alternatives_json: JSON.stringify(f.draft.alternatives),
        condition_text: f.draft.condition ?? null,
        lock_state: "draft",
        blanks_json: JSON.stringify(f.draft.blanks),
        sections_json: JSON.stringify(f.draft.sections),
        origin_text: f.origin,
        updated_at: now,
      },
      { depth: chain.length, edits: editsAgainst(eff, adopted), behind: behindOf(f.parent, eff) },
    );
    const lists: D1Statement[] = [];
    if (f.parent !== null) {
      for (const c of f.draft.changes) {
        const base = adopted.get(c.docId)?.sha === c.baseSha ? adopted.get(c.docId)!.text : await find.find(c.docId, c.baseSha, chain);
        const list = base === undefined ? undefined : listOf(base, c.text);
        if (list) lists.push(storeList(db, f.set, f.id, f.rev, c.docId, list));
      }
    }
    const proposals = `$.sets[${index}].proposals`;
    return [
      ...patched(
        ctx,
        engine,
        [
          change(
            db,
            "json_insert(body, ?, json_set(json(?), '$.number', (SELECT number FROM proposals WHERE set_id = ? AND id = ?)))",
            `${proposals}[#]`,
            JSON.stringify(entry),
            f.set,
            f.id,
          ),
          db
            .prepare(
              `INSERT OR REPLACE INTO snapshot_paths (set_id, id, path) SELECT ?, ?, ? || (json_array_length(body, ?) - 1) || ']' FROM snapshot_body ${CLAIMED}`,
            )
            .bind(f.set, f.id, `${proposals}[`, proposals),
        ],
        held.revision,
      ),
      ...lists,
    ];
  };

/** Everything below a proposal, nearest first, one row per document each changes: which, written on what, and its stored edit list. Never the texts. An amendment with no changes still emits one row, with null documents. */
const below = (db: D1, set: string, id: string): D1Statement =>
  db
    .prepare(
      "WITH RECURSIVE d(id, depth) AS (SELECT id, 1 FROM proposals WHERE set_id = ?1 AND parent_id = ?2 UNION ALL SELECT p.id, d.depth + 1 FROM proposals p JOIN d ON p.parent_id = d.id WHERE p.set_id = ?1 AND d.depth < 100) SELECT p.id, p.parent_id, p.current_rev, x.path, json_extract(j.value, '$.docId') AS doc_id, json_extract(j.value, '$.baseSha') AS base_sha, e.edits_json, e.eol FROM d JOIN proposals p ON p.set_id = ?1 AND p.id = d.id JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev LEFT JOIN json_each(r.changes_json) j LEFT JOIN snapshot_paths x ON x.set_id = p.set_id AND x.id = p.id LEFT JOIN snapshot_edits e ON e.set_id = p.set_id AND e.proposal_id = p.id AND e.rev = p.current_rev AND e.doc_id = json_extract(j.value, '$.docId') WHERE p.number IS NOT NULL ORDER BY d.depth, p.number, j.key",
    )
    .bind(set, id);

type Descendant = {
  id: string;
  parent: string;
  rev: number;
  path: string;
  changes: Array<{ docId: string; baseSha: string; list?: Listed }>;
};
function descendants(rows: Row[]): Descendant[] {
  const out = new Map<string, Descendant>();
  for (const r of rows) {
    const id = String(r["id"]);
    if (typeof r["path"] !== "string") throw new Error("path missing");
    const d = out.get(id) ?? { id, parent: String(r["parent_id"]), rev: Number(r["current_rev"]), path: r["path"], changes: [] };
    out.set(id, d);
    if (r["doc_id"] != null)
      d.changes.push({
        docId: String(r["doc_id"]),
        baseSha: String(r["base_sha"]),
        ...(typeof r["edits_json"] === "string" && { list: { edits: JSON.parse(r["edits_json"]) as Edit[], eol: r["eol"] === 1 } }),
      });
  }
  return [...out.values()];
}
const sameLines = (a: string[], b: string[]): boolean => a.length === b.length && a.every((line, i) => line === b[i]);
const memo = <R>(make: (a: string, b: string) => R): ((a: string, b: string) => R) => {
  const held = new Map<string, Map<string, R>>();
  return (a, b) => {
    const inner = held.get(a) ?? new Map<string, R>();
    held.set(a, inner);
    if (!inner.has(b)) inner.set(b, make(a, b));
    return inner.get(b)!;
  };
};

/**
 * What each amendment below a changed wording now reads. The parent's change from an old base is diffed once for all of them, and each
 * amendment's own is its stored list, so none is diffed again; an empty result is one whose lines equal the new base.
 */
async function descend(
  db: D1,
  set: string,
  root: string,
  rootEff: Effective,
  rootChain: string[],
  below: Descendant[],
  adopted: Adopted,
  find: ReturnType<typeof texts>,
  out: ReturnType<typeof fields>,
): Promise<D1Statement[]> {
  const lacking = below.filter((d) => d.changes.some((c) => !c.list)).slice(0, 90);
  const full = new Map<string, Map<string, string>>();
  if (lacking.length) {
    const rows = (
      await db
        .prepare(
          `SELECT p.id, r.changes_json FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.id IN (${lacking.map(() => "?").join(", ")})`,
        )
        .bind(set, ...lacking.map((d) => d.id))
        .all<Row>()
    ).results;
    for (const r of rows) full.set(String(r["id"]), new Map(changesOf(r).map((c) => [c.docId, c.text])));
  }
  const ownText = (d: Descendant, docId: string): string => {
    const text = full.get(d.id)?.get(docId);
    if (text === undefined) throw new Error("amendment text missing");
    return text;
  };
  const effects = new Map([[root, rootEff]]);
  const chains = new Map([[root, [root, ...rootChain]]]);
  const parentChange = memo((old, base) => editsOf(splitlines(old), splitlines(base)));
  const edited = memo(diffTexts);
  const parents = new Set(below.map((d) => d.parent));
  const lists: D1Statement[] = [];
  for (const d of below) {
    const above = effects.get(d.parent);
    const chain = chains.get(d.parent);
    if (!above || !chain) throw new Error("amendment out of order");
    const written = new Map<string, string>(); // its own texts, where something below may be written on them
    const eff = await layered(above, adopted, d.changes, {
      own: (c, base) => {
        const text = c.list ? applied(base, c.list) : ownText(d, c.docId);
        written.set(c.docId, text);
        return text;
      },
      old: (c) => find.find(c.docId, c.baseSha, chain),
      rebase: (c, old, base) => {
        let list = c.list;
        if (!list) {
          const text = ownText(d, c.docId);
          list = listOf(old, text);
          if (!list) return rebaseProposal(old, base, text);
          lists.push(storeList(db, set, d.id, d.rev, c.docId, list));
        }
        if (parents.has(d.id)) written.set(c.docId, applied(old, list));
        const oldLines = splitlines(old);
        const baseLines = splitlines(base);
        const merged = mergedLines(
          oldLines,
          mergeEdits(
            oldLines,
            [
              ["<base>", parentChange(old, base)],
              ["<proposal>", list.edits],
            ],
            false,
          ),
        );
        if (merged === null) return { result: "conflict" as const, text: null };
        const result = sameLines(merged, baseLines) ? ("empty" as const) : ("rebased" as const);
        return { result, text: merged.join("\n") + (old.endsWith("\n") || base.endsWith("\n") || list.eol ? "\n" : "") };
      },
    });
    effects.set(d.id, eff);
    chains.set(d.id, [d.id, ...chain]);
    if (parents.has(d.id)) await find.hold(...written.values());
    out.set(`${d.path}.edits`, editsAgainst(eff, adopted, edited));
    out.set(`${d.path}.behind`, behindOf(d.parent, eff));
  }
  return lists;
}

/**
 * A new wording revision of a filed proposal: an edit, an accepted suggestion, or agreed wording (`agreed`, its event row). The proposal's
 * own fields; where its wording moved, everything amending it; the bound wording that was "current" and no longer is; and agreement's entry.
 */
export const wordingPatch =
  (ctx: Ctx, set: string, id: string, draft: Draft, agreed?: Row): Patch =>
  async (engine) => {
    const { db, now } = ctx;
    const held = await whileCurrent(db, engine, [
      documentsOf(db, set),
      upward(db, set, id),
      below(db, set, id),
      db.prepare("SELECT event_kind, bound_rev FROM status_events WHERE set_id = ? AND proposal_id = ? ORDER BY id").bind(set, id),
      pathsOf(db, set, [id]),
    ]);
    if (!held) return [];
    const [documents, up, down, events, paths] = held.results as [Row[], Row[], Row[], Row[], Row[]];
    const self = up.at(-1);
    const path = paths[0]?.["path"];
    if (!self || self["id"] !== id || typeof path !== "string") throw new PatchDeclined("no path");
    const adopted = adoptedOf(documents);
    const find = texts(db, set, adopted);
    const { above, chain } = await lineage(up.slice(0, -1), adopted, find);
    const parent = self["parent_id"] == null ? null : String(self["parent_id"]);
    const oldRev = Number(self["current_rev"]);
    const rev = oldRev + 1;
    const before = changesOf(self);
    const moved = JSON.stringify(draft.changes) !== String(self["changes_json"]);
    await find.hold(...before.map((c) => c.text), ...draft.changes.map((c) => c.text));
    const eff = await layered(above, adopted, draft.changes, {
      own: (c) => c.text,
      old: (c) => find.find(c.docId, c.baseSha, chain),
      rebase: (c, old, base) => rebaseProposal(old, base, c.text),
    });
    const own = fields(db);
    for (const [key, value] of Object.entries({
      title: draft.title,
      body: draft.sections,
      blanks: draft.blanks,
      alternatives: draft.alternatives,
      revision: rev,
      updatedAt: now,
      condition: draft.condition,
    }))
      own.set(`${path}.${key}`, value);
    own.set(`${path}.wordingFrom`, undefined); // this revision is the first that reads as it does
    // New wording ends "restated" (`RESTATED_AT`) and dates the rewording (`REWORDED_AT`), by the test WORDING_REV makes. `now` is the
    // revision's `created_at`.
    if (moved || JSON.stringify(draft.blanks) !== String(self["blanks_json"])) {
      own.set(`${path}.restatedAt`, undefined);
      own.set(`${path}.rewordedAt`, now);
    }
    const out = [
      // The assembler's own subqueries, asked again now that the revision is in.
      change(
        db,
        `json_set(body, ?, (SELECT COALESCE(${WORDING_REV}, p.current_rev) FROM proposals p WHERE p.set_id = ? AND p.id = ?), ?, (SELECT ${REVISED_AT} FROM proposals p WHERE p.set_id = ? AND p.id = ?))`,
        `${path}.wordingRevision`,
        set,
        id,
        `${path}.revisedAt`,
        set,
        id,
      ),
    ];
    if (moved) {
      own.set(`${path}.edits`, editsAgainst(eff, adopted));
      own.set(`${path}.behind`, behindOf(parent, eff));
      out.push(...(await descend(db, set, id, eff, chain, descendants(down), adopted, find, own)));
      if (parent !== null) {
        for (const c of draft.changes) {
          const base = adopted.get(c.docId)?.sha === c.baseSha ? adopted.get(c.docId)!.text : await find.find(c.docId, c.baseSha, chain);
          const list = base === undefined ? undefined : listOf(base, c.text);
          if (list) out.push(storeList(db, set, id, rev, c.docId, list));
        }
      }
    } else {
      // The wording did not move: the new revision's edit lists are the last one's.
      out.push(
        db
          .prepare(
            "INSERT OR REPLACE INTO snapshot_edits (set_id, proposal_id, rev, doc_id, edits_json, eol) SELECT set_id, proposal_id, ?, doc_id, edits_json, eol FROM snapshot_edits WHERE set_id = ? AND proposal_id = ? AND rev = ?",
          )
          .bind(rev, set, id, oldRev),
      );
    }
    const kept = new Map<string, string>();
    const wording = (boundRev: number, changes: Change[], blanks: Wording["blanks"], current: boolean) =>
      revisionWording(
        { boundRev, changes, blanks },
        current,
        adopted,
        (c) => find.find(c.docId, c.baseSha, chain),
        (sha, text) => void kept.set(sha, text),
      );
    const oldBlanks = JSON.parse(String(self["blanks_json"])) as Wording["blanks"];
    // A top-level proposal's bound wording read "current" while its revision was the one readers saw and it was not behind; it is spelled out now.
    if (parent === null && before.every((c) => adopted.get(c.docId)?.sha === c.baseSha)) {
      const places: string[] = [];
      let status = 0;
      let consideration = 0;
      for (const e of events) {
        const kind = String(e["event_kind"]);
        const place =
          kind === "status"
            ? `${path}.statusHistory[${status++}]`
            : ["consider", "return_to_drafting", "agree"].includes(kind)
              ? `${path}.considerationHistory[${consideration++}]`
              : undefined;
        if (place && e["bound_rev"] === oldRev) places.push(`${place}.wording`);
      }
      if (places.length) {
        const was = await wording(oldRev, before, oldBlanks, false);
        for (const place of places) own.set(place, was);
      }
    }
    if (agreed) {
      const bound = await wording(rev, draft.changes, draft.blanks, parent === null && eff.results.length === 0);
      const from = await wording(oldRev, before, oldBlanks, false);
      out.push(append(db, `${path}.considerationHistory`, considerationEntry({ ...agreed, id: 0 }, bound, from), { set, proposal: id }));
    }
    return patched(ctx, engine, [...own.statements(), ...out, ...keptTexts(db, setPathOf(path), kept)], held.revision);
  };
