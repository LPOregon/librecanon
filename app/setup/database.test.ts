import { describe, expect, it } from "vitest";
import { BASE, STEPS, pkg, refused, world, writes } from "./testkit";
import { ensureDatabase, syncSchema } from "./database";

const rows = (w: ReturnType<typeof world>): string[] =>
  (w.db("librecanon-acme").prepare("SELECT id FROM schema_steps ORDER BY applied_at, id").all() as { id: string }[]).map((r) => r.id);
const setRows = (w: ReturnType<typeof world>, ids: string[]): void => {
  const db = w.db("librecanon-acme");
  db.exec("DELETE FROM schema_steps");
  for (const id of ids) db.prepare("INSERT INTO schema_steps (id, applied_at) VALUES (?, ?)").run(id, "2026-12-01T00:00:00.000Z");
};
const queries = (w: ReturnType<typeof world>) => w.state.requests.filter((r) => r.path.endsWith("/query"));
const siteDb = async (version = "v1.2.3", ids: string[] = [BASE, "0001-first"], steps: unknown = STEPS) => {
  const w = world();
  const { id } = await ensureDatabase(w.c, "acme", pkg(version));
  setRows(w, ids);
  return { w, id, p: pkg(version, steps) };
};

describe("ensureDatabase", () => {
  it("database_idempotent", async () => {
    const w = world();
    const first = await ensureDatabase(w.c, "acme", pkg());
    expect(first.created).toBe(true);
    expect(w.state.dbs.map((d) => d.name)).toEqual(["librecanon-acme"]);
    expect(new Set(rows(w))).toEqual(new Set([BASE, "0001-first", "0002-second"]));
    expect(w.db("librecanon-acme").prepare("SELECT count(*) AS n FROM instance_settings").get()).toEqual({ n: 1 });
    const n = w.state.requests.length;
    const again = await ensureDatabase(w.c, "acme", pkg());
    expect(again).toEqual({ id: first.id, created: false });
    expect(writes(w).filter((r) => w.state.requests.indexOf(r) >= n)).toEqual([]); // creates and applies nothing
  });

  it("applies the schema in a single request", async () => {
    const w = world();
    await ensureDatabase(w.c, "acme", pkg());
    const applying = queries(w).filter((r) => String((r.body as { sql: string }).sql).includes("CREATE TABLE instance_settings"));
    expect(applying).toHaveLength(1);
    expect(String((applying[0]!.body as { sql: string }).sql)).toContain("INSERT OR IGNORE INTO schema_steps");
  });

  it("a database with the schema but no base row is refused as half-made, writing nothing", async () => {
    const w = world();
    await ensureDatabase(w.c, "acme", pkg());
    w.db("librecanon-acme").exec("DELETE FROM schema_steps");
    const n = w.state.requests.length;
    await refused(ensureDatabase(w.c, "acme", pkg()), "half-made");
    expect(writes(w).filter((r) => w.state.requests.indexOf(r) >= n)).toEqual([]);
    w.db("librecanon-acme").exec("DROP TABLE schema_steps");
    await refused(ensureDatabase(w.c, "acme", pkg()), "half-made");
  });

  it("a base that does not start with base- is refused before anything is written", async () => {
    const w = world();
    const p = pkg();
    await refused(ensureDatabase(w.c, "acme", { ...p, engine: { ...p.engine, base: "0123456789abcdef" } }), "database base");
    expect(w.state.requests.filter((r) => r.path.endsWith("/query") && JSON.stringify(r.body).includes("CREATE TABLE"))).toEqual([]);
  });

  it("database_rerun_marks_nothing", async () => {
    const { w, p } = await siteDb("v1.2.3", [BASE]);
    await ensureDatabase(w.c, "acme", p);
    expect(rows(w)).toEqual([BASE]); // an existing site is never marked as having steps it did not run
  });
});

describe("syncSchema", () => {
  it("deploy_applies_missing_steps", async () => {
    const { w, id, p } = await siteDb();
    await syncSchema(w.c, id, p);
    expect(new Set(rows(w))).toEqual(new Set([BASE, "0001-first", "0002-second"]));
    const step = queries(w).find((r) =>
      String((r.body as { sql: string }).sql).startsWith(
        "CREATE TABLE b (x TEXT); INSERT INTO schema_steps (id, applied_at) VALUES ('0002-second', '",
      ),
    );
    expect(step, "one request with the step and its row").toBeTruthy();
    const n = w.state.requests.length;
    await syncSchema(w.c, id, p);
    expect(writes(w).filter((r) => w.state.requests.indexOf(r) >= n)).toEqual([]);
    const gone = await siteDb();
    gone.p.steps = "{";
    await refused(syncSchema(gone.w.c, gone.id, gone.p), "steps.json");
    expect(new Set(rows(gone.w))).toEqual(new Set([BASE, "0001-first"]));
  });

  it("deploy_refuses_a_step_that_does_more_than_add", async () => {
    for (const bad of [
      "DROP TABLE a",
      "CREATE TABLE b (x TEXT); DELETE FROM a",
      "DELETE FROM a",
      "UPDATE a SET x = 1 /* hide */",
      "INSERT OR REPLACE INTO a VALUES (1)",
      "ALTER TABLE a RENAME TO b",
    ]) {
      const { w, id, p } = await siteDb(
        "v1.2.3",
        [BASE],
        [
          { id: "0001-first", sql: ["CREATE TABLE a (x TEXT)"] },
          { id: "0002-second", sql: [bad] },
        ],
      );
      await refused(syncSchema(w.c, id, p), "does more than add");
      expect(rows(w), `${bad}: no step is applied, not even the one before it`).toEqual([BASE]);
    }
  });

  it("deploy_refuses_a_different_base", async () => {
    for (const ids of [[], ["base-ffffffffffffffff", "0001-first"], [BASE, "base-ffffffffffffffff"]]) {
      const { w, id, p } = await siteDb("v1.2.3", ids);
      await refused(syncSchema(w.c, id, p), "set the site up again");
      expect(rows(w).sort()).toEqual([...ids].sort());
    }
  });

  it("commit_build_resets_the_base", async () => {
    const { w, id, p } = await siteDb("3f2a9c1d0e8b7a6f5e4d3c2b1a09f8e7d6c5b4a3", ["base-ffffffffffffffff", "0001-first"]);
    await syncSchema(w.c, id, p);
    expect(rows(w).sort()).toEqual(["0001-first", BASE]); // the old base goes, this build's base comes, no step is applied
  });

  it("other_versions_are_refused_not_reset", async () => {
    for (const version of ["v1.2.3-rc1", "v2", "main", "3F2A9C1D0E8B7A6F5E4D3C2B1A09F8E7D6C5B4A3", "3f2a9c1d"]) {
      const { w, id, p } = await siteDb(version, ["base-ffffffffffffffff", "0001-first"]);
      await refused(syncSchema(w.c, id, p), "engine version");
      expect(rows(w).sort(), version).toEqual(["0001-first", "base-ffffffffffffffff"]); // the base row is untouched
    }
  });

  it("a_database_without_schema_steps_is_explained", async () => {
    const { w, id, p } = await siteDb();
    w.db("librecanon-acme").exec("DROP TABLE schema_steps");
    const said = await refused(syncSchema(w.c, id, p), "CREATE TABLE schema_steps (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT");
    expect(said).toContain("before");
    expect(said).not.toMatch(/SQLITE|Traceback/);
  });
});
