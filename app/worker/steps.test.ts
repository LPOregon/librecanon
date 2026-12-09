// The database steps (SPEC §15 Engine updates, #140 Decision 4): app/worker/steps/NNNN-<name>.sql, each only additive, and from the first
// public release base.sql plus the steps must make exactly schema.sql. Until then there is no base and no step.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { statements } from "../scripts/statements.mjs";
import { additive } from "../updater/policy";

const dir = resolve(import.meta.dirname, "steps");
const schema = readFileSync(resolve(import.meta.dirname, "schema.sql"), "utf8");
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql") && f !== "base.sql")
  .sort();
const base = resolve(dir, "base.sql");

/** The schema a database holds, as comparable rows: SQLite rewrites a CREATE TABLE when a column is added, so only its words count. */
function shape(...sql: string[]): unknown[] {
  const db = new DatabaseSync(":memory:");
  for (const s of sql) for (const statement of statements(s)) db.exec(statement);
  const rows = db.prepare("SELECT name, type, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
  db.close();
  return rows.map((r) => ({
    ...r,
    sql: String(r["sql"])
      .replace(/\s*([(),])\s*/g, "$1")
      .replace(/\s+/g, " ")
      .trim(),
  }));
}

describe("database steps", () => {
  it("are named NNNN-<name>.sql, numbered from 0001 without a gap", () => {
    expect(files.filter((f) => !/^\d{4}-[a-z0-9-]+\.sql$/.test(f))).toEqual([]);
    expect(files.map((f) => Number(f.slice(0, 4)))).toEqual(files.map((_, i) => i + 1));
  });

  it.each(files)("%s holds only additive statements", (file) => {
    const found = statements(readFileSync(resolve(dir, file), "utf8"));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((s) => !additive(s))).toEqual([]);
  });

  it("make schema.sql from the frozen base, and until there is a base there is no step", () => {
    if (!existsSync(base)) return expect(files).toEqual([]);
    const steps = files.map((f) => readFileSync(resolve(dir, f), "utf8"));
    expect(shape(readFileSync(base, "utf8"), ...steps)).toEqual(shape(schema));
  });

  it("reads a comment at the end of a line as a comment, and a -- inside a string as text", () => {
    expect(statements("ALTER TABLE t ADD COLUMN b TEXT; -- a note\nCREATE INDEX t_b ON t (b);\n")).toEqual([
      "ALTER TABLE t ADD COLUMN b TEXT",
      "CREATE INDEX t_b ON t (b)",
    ]);
    expect(statements("INSERT INTO t (a) VALUES ('x--y'); -- kept\n")).toEqual(["INSERT INTO t (a) VALUES ('x--y')"]);
  });

  it("compare a column added by a step with the same column written into its CREATE TABLE", () => {
    const whole = "CREATE TABLE t (\n  a TEXT NOT NULL,\n  b TEXT\n) STRICT;\nCREATE INDEX t_b ON t (b);\n";
    const first = "CREATE TABLE t (\n  a TEXT NOT NULL\n) STRICT;\n";
    expect(shape(first, "ALTER TABLE t ADD COLUMN b TEXT;\nCREATE INDEX t_b ON t (b);\n")).toEqual(shape(whole));
    expect(shape(first)).not.toEqual(shape(whole));
  });

  it("compare a column added after a last column that ends in a comment", () => {
    const whole = "CREATE TABLE t (\n  a TEXT NOT NULL, -- why\n  b TEXT\n) STRICT;\n";
    const first = "CREATE TABLE t (\n  a TEXT NOT NULL -- why\n) STRICT;\n";
    expect(shape(first, "ALTER TABLE t ADD COLUMN b TEXT;\n")).toEqual(shape(whole));
  });
});
