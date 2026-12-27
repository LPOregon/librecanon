// Writes the hosted sample's data (SPEC §13) into dist-site/demo/data: fixtures/lived-in.sql on a local D1, a roll call and a hold-over (the
// round had neither) recorded through the Worker's own routes, then what a signed-out visitor to a `public` instance is served. Run by
// `npm run sample`, after the build.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { expect, it } from "vitest";
import { sampleFile } from "../core/sample";
import type { Snapshot } from "../core/snapshot";
import { handleRead } from "./read";
import { openTestDb } from "./testdb";
import { writeKit } from "./testkit";

const app = resolve(import.meta.dirname, "..");
const SET = "birthday-party";
const NOW = "2026-12-10T03:50:00.000Z"; // after the fixture's last write, on its own evening

it("writes the sample's snapshot, published editions and proposal wording", async () => {
  const t = await openTestDb();
  try {
    await t.reset();
    const dump = readFileSync(resolve(app, "../fixtures/lived-in.sql"), "utf8").split("\n"); // one statement a line
    await t.db.batch(dump.filter((line) => line && !line.startsWith("--")).map((line) => t.db.prepare(line)));
    // The round held #9 over in a note, before there was a hold-over to record; the real one is recorded below.
    const noted = await t.db.prepare("DELETE FROM status_events WHERE proposal_id = '9' AND note LIKE 'Held over: %' RETURNING id").all();
    expect(noted.results).toHaveLength(1);
    // The round's test text and test admin that a visitor would read (the fixture keeps them: it is test data).
    await t.db.batch([
      t.db.prepare("UPDATE instance_settings SET visibility = 'public'"),
      t.db.prepare("UPDATE status_events SET note = 'Recorded by mistake' WHERE note = 'Recorded by mistake; testing undo'"),
      t.db.prepare("UPDATE proposal_revisions SET changes_json = replace(changes_json, 'TAB TWO VERSION: ', '')"),
      t.db.prepare("UPDATE proposal_revisions SET editor_name = 'Peg Lindqvist' WHERE editor_name = 'E2E Admin'"),
    ]);

    const { results: members } = await t.db.prepare("SELECT name, fingerprint FROM members").all<{ name: string; fingerprint: string }>();
    const chair = members.find((m) => m.name === "Peg Lindqvist")!.fingerprint;
    const { call, deps } = writeKit(() => t.db);
    const as = deps({ fingerprint: async () => chair, now: () => NOW });
    const { results: rows } = await t.db
      .prepare("SELECT id, number, current_rev FROM proposals")
      .all<{ id: string; number: number; current_rev: number }>();
    const proposal = (id: string) => rows.find((r) => r.id === id)!;
    const record = async (path: string, body: object) => {
      const res = await call(path, { set: SET, date: "2026-12-09", ...body }, "chair@example.org", as);
      expect(res.status, `${path}: ${await res.clone().text()}`).toBe(201);
    };
    const votes = {
      "Hal Okafor": "yes",
      "Rosa Delgado": "no",
      "Theo Brandt": "yes",
      "June Whitaker": "yes",
      "Arun Mehta": "yes",
      "Peg Lindqvist": "abstain",
    };
    const six = proposal("6");
    await record("/api/status", {
      number: six.number,
      event: "status",
      status: "recommended",
      expectedRev: six.current_rev,
      roll: Object.entries(votes).map(([member, vote]) => ({ member, vote })),
    });
    await record(`/api/proposal/${proposal("9").number}/hold-over`, {
      // The app drops a hold once its date passes, and the chair's comment says January: the next January that is always ahead.
      // shortcut: a demo not rebuilt since New Year lists #9 as undecided from 14 January; any later deploy renews it.
      to: `${new Date().getUTCFullYear() + 1}-01-13`,
      note: "Needs more work on what counts as leave.",
    });

    /** Saves the Worker's answer to a signed-out read where the sample looks for it. */
    const save = async <T>(api: string): Promise<T> => {
      const res = await handleRead(new Request(`https://example.org${api}`), as);
      expect(res?.status, api).toBe(200);
      const body = await res!.text();
      expect(
        members.filter((m) => body.includes(m.fingerprint)).map((m) => m.name),
        `fingerprints in ${api}`,
      ).toEqual([]);
      expect(body, `${api} holds an address or test text`).not.toMatch(/@|fingerprint|testing undo|TAB (ONE|TWO)|E2E/);
      const out = resolve(app, "dist-site/demo", sampleFile(api));
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, body);
      return JSON.parse(body) as T;
    };
    const set = (await save<Snapshot>("/api/snapshot")).sets[0]!;
    for (const e of set.editions) await save(`/api/editions/${SET}/${e.slug}`);
    for (const { number } of set.proposals) {
      const ask = (q: Record<string, string>) => `/api/proposal-wording?${new URLSearchParams(q)}`;
      const revisions = await save<{ rev: number }[]>(ask({ revisions: "1", set: SET, number: String(number) }));
      for (const [i, { rev }] of revisions.entries())
        if (i) await save(ask({ set: SET, number: String(number), from: String(revisions[i - 1]!.rev), to: String(rev) }));
    }
  } finally {
    await t.dispose();
  }
});
