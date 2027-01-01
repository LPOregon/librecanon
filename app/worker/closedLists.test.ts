// Status events, revisions and log rows each name a kind from a closed list in `core/` (SPEC §7). The tables do not repeat the lists, so
// that a new kind needs no new table: this is what keeps every value the Worker's own SQL writes on its list. A restore copies rows into
// tables named by a splice, which this does not read: `validateStep` holds those to the same lists (backupFields.test.ts).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";
import { AUDIT_ACTIONS, type AuditAction } from "../core/auditLog";
import { EVENT_KINDS } from "../core/deriveState";
import { REVISION_REASONS, type RevisionReason } from "../core/revisions";
import { auditRows } from "./auditLog";
import { revisionRow } from "./propose";

const APP = join(import.meta.dirname, "..");
const LISTS = {
  status_events: { column: "event_kind", values: EVENT_KINDS as readonly string[] },
  proposal_revisions: { column: "reason", values: REVISION_REASONS as readonly string[] },
  audit_log: { column: "action", values: Object.keys(AUDIT_ACTIONS) },
};

/** `text` up to its closing bracket or the end, split at the commas outside brackets and quotes. */
function parts(text: string): string[] {
  const out = [""];
  let depth = 0;
  let quoted = false;
  for (const c of text) {
    if (c === "'") quoted = !quoted;
    else if (!quoted && c === "(") depth++;
    else if (!quoted && c === ")" && depth-- === 0) break;
    if (c === "," && !depth && !quoted) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((s) => s.trim());
}

/** What each INSERT into a listed table writes in the listed column: a quoted value, or `?` for one bound. */
function written(src: string): { table: keyof typeof LISTS; value: string }[] {
  const joined = src.replace(/["`]\s*\+\s*["`]/g, "");
  return [...joined.matchAll(/INSERT INTO (status_events|proposal_revisions|audit_log) \(([^)]*)\)\s*(?:VALUES \(|SELECT )/g)].map((m) => {
    const table = m[1] as keyof typeof LISTS;
    const at = parts(m[2]!).indexOf(LISTS[table].column);
    return { table, value: at < 0 ? "(none)" : (parts(joined.slice(m.index + m[0].length))[at] ?? "(none)") };
  });
}

const sources = ["worker", "updater", "setup"]
  .flatMap((dir) => readdirSync(join(APP, dir), { recursive: true, encoding: "utf8" }).map((f) => join(dir, f)))
  .filter((f) => f.endsWith(".ts") && !/\.(test|gen)\.ts$|(seedD1|backupKit)\.ts$|node_modules/.test(f))
  .map((f) => ({ f, src: readFileSync(join(APP, f), "utf8") }));

describe("the closed lists", () => {
  it("hold every kind the Worker writes inside SQL, and only typed writers bind one", () => {
    const bound: string[] = [];
    let found = 0;
    for (const { f, src } of sources) {
      const rows = written(src);
      expect(rows.length, `${f}: an INSERT this test cannot read`).toBe(
        [...src.matchAll(/INTO (status_events|proposal_revisions|audit_log)\b/g)].length,
      );
      expect(src, `${f}: a row is added, never changed`).not.toMatch(/UPDATE (status_events|proposal_revisions|audit_log)\b/);
      // Only the first row of an INSERT is read above.
      expect(src, `${f}: one row to an INSERT`).not.toMatch(/INTO (status_events|proposal_revisions|audit_log)\b[^`"]*(\), ?\(|\bUNION\b)/);
      for (const { table, value } of rows) {
        found++;
        if (value === "?") bound.push(`${f} ${table}`);
        else expect(LISTS[table].values, `${f} ${table}: ${value}`).toContain(/^'(.*)'$/.exec(value)?.[1]);
      }
    }
    expect(found).toBeGreaterThan(15);
    // The log's rows leave by age alone (SPEC §10): one statement takes them, in the daily sweep.
    expect(
      sources.flatMap(({ f, src }) => [...src.matchAll(/DELETE FROM audit_log\b/g)].map(() => f)),
      "a second way to delete from the log",
    ).toEqual(["worker/auditLog.ts"]);
    // Each of these takes its value as `EventKind`, `RevisionReason` or `AuditAction` (a parameter's type below, or a `satisfies` where it
    // is bound): check that before adding one.
    expect(bound.sort()).toEqual([
      "worker/auditLog.ts audit_log",
      "worker/chairTitle.ts proposal_revisions",
      "worker/lifecycle.ts status_events",
      "worker/propose.ts proposal_revisions",
      "worker/status.ts status_events",
    ]);
  });

  it("are the types of the writers that take one", () => {
    expectTypeOf(revisionRow).parameter(4).toEqualTypeOf<RevisionReason>();
    expectTypeOf(auditRows).parameter(3).toEqualTypeOf<AuditAction>();
  });
});
