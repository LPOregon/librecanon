// A real SQLite database for Worker tests: no SQL mocks. By default an in-process node:sqlite database behind the D1 slice the Worker
// uses (worker/d1.ts), with D1's limits, bindings, batch atomicity and error text, so a query costs microseconds instead of a round trip
// to workerd. TEST_D1=workerd runs the same tests against wrangler's local D1 (workerd + SQLite) instead.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import type { D1, D1Statement } from "./d1";

const app = resolve(import.meta.dirname, "..");
const SCHEMA = resolve(app, "worker/schema.sql");

/** Statements of a schema file. D1's exec() runs one statement per line, so split here and use batch(). */
// shortcut: splits on ";" at a line end, fine while schema.sql has no ";" inside a string or trigger body; use a real splitter then.
export function statements(sql: string): string[] {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;[ \t]*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export type TestDb = {
  db: D1;
  reset(): Promise<void>;
  /** Runs `build` the first time; each later call puts the database back as `build` left it and answers a copy of what it returned.
   * It replaces the whole database, so call it last in a beforeEach. In-process only: under TEST_D1=workerd it runs `build` every time. */
  fixture<T>(build: () => Promise<T>): Promise<T>;
  dispose(): Promise<void>;
};

export const openTestDb = (): Promise<TestDb> => (process.env["TEST_D1"] === "workerd" ? openWorkerd() : Promise.resolve(openSqlite()));

async function openWorkerd(): Promise<TestDb> {
  const { getPlatformProxy } = await import("wrangler");
  const proxy = await getPlatformProxy<{ DB: D1 }>({ configPath: resolve(app, "wrangler.toml"), persist: false });
  const db = proxy.env.DB;
  const reset = async (): Promise<void> => {
    // Children were created after their parents, so dropping newest-first never trips a foreign key.
    const { results } = await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY rowid DESC",
      )
      .all<{ name: string }>();
    if (results.length) await db.batch(results.map((r) => db.prepare(`DROP TABLE "${r.name}"`)));
    await db.batch(statements(readFileSync(SCHEMA, "utf8")).map((s) => db.prepare(s)));
  };
  return { db, reset, fixture: (build) => build(), dispose: () => proxy.dispose() };
}

// D1's own limits that local workerd enforces too: 100 bound parameters and 100 kB of SQL per statement.
const LIMITS = { variableNumber: 100, sqlLength: 100_000 };
const CODES: Record<number, string> = { 1: "ERROR", 13: "FULL", 18: "TOOBIG", 19: "CONSTRAINT", 20: "MISMATCH", 25: "RANGE" };

/** An error worded as D1 words it ("D1_ERROR: UNIQUE constraint failed: x.v: SQLITE_CONSTRAINT"): the Worker matches on that text. */
function d1Error(e: unknown): Error {
  const code = (e as { errcode?: number }).errcode;
  if (code === undefined) return e as Error;
  return new Error(`D1_ERROR: ${(e as Error).message}: SQLITE_${CODES[code & 0xff] ?? "ERROR"}`);
}

/** D1 binds true/false as 1/0 and refuses what it cannot store (undefined, bigint, objects); the schema has no BLOB column, so no buffers either. */
function bindable(v: unknown): SQLInputValue {
  if (v === null || typeof v === "string" || typeof v === "number") return v;
  if (typeof v === "boolean") return Number(v);
  throw new Error(`D1_TYPE_ERROR: Type '${typeof v}' not supported for value '${String(v)}'`);
}

/** D1 reads every integer as a JavaScript number, losing precision past 2^53 rather than throwing. */
const row = (r: Record<string, unknown>) => {
  const out: Record<string, unknown> = {};
  for (const k in r) out[k] = typeof r[k] === "bigint" ? Number(r[k]) : r[k];
  return out;
};

function openSqlite(): TestDb {
  let conn = fresh();
  let cache = new Map<string, StatementSync>();
  function fresh(): DatabaseSync {
    const db = new DatabaseSync(":memory:", { limits: LIMITS });
    db.exec(readFileSync(SCHEMA, "utf8"));
    return db;
  }
  const prepared = (sql: string): StatementSync => {
    let st = cache.get(sql);
    if (!st) {
      st = conn.prepare(sql);
      // D1 runs every statement in the string; node:sqlite prepares only the first (sourceSQL), so refuse a tail with more SQL in it.
      if (/[^\s;]/.test(sql.slice(st.sourceSQL.length).replace(/--[^\n]*/g, ""))) throw new Error("testdb: one statement per prepare()");
      st.setReadBigInts(true);
      cache.set(sql, st);
    }
    return st;
  };
  /** Runs one statement the way D1's all() answers: rows (if it returns any) and the write's changes and last row id. */
  const exec = (sql: string, args: SQLInputValue[]) => {
    try {
      const st = prepared(sql);
      if (st.columns().length) {
        const results = st.all(...args).map(row);
        // A read reports no change on D1; a write with RETURNING reports its own.
        // shortcut: a WITH … INSERT counts as a read; give it its own meta if the Worker ever reads one.
        if (/^\s*(SELECT|WITH|VALUES|PRAGMA)\b/i.test(sql)) return { success: true, results, meta: { changes: 0, last_row_id: 0 } };
        const m = conn.prepare("SELECT changes() AS c, last_insert_rowid() AS r").get()!;
        return { success: true, results, meta: { changes: Number(m["c"]), last_row_id: Number(m["r"]) } };
      }
      const r = st.run(...args);
      return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    } catch (e) {
      throw d1Error(e);
    }
  };
  type Plain = D1Statement & { run(): Promise<ReturnType<typeof exec>>; sql: string; args: SQLInputValue[] };
  const statement = (sql: string, args: SQLInputValue[] = []): Plain => ({
    sql,
    args,
    bind: (...v) => statement(sql, v.map(bindable)),
    first: async <T>() => (exec(sql, args).results[0] ?? null) as T | null,
    all: async <T>() => exec(sql, args) as unknown as { results: T[] },
    run: async () => exec(sql, args),
  });
  const db: D1 = {
    prepare: (sql) => statement(sql),
    // One transaction, like D1's batch: it runs synchronously, so no other query can land inside it.
    batch: async (list) => {
      conn.exec("BEGIN");
      try {
        const out = (list as Plain[]).map((s) => {
          if (typeof s.sql !== "string") throw new Error("testdb: batch() takes only statements this database prepared");
          return exec(s.sql, s.args);
        });
        conn.exec("COMMIT");
        return out;
      } catch (e) {
        if (conn.isTransaction) conn.exec("ROLLBACK"); // some errors end the transaction themselves
        throw e;
      }
    },
  };
  const close = () => (cache.clear(), conn.close());
  const saved = new Map<() => Promise<unknown>, { image: Uint8Array; value: unknown }>();
  return {
    db,
    reset: async () => {
      close();
      conn = fresh();
      cache = new Map();
    },
    fixture: async <T>(build: () => Promise<T>): Promise<T> => {
      const hit = saved.get(build);
      if (!hit) {
        const value = await build();
        saved.set(build, { image: conn.serialize(), value: structuredClone(value) });
        return value;
      }
      cache.clear();
      conn.deserialize(hit.image);
      return structuredClone(hit.value) as T;
    },
    dispose: async () => close(),
  };
}
