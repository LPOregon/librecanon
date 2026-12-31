// Shared by the write endpoints (SPEC.md §7, §10): the request context, guards, the one-transaction commit, and field checks.
import type { D1, D1Statement } from "./d1";
import type { AccessClient } from "./access";
import type { ReadDeps } from "./read";
import { HIDDEN } from "../core/setConfig";
import { tooDeep } from "../core/markdown";

export type WriteDeps = ReadDeps & {
  /** The per-person write limit (SPEC §10): true when the person may write. Keyed by fingerprint, never email. */
  limit?(key: string): Promise<boolean>;
  /** The Access policy editor (SPEC §10), made per request; absent when the Cloudflare settings are not set. */
  access?(): AccessClient;
  /** The machine-review endpoint's fetch; `fetch` in production, a stub in tests. */
  outbound?: typeof fetch;
  /** Work that may finish after the response (`ctx.waitUntil`): an automatic machine review. Absent in tests unless given. */
  background?(work: Promise<unknown>): void;
};
/** `founding`: the founding-chair grant (SPEC §10), as stored: null none, "" pending, else the set it founded. */
export type Member = { fingerprint: string; name: string; admin: boolean; founding: string | null; roles: Record<string, string> };

/** The member with this fingerprint, with their roles, read fresh from D1; undefined when they are not on the list. Throws when D1 fails. */
export async function memberOf(db: D1, print: string): Promise<Member | undefined> {
  const [row, roles] = (await db.batch([
    db.prepare("SELECT name, admin, founding FROM members WHERE fingerprint = ?").bind(print),
    db.prepare("SELECT set_id, role FROM member_roles WHERE fingerprint = ?").bind(print),
  ])) as Array<{ results: Array<Record<string, unknown>> }>;
  const m = row?.results[0];
  return m
    ? {
        fingerprint: print,
        name: String(m["name"]),
        admin: m["admin"] === 1,
        founding: m["founding"] === null ? null : String(m["founding"]),
        roles: Object.fromEntries((roles?.results ?? []).map((r) => [String(r["set_id"]), String(r["role"])])),
      }
    : undefined;
}
export type Ctx = {
  deps: WriteDeps;
  db: D1;
  member: Member;
  body: Record<string, unknown>;
  now: string;
  route?: string;
  queries?: () => number;
  /** The visibility the form showed, when it says: held through the write (SPEC §9). */
  shown?: string;
};
/** `admin`: only an admin may call the route, or whoever `founder` lets through on a founding grant (its handler decides what). Others are refused before the body is read. */
/** `unmetered`: an admin's calls are not counted against the per-person limit, for the repeated steps of a backup transfer (SPEC §10). */
export type Route = {
  label: string;
  path: RegExp;
  keys: readonly string[];
  maxBytes: number;
  admin?: boolean;
  unmetered?: boolean;
  /** Counted apart from the person's other writes, so a write the screen sends by itself never uses up theirs (SPEC §10). */
  bucket?: string;
  founder?: (member: Member) => boolean;
  run(ctx: Ctx, params: string[]): Promise<Response>;
};

export const SET_ID = /^[a-z0-9][a-z0-9-]*$/;
/** Who may do what (SPEC §10, Roles). A role not listed may do nothing. */
export const MAY = {
  comment: ["alternate", "nonvoting", "member", "chair"],
  propose: ["member", "chair"],
} as const;
export const mayDo = (member: Member, set: string, action: keyof typeof MAY): boolean =>
  (MAY[action] as readonly string[]).includes(member.roles[set] ?? "");

export const created = (body: Record<string, unknown>): Response =>
  new Response(JSON.stringify({ ok: true, ...body }), {
    status: 201,
    headers: { "content-type": "application/json", "cache-control": "private, no-store" },
  });

/** A statement that fails the whole batch when `condition` is not true. */
export const guard = (db: D1, condition: string, ...params: unknown[]): D1Statement =>
  db.prepare(`SELECT CASE WHEN ${condition} THEN 1 ELSE abs(-9223372036854775808) END AS ok`).bind(...params);
/** Inside `EXISTS (SELECT 1 FROM proposals WHERE …)`: the proposal is not a declared minority report, whose wording its signers signed (SPEC §5). */
export const NOT_DECLARED =
  "NOT EXISTS (SELECT 1 FROM minority_reports WHERE minority_reports.set_id = proposals.set_id AND minority_reports.proposal_id = proposals.id)";
/** True when the proposal is a declared minority report: every write to its wording is refused `409 minority-report`. */
export const isDeclared = async (db: D1, set: string, id: string): Promise<boolean> =>
  (await db.prepare("SELECT 1 AS ok FROM minority_reports WHERE set_id = ? AND proposal_id = ?").bind(set, id).first()) !== null;
/**
 * True when revision `rev` has the wording of revision `current`: only `relate`, `title` and `condition` revisions (SPEC §5) lie between
 * them, so a suggestion or decision form opened on `rev` is not stale. An edit still carries the title and the line it was opened with.
 */
export const sameWording = async (db: D1, set: string, id: string, rev: number, current: number): Promise<boolean> =>
  rev === current ||
  (rev < current &&
    (await db
      .prepare(
        "SELECT 1 AS ok FROM proposal_revisions WHERE set_id = ? AND proposal_id = ? AND rev > ? AND rev <= ? AND reason NOT IN ('relate', 'title', 'condition') LIMIT 1",
      )
      .bind(set, id, rev, current)
      .first()) === null);
/** The time now, for what must be timed from when it happens and not from the start of the request (a lease). */
export const clockOf =
  (ctx: Ctx): (() => string) =>
  () =>
    ctx.deps.now?.() ?? new Date().toISOString();
/** Every write raises data_version: it keys the edge cache and the snapshot's revision (SPEC §7). */
export const bump = (db: D1, now: string): D1Statement =>
  db.prepare("UPDATE instance_settings SET data_version = data_version + 1, updated_at = ? WHERE id = 1").bind(now);
export const readVersion = (db: D1): D1Statement => db.prepare("SELECT data_version AS dataVersion FROM instance_settings WHERE id = 1");

type BatchResult = { meta?: { last_row_id?: number; changes?: number }; results?: Array<Record<string, unknown>> };
/** Run a write batch. `conflict` is a failed guard or a unique-key collision (someone else got there first); anything else throws. */
export async function commit(db: D1, statements: D1Statement[]): Promise<{ conflict: false; results: BatchResult[] } | { conflict: true }> {
  try {
    return { conflict: false, results: (await db.batch(statements)) as BatchResult[] };
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (/integer overflow|UNIQUE constraint/i.test(message)) return { conflict: true };
    throw e;
  }
}

const RAW_STMT = new WeakMap<D1Statement, D1Statement>();
/** The underlying statement behind wrappers, so `batch` passes the D1's own statements. */
function unwrapStmt(s: D1Statement): D1Statement {
  let cur = s;
  for (let next = RAW_STMT.get(cur); next !== undefined; next = RAW_STMT.get(cur)) cur = next;
  return cur;
}
/** Counts the queries made through it as D1 limits them (a batch is one), while passing the underlying D1's own statements to `batch`. */
export function meteredDb(db: D1, onQuery: (queries: number) => void): D1 {
  const wrap = (stmt: D1Statement): D1Statement => {
    const wrapped: D1Statement = {
      bind: (...values: unknown[]) => wrap(stmt.bind(...values)),
      first: <T = Record<string, unknown>>(): Promise<T | null> => (onQuery(1), stmt.first<T>()),
      all: <T = Record<string, unknown>>(): Promise<{ results: T[] }> => (onQuery(1), stmt.all<T>()),
      run: (): Promise<unknown> => (onQuery(1), stmt.run()),
    };
    RAW_STMT.set(wrapped, stmt);
    return wrapped;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql)),
    batch: (statements: D1Statement[]) => (onQuery(1), db.batch(statements.map(unwrapStmt))),
  };
}

/** Bytes of the text in UTF-8: what D1 limits (a row holds 2 MB), where `length` counts UTF-16 units. */
export const byteLength = (s: string): number => new TextEncoder().encode(s).length;

/** Text a member sends: stored verbatim, so only its size, emptiness, NUL, hidden characters (`HIDDEN`) and nesting (`tooDeep`) are checked. */
export const text = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() !== "" && v.length <= max && !v.includes("\u0000") && !HIDDEN.test(v) && !tooDeep(v) ? v : undefined;
/** Every character the merge's `splitlines` treats as a line break, other than the newline itself. Text holding one would hash and merge as different texts. */
export const LINE_BREAKS = /[\r\v\f\u001c-\u001e\u0085\u2028\u2029]/;
export { HIDDEN };
/** One non-empty line: no line break of any kind or NUL, at most `max` characters. */
export const oneLine = (v: unknown, max: number): string | undefined =>
  typeof v === "string" &&
  v.trim() !== "" &&
  v.length <= max &&
  !v.includes("\n") &&
  !v.includes("\u0000") &&
  !LINE_BREAKS.test(v) &&
  !HIDDEN.test(v)
    ? v
    : undefined;
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** JSON with sorted keys, so the same value read back in another key order still matches. */
export const canon = (v: unknown): string | undefined =>
  JSON.stringify(v, (_k, x: unknown) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** Fails the batch unless the caller still holds one of `roles` in `set`: membership and role are re-asserted inside the transaction. */
export const roleGuard = (db: D1, fingerprint: string, set: string, roles: readonly string[]): D1Statement =>
  guard(
    db,
    `EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND set_id = ? AND role IN (${roles.map(() => "?").join(", ")}))`,
    fingerprint,
    set,
    ...roles,
  );

/** "Admin, or the chair of `set`" as a condition with its parameters: asserted in a batch (`guard`) and asked again by `holds` after a failed one. */
export const adminOrChair = (fingerprint: string, set: string): [string, unknown[]] => [
  "(EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1) OR EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND set_id = ? AND role = 'chair'))",
  [fingerprint, fingerprint, set],
];
/** "Admin, or the chair of any set" (an on-demand tidy): the same kind of condition as `adminOrChair`. */
export const adminOrAnyChair: (fingerprint: string) => [string, unknown[]] = (fingerprint) => [
  "(EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1) OR EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND role = 'chair'))",
  [fingerprint, fingerprint],
];
/** Does a condition from this file (`[sql, params]`) hold now? */
export const holds = async (db: D1, [sql, params]: [string, unknown[]]): Promise<boolean> =>
  (
    await db
      .prepare(`SELECT CASE WHEN ${sql} THEN 1 ELSE 0 END AS ok`)
      .bind(...params)
      .first<{ ok: number }>()
  )?.ok === 1;

/** After a failed batch: does the caller still hold one of `roles`? (Removal or demotion during the request is a 403, not a conflict.) */
export async function roleStill(db: D1, fingerprint: string, set: string, roles: readonly string[]): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS ok FROM member_roles WHERE fingerprint = ? AND set_id = ? AND role IN (${roles.map(() => "?").join(", ")})`)
    .bind(fingerprint, set, ...roles)
    .first();
  return row !== null;
}
