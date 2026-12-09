// A real local D1 (workerd + SQLite via wrangler's platform proxy) for Worker tests: no SQL mocks.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getPlatformProxy } from "wrangler";
import type { D1 } from "./d1";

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

export type TestDb = { db: D1; reset(): Promise<void>; dispose(): Promise<void> };

export async function openTestDb(): Promise<TestDb> {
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
  return { db, reset, dispose: () => proxy.dispose() };
}
