import { describe, expect, it } from "vitest";
import { additive, decide, flatName, FRESH, HOUR, parseRelease, parseVersion, WAIT, type Release, type SchemaStep } from "./policy";

const DAY = 24 * HOUR;
const upload = { file: "app.js", sha256: "a".repeat(64), module: "index.js", metadata: { bindings: [] } };
const step = (id: string, ...sql: string[]): SchemaStep => ({ id, sql });

function release(over: Partial<Release> = {}): Release {
  return {
    v: 1,
    version: "v1.2.4",
    security: false,
    reinstall: false,
    base: "base-1",
    steps: [],
    site: { "/index.html": { hash: "b".repeat(32), size: 3, type: "text/html", file: "index.html", sha256: "c".repeat(64) } },
    app: upload,
    updater: upload,
    ...over,
  };
}

const t0 = 1_000_000_000_000;
function run(over: Partial<Parameters<typeof decide>[0]> = {}) {
  return decide({
    release: release(),
    running: "v1.2.3",
    applied: ["base-1"],
    firstSeen: t0,
    skipped: null,
    now: t0 + WAIT.routine,
    ...over,
  });
}

describe("parseVersion", () => {
  it("reads vN.N.N and nothing else", () => {
    expect(parseVersion("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseVersion("v1.10.0")).toEqual([1, 10, 0]);
    for (const bad of ["abc123", "v1.2", "v1.2.3-rc1", "1.2.3", "v1.2.3.4", "v1.2.x", ""]) expect(parseVersion(bad)).toBeNull();
    expect(parseVersion(null)).toBeNull();
  });
  it("rejects leading zeros and numbers that are not safe integers", () => {
    for (const bad of [
      "v01.2.3",
      "v1.02.3",
      "v1.2.03",
      "v00.0.0",
      "v" + "9".repeat(20) + ".0.0",
      "v1.2." + "9".repeat(400),
      "v1.2.3\n",
      "V1.2.3",
    ])
      expect(parseVersion(bad), bad).toBeNull();
    expect(parseVersion("v0.0.0")).toEqual([0, 0, 0]);
  });
  it("compares every component", () => {
    const base = { applied: ["base-1"] };
    expect(run({ ...base, running: "v1.9.9", release: release({ version: "v2.0.0" }) }).action).toBe("deploy");
    expect(run({ ...base, running: "v1.2.9", release: release({ version: "v1.2.10" }) }).action).toBe("deploy");
    expect(run({ ...base, running: "v2.0.0", release: release({ version: "v1.9.9" }) }).action).toBe("none");
    expect(run({ ...base, running: "v1.2.10", release: release({ version: "v1.2.9" }) }).action).toBe("none");
  });
});

describe("WAIT", () => {
  it("is frozen", () => {
    expect(Object.isFrozen(WAIT)).toBe(true);
  });
});

describe("decide: version", () => {
  it("running engines that are not versions are updated by hand", () => {
    for (const running of ["abc123", "v1.2", "v1.2.3-rc1", "1.2.3"]) {
      const d = run({ running });
      expect(d.action).toBe("none");
      expect(d.reason).toBe("this site runs a build that is not a release; it is updated by hand");
    }
  });
  it("a lower or equal release is up to date", () => {
    expect(run({ release: release({ version: "v1.2.2" }) })).toMatchObject({ action: "none", reason: "up to date" });
    expect(run({ release: release({ version: "v1.2.3" }) })).toMatchObject({ action: "none", reason: "up to date" });
  });
  it("compares numbers, not text: v1.10.0 is higher than v1.9.9", () => {
    expect(run({ running: "v1.9.9", release: release({ version: "v1.10.0" }) }).action).toBe("deploy");
    expect(run({ running: "v1.10.0", release: release({ version: "v1.9.9" }) }).action).toBe("none");
  });
});

describe("decide: skipped, first sight, wait", () => {
  it("a given-up release stays given up", () => {
    expect(run({ skipped: "unhealthy after deploy" })).toMatchObject({ action: "none", reason: "given up: unhealthy after deploy" });
  });
  it.each([
    ["security", true, 2 * DAY],
    ["routine", false, 7 * DAY],
  ])("a give-up of a %s release lapses, not a moment early", (_n, security, lapse) => {
    const skipped = new Date(t0).toISOString();
    const at = (now: number) => run({ skipped, release: release({ security }), firstSeen: t0 - 30 * DAY, now });
    expect(at(t0 + lapse - 1)).toMatchObject({ action: "none", reason: "given up: " + skipped });
    expect(at(t0 + lapse)).toMatchObject({ action: "deploy", reason: "due" });
  });
  it("a give-up whose time cannot be read never lapses", () => {
    // Date.parse alone reads the last three as dates in 2001
    for (const skipped of ["", "x", "2026-13-45T00:00:00.000Z", "1", "unhealthy 1", "2001-01-01"])
      expect(run({ skipped, now: t0 + 1000 * DAY }), skipped).toMatchObject({ action: "none", reason: "given up: " + skipped });
  });
  it("first sight is remembered", () => {
    expect(run({ firstSeen: null })).toMatchObject({ action: "remember" });
  });
  it("a given-up reason of any kind, even empty, gives the release up", () => {
    expect(run({ skipped: "" })).toMatchObject({ action: "none", reason: "given up: " });
  });
  it("checks run in order: version, higher, skipped, first sight", () => {
    expect(run({ skipped: "x", firstSeen: null })).toMatchObject({ action: "none", reason: "given up: x" });
    expect(run({ skipped: "x", release: release({ version: "v1.2.3" }) })).toMatchObject({ reason: "up to date" });
    expect(run({ running: "abc123", release: release({ version: "v1.2.2" }) }).reason).toMatch(/not a release/);
    expect(run({ running: "abc123", skipped: "x" }).reason).toMatch(/not a release/);
  });
  it("a first-seen time that is not a finite number is a first sight again, never a skipped wait", () => {
    for (const firstSeen of [NaN, Infinity, -Infinity, undefined as unknown as number, "2026-12-01" as unknown as number])
      expect(run({ firstSeen, now: t0 + 100 * DAY }), String(firstSeen)).toMatchObject({ action: "remember" });
  });
  it("a current time that is not a finite number never deploys and never throws", () => {
    for (const now of [NaN, Infinity, -Infinity, undefined as unknown as number]) {
      const d = run({ now });
      expect(d.action, String(now)).toBe("none");
      expect(d.reason).not.toBe("");
    }
  });
  it("a first-seen time in the future waits", () => {
    expect(run({ firstSeen: t0 + DAY, now: t0 }).action).toBe("none");
  });
  it("a routine release waits 7 days", () => {
    const early = run({ now: t0 + WAIT.routine - 1 });
    expect(early.action).toBe("none");
    expect(early.reason).toBe("waiting until " + new Date(t0 + WAIT.routine).toISOString());
    expect(run({ now: t0 + WAIT.routine }).action).toBe("deploy");
  });
  it("a security release waits 48 hours", () => {
    const r = release({ security: true });
    expect(run({ release: r, now: t0 + 48 * HOUR - 1 }).action).toBe("none");
    expect(run({ release: r, now: t0 + 48 * HOUR }).action).toBe("deploy");
  });
});

describe("decide: steps", () => {
  const s1 = step("0001-a", "CREATE TABLE a (x TEXT) STRICT");
  const s2 = step("0002-b", "ALTER TABLE a ADD COLUMN y TEXT");
  it("an unapplied step waits 14 days and is returned", () => {
    const r = release({ steps: [s1] });
    expect(run({ release: r, now: t0 + 14 * DAY - 1 }).action).toBe("none");
    expect(run({ release: r, now: t0 + 7 * DAY }).action).toBe("none");
    expect(run({ release: r, now: t0 + 14 * DAY })).toMatchObject({ action: "deploy", steps: [s1] });
  });
  it("an unapplied step in a security release waits 48 hours", () => {
    const r = release({ steps: [s1], security: true });
    expect(run({ release: r, now: t0 + 48 * HOUR - 1 }).action).toBe("none");
    expect(run({ release: r, now: t0 + 48 * HOUR })).toMatchObject({ action: "deploy", steps: [s1] });
  });
  it("an applied step is not returned again", () => {
    const r = release({ steps: [s1, s2] });
    const d = run({ release: r, applied: ["base-1", "0001-a"], now: t0 + 14 * DAY });
    expect(d).toMatchObject({ action: "deploy", steps: [s2] });
  });
  it("all steps applied means the 7-day wait", () => {
    const r = release({ steps: [s1] });
    expect(run({ release: r, applied: ["base-1", "0001-a"] })).toMatchObject({ action: "deploy", steps: [] });
  });
  it("a non-additive step is an error naming it, but only once the wait has passed", () => {
    const r = release({ steps: [step("0003-bad", "DROP TABLE x")] });
    expect(run({ release: r, now: t0 + 14 * DAY - 1 })).toMatchObject({ action: "none" });
    expect(run({ release: r, now: t0 + 14 * DAY - 1 }).reason).toMatch(/^waiting until /);
    expect(run({ release: r, firstSeen: null, now: t0 + 14 * DAY })).toMatchObject({ action: "remember" });
    expect(run({ release: r, now: t0 + 14 * DAY })).toMatchObject({ action: "error", reason: "step 0003-bad is not additive", steps: [] });
  });
  it("one bad statement among good ones in a step is an error", () => {
    const r = release({ steps: [step("0003-bad", "CREATE TABLE a (x TEXT)", "DELETE FROM a")] });
    expect(run({ release: r, now: t0 + 14 * DAY }).action).toBe("error");
  });
  it("an applied step is not checked again", () => {
    const r = release({ steps: [step("0003-bad", "DROP TABLE x")] });
    expect(run({ release: r, applied: ["base-1", "0003-bad"] }).action).toBe("deploy");
  });
});

describe("decide: reinstall", () => {
  const cases: [string, Partial<Parameters<typeof decide>[0]>, Partial<Release>][] = [
    ["a different base", { applied: ["base-other"] }, {}],
    ["no schema_steps table", { applied: null }, {}],
    ["reinstall: true", {}, { reinstall: true }],
  ];
  for (const [name, input, rel] of cases) {
    it(`${name}: reinstall after 14 days, waiting at 13`, () => {
      const r = release(rel);
      const early = run({ ...input, release: r, now: t0 + 13 * DAY });
      expect(early.action).toBe("none");
      expect(early.reason).toBe("waiting until " + new Date(t0 + 14 * DAY).toISOString());
      expect(run({ ...input, release: r, now: t0 + 14 * DAY })).toMatchObject({
        action: "reinstall",
        reason: "this release cannot be applied to this site's database",
        steps: [],
      });
    });
    it(`${name}: a security release waits 48 hours`, () => {
      const r = release({ ...rel, security: true });
      expect(run({ ...input, release: r, now: t0 + 48 * HOUR - 1 }).action).toBe("none");
      expect(run({ ...input, release: r, now: t0 + 48 * HOUR }).action).toBe("reinstall");
    });
    it(`${name}: waiting at 14 days minus 1 ms, and a bad step in it is never examined`, () => {
      const r = release({ ...rel, steps: [step("0001-bad", "DROP TABLE x")] });
      expect(run({ ...input, release: r, now: t0 + 14 * DAY - 1 }).reason).toMatch(/^waiting until /);
      expect(run({ ...input, release: r, now: t0 + 14 * DAY })).toMatchObject({ action: "reinstall", steps: [] });
      expect(run({ ...input, release: release({ ...rel, security: true, steps: r.steps }), now: t0 + 48 * HOUR }).action).toBe("reinstall");
    });
    it(`${name}: first sight is remembered, not announced`, () => {
      expect(run({ ...input, release: release(rel), firstSeen: null }).action).toBe("remember");
    });
  }
});

describe("additive", () => {
  it("accepts the five additive forms", () => {
    for (const s of [
      "CREATE TABLE t (x TEXT) STRICT",
      "CREATE UNIQUE INDEX i ON t (x)",
      "CREATE INDEX i ON t (x)",
      "ALTER TABLE t ADD COLUMN y TEXT",
      "INSERT INTO t VALUES (1)",
      "UPDATE t SET y = 'a' WHERE y IS NULL",
      "CREATE TABLE c (p TEXT REFERENCES t (x) ON DELETE CASCADE) STRICT",
      "create table t (\n  x TEXT\n) STRICT",
      "ALTER TABLE t\n  ADD COLUMN y TEXT",
      "ALTER  TABLE t  ADD   COLUMN y TEXT",
      "INSERT\nINTO t VALUES (1)",
      "CREATE\nTABLE t (x TEXT)",
      "CREATE UNIQUE  INDEX i ON t (x)",
      "CREATE TABLE IF NOT EXISTS t (x TEXT)",
      "INSERT INTO t VALUES (1) ON CONFLICT DO UPDATE SET x = 2",
      "  UPDATE t SET y = 1  \n",
      "UPDATE t -- why\n SET y = 1",
      "INSERT INTO t VALUES ('x--y')",
    ])
      expect(additive(s), s).toBe(true);
  });
  it("refuses everything else", () => {
    for (const s of [
      "ALTER TABLE t ADD COLUMN y TEXT; DROP TABLE z",
      "ALTER TABLE t ADD COLUMN y TEXT;",
      "INSERT OR REPLACE INTO t VALUES (1)",
      "INSERT INTO t VALUES (1) ON CONFLICT DO UPDATE SET x = 2; DELETE FROM t",
      "ALTER TABLE t RENAME TO u",
      "ALTER TABLE t DROP COLUMN y",
      "ALTER TABLE t ADD COLUMN y TEXT DEFAULT (SELECT 1) , DROP TABLE z",
      "DELETE FROM t",
      "DELETE\n FROM t",
      "DELETE/**/FROM t",
      "CREATE TRIGGER g AFTER INSERT ON t BEGIN SELECT 1; END",
      "CREATE TRIGGER g AFTER INSERT ON t BEGIN SELECT 1 END",
      "CREATE VIEW v AS SELECT 1",
      "PRAGMA foreign_keys = OFF",
      "DROP TABLE x",
      "REPLACE INTO t VALUES (1)",
      "UPDATE OR REPLACE t SET y = 1",
      "INSERT OR\nREPLACE INTO t VALUES (1)",
      "UPDATE OR -- c\n REPLACE t SET y = 1",
      "UPDATE t SET y = 'x--y' WHERE 1 DROP",
      "CREATE TABLE [a'] (k TEXT UNIQUE ON CONFLICT -- '\n REPLACE)",
      'CREATE TABLE `a"` (k TEXT UNIQUE ON CONFLICT -- "\n REPLACE)',
      "UPDATE t SET y = 1 -- DROP",
      "CREATE TABLE t (x TEXT UNIQUE ON CONFLICT REPLACE)",
      "CREATE TABLE t (x TEXT UNIQUE ON -- c\n CONFLICT\n REPLACE)",
      "CREATE TABLE t (x TEXT DEFAULT '--', y TEXT UNIQUE ON CONFLICT -- c\n REPLACE)",
      "ATTACH DATABASE 'x' AS y",
      "CREATE TEMP TABLE t (x TEXT)",
      "ALTER TABLE t\n  RENAME COLUMN a TO b",
      "SELECT 1",
      "UPDATE",
      "CREATE TABLE",
      "",
    ])
      expect(additive(s), s).toBe(false);
  });
});

describe("parseRelease", () => {
  const ok = release();
  const text = (o: unknown) => JSON.stringify(o);
  it("accepts a well-formed release", () => {
    expect(parseRelease(text(ok))).toEqual(ok);
  });
  it("refuses bad JSON, another format version and missing fields", () => {
    expect(parseRelease("{")).toBeNull();
    expect(parseRelease("null")).toBeNull();
    expect(parseRelease(text({ ...ok, v: 2 }))).toBeNull();
    expect(parseRelease(text({ ...ok, security: "yes" }))).toBeNull();
    expect(parseRelease(text({ ...ok, steps: undefined }))).toBeNull();
    expect(parseRelease(text({ ...ok, app: { ...upload, metadata: {} } }))).toBeNull();
    expect(parseRelease(text({ ...ok, updater: { ...upload, sha256: "z" } }))).toBeNull();
  });
  it("refuses a site entry without sha256, a file that is a path or URL, or a key without a leading slash", () => {
    const entry = ok.site["/index.html"];
    const { sha256: _omit, ...noHash } = entry!;
    expect(parseRelease(text({ ...ok, site: { "/index.html": noHash } }))).toBeNull();
    for (const file of ["../x", "https://e/x", "a/b", ""])
      expect(parseRelease(text({ ...ok, site: { "/index.html": { ...entry, file } } })), file).toBeNull();
    expect(parseRelease(text({ ...ok, site: { "index.html": entry } }))).toBeNull();
    expect(parseRelease(text({ ...ok, site: { "/index.html": { ...entry, hash: "b".repeat(31) } } }))).toBeNull();
    expect(parseRelease(text({ ...ok, app: { ...upload, file: "../app.js" } }))).toBeNull();
  });
  it("refuses a step id or sql that is not as shaped", () => {
    expect(parseRelease(text({ ...ok, steps: [{ id: "1-a", sql: [] }] }))).toBeNull();
    expect(parseRelease(text({ ...ok, steps: [{ id: "0001-A", sql: [] }] }))).toBeNull();
    expect(parseRelease(text({ ...ok, steps: [{ id: "0001-a_b", sql: [] }] }))).toBeNull();
    expect(parseRelease(text({ ...ok, steps: [{ id: "0001-a", sql: [1] }] }))).toBeNull();
    expect(parseRelease(text({ ...ok, steps: [{ id: "0001-a", sql: "x" }] }))).toBeNull();
    expect(parseRelease(text({ ...ok, steps: [{ id: "0001-a", sql: ["CREATE TABLE a (x TEXT)"] }] }))).not.toBeNull();
    expect(parseRelease(text({ ...ok, steps: {} }))).toBeNull();
  });
  it("refuses step ids that repeat or are not in ascending order", () => {
    const a = { id: "0001-a", sql: [] };
    const b = { id: "0002-b", sql: [] };
    expect(parseRelease(text({ ...ok, steps: [a, b] }))).not.toBeNull();
    expect(parseRelease(text({ ...ok, steps: [a, a] }))).toBeNull();
    expect(parseRelease(text({ ...ok, steps: [b, a] }))).toBeNull();
  });
  it("refuses a version that is not vN.N.N", () => {
    for (const version of ["garbage", "v1.2", "1.2.3", "v01.2.3", 1, null])
      expect(parseRelease(text({ ...ok, version })), String(version)).toBeNull();
  });
  it("refuses fields of the wrong type", () => {
    for (const bad of [{ reinstall: "no" }, { base: 1 }, { base: "" }, { site: [] }, { site: null }, { app: null }, { updater: [] }])
      expect(parseRelease(text({ ...ok, ...bad })), JSON.stringify(bad)).toBeNull();
    const e = ok.site["/index.html"]!;
    for (const bad of [{ size: "3" }, { type: 1 }, { hash: "g".repeat(32) }, { hash: "B".repeat(32) }, { sha256: "c".repeat(63) }])
      expect(parseRelease(text({ ...ok, site: { "/index.html": { ...e, ...bad } } })), JSON.stringify(bad)).toBeNull();
    expect(parseRelease(text({ ...ok, app: { ...upload, module: 1 } }))).toBeNull();
    expect(parseRelease(text({ ...ok, app: { ...upload, metadata: { bindings: {} } } }))).toBeNull();
    expect(parseRelease(text({ ...ok, app: { ...upload, metadata: null } }))).toBeNull();
  });
  it("refuses a size that is negative, fractional or not finite", () => {
    const e = ok.site["/index.html"]!;
    for (const size of ["-1", "1.5", "1e999", "-0.5"])
      expect(
        parseRelease(text({ ...ok, site: { "/index.html": { ...e, size: 0 } } }).replace('"size":0', `"size":${size}`)),
        size,
      ).toBeNull();
    expect(parseRelease(text({ ...ok, site: { "/index.html": { ...e, size: 0 } } }))).not.toBeNull();
  });
  it("refuses binding entries that are not objects", () => {
    for (const b of [[null], [1], ["x"], [[]]])
      expect(parseRelease(text({ ...ok, app: { ...upload, metadata: { bindings: b } } })), JSON.stringify(b)).toBeNull();
    expect(parseRelease(text({ ...ok, app: { ...upload, metadata: { bindings: [{ type: "d1", name: "DB" }] } } }))).not.toBeNull();
  });
  it("refuses file names that are not flat names", () => {
    const e = ok.site["/index.html"]!;
    for (const file of ["..", ".", ".x", "a..b", "a/b", "a\\b", "x?y", " ", ""]) {
      expect(parseRelease(text({ ...ok, site: { "/index.html": { ...e, file } } })), file).toBeNull();
      expect(parseRelease(text({ ...ok, updater: { ...upload, file } })), file).toBeNull();
    }
    expect(parseRelease(text({ ...ok, site: { "/index.html": { ...e, file: "site-" + "b".repeat(32) + ".b64" } } }))).not.toBeNull();
  });
  it("flatName is the rule the list is parsed by, for names that arrive some other way", () => {
    for (const file of ["../x.js", "%2e%2e/x.js", "a/b", ".x", "a..b", "", "x?y"]) expect(flatName(file), file).toBe(false);
    for (const file of ["worker.js", "site-" + "b".repeat(32) + ".b64", "release.json"]) expect(flatName(file), file).toBe(true);
  });
});

describe("decide: a fresh site (the placeholder)", () => {
  const s1 = step("0001-a", "CREATE TABLE a (x TEXT) STRICT");
  const s2 = step("0002-b", "ALTER TABLE a ADD COLUMN y TEXT");
  const fresh = (over: Partial<Parameters<typeof decide>[0]> = {}) =>
    run({ running: FRESH, release: release({ version: "v1.0.0", steps: [s1, s2] }), applied: ["base-1"], firstSeen: null, ...over });
  it("deploys at once with every step not yet applied: no remember, no wait", () => {
    expect(fresh()).toEqual({ action: "deploy", reason: "first deploy", steps: [s1, s2] });
    expect(fresh({ now: 0 }).action).toBe("deploy");
  });
  it("applies only the steps not yet applied", () => {
    expect(fresh({ applied: ["base-1", s1.id] }).steps).toEqual([s2]);
  });
  it("a database without the base row is not deployable", () => {
    expect(fresh({ applied: null }).action).toBe("reinstall");
    expect(fresh({ applied: [] }).action).toBe("reinstall");
  });
  it("a release given up before (a reused KV namespace) is deployed anyway: nothing on the placeholder can be harmed", () => {
    expect(fresh({ skipped: "2026-12-10T00:00:00Z" })).toMatchObject({ action: "deploy", reason: "first deploy" });
  });
  it("a release marked reinstall deploys onto a fresh site whose base is applied, and not without it", () => {
    const r = release({ version: "v1.0.0", steps: [s1], reinstall: true });
    expect(fresh({ release: r }).action).toBe("deploy");
    expect(fresh({ release: r, applied: [] }).action).toBe("reinstall");
  });
  it("a non-additive step is an error", () => {
    expect(fresh({ release: release({ version: "v1.0.0", steps: [step("0001-a", "DROP TABLE a")] }) }).action).toBe("error");
  });
  it("only exactly the placeholder's engine is fresh", () => {
    expect(fresh({ running: "nonsense" })).toMatchObject({ action: "none", reason: expect.stringMatching(/not a release/) });
    expect(fresh({ running: "None" }).action).toBe("none");
  });
});
