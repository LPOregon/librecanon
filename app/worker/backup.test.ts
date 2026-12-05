// POST /api/admin/export and POST /api/admin/restore (SPEC §7, Portable backups): admin only, complete, validated in memory, atomic.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../src/core/members";
import { sha256Hex as sha } from "../src/core/hash";
import { openBackupDownload, restoreBackup } from "../src/core/backupTransfer";
import { assembleSnapshot } from "./snapshot";
import { fitsRestoreRequest, MAX_BACKUP_BYTES, TABLES } from "./backup";
import { addComment, addEdition, addMember, frozenV2 } from "./seedD1";
import { KEY, NOW, ORIGIN, afterBatch, json, writeKit } from "./testkit";
import { readDrift } from "./signInState";
import { openTestDb, type TestDb } from "./testdb";
import { handleWrite } from "./write";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
const ROOT = "root@example.org";
const PAT = "pat@example.org";
const CHAIR = "chair@example.org";
beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
});
const { call, deps } = writeKit(() => t.db);

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
type Row = Record<string, unknown>;
type Rows = Row[];
type Archive = Record<string, unknown>;
const rowsOf = (a: Archive, k: string) => a[k] as Rows;

const MINI = `v: 2
id: mini
name: Mini Committee
short: MC
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], decided: true, in_package: true, roles: [chair] }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: adopted, label: Adopted, applies_to: [amendment], decided: true, enables_fold: true, roles: [chair] }
template:
  - { heading: Justification, role: rationale, required: true }
`;
const TEXT = "# Mini Bylaws\n\nOne.\nTwo.\nThree.\n";
const SEED = `set: mini
proposals:
  - id: "A"
    title: Change one
    justification: Because.
    edits:
      - { find: "One.", replace: "Uno." }
  - id: "A.a1"
    title: Change two on top of one
    parent: "A"
    edits:
      - { find: "Two.", replace: "Zwei." }
  - id: "D"
    title: Dissent
    justification: A different approach.
    edits:
      - { find: "One.", replace: "First." }
`;
const importSet = (config: string, files: Record<string, string>) => call("/api/admin/import-set", { config, files }, ROOT);
const seed = (text: string) => call("/api/admin/seed", { seed: text }, ROOT);
const folder = (dir: string) => {
  const config = read(`texts/${dir}/config.yml`);
  return { config, files: Object.fromEntries([...config.matchAll(/^\s+file:\s*(\S+)/gm)].map((m) => [m[1]!, read(`texts/${dir}/${m[1]}`)])) };
};

/** A set with every kind of row, including a signed minority report and a replaced document that puts the proposals behind. */
async function build(): Promise<void> {
  expect((await importSet(MINI, { "bylaws.md": TEXT })).status).toBe(201);
  expect((await seed(SEED)).status).toBe(201);
  await addMember(t.db, { fingerprint: await fingerprint(PAT, KEY), name: "Pat Member", roles: { mini: "member" } });
  await addMember(t.db, { fingerprint: await fingerprint(CHAIR, KEY), name: "Chris Chair", roles: { mini: "chair" } });
  await t.db.batch([
    t.db.prepare("INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, recorded_date, created_at) VALUES ('mini', 'A', 'discussing', 'consider', 1, 'Chris Chair', '2026-11-16', 'n')"),
    t.db.prepare("UPDATE proposals SET lock_state = 'considering' WHERE set_id = 'mini' AND id = 'A'"),
    t.db.prepare("INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, recorded_date, tally_json, created_at) VALUES ('mini', 'A.a1', 'adopted', 'status', 1, 'Chris Chair', '2026-11-17', '{\"yes\":3,\"no\":0,\"abstain\":1}', 'n')"),
    t.db.prepare("UPDATE proposals SET status_id = 'adopted', lock_state = 'decided' WHERE set_id = 'mini' AND id = 'A.a1'"),
  ]);
  await addComment(t.db, { set: "mini", proposal: "A", body: "Why?\nSecond line.", quote: "One.\nTwo." });
  await t.db.prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, declarer_fingerprint, declarer_name, created_at) VALUES ('mini', 'D', 'A', ?, 'Pat Member', '2026-11-17T00:00:00Z')").bind(await fingerprint(PAT, KEY)).run();
  await t.db.prepare("INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, note, created_at) VALUES ('mini', 'D', ?, 'Pat Member', 'Except the proviso', '2026-11-17T00:00:00Z')").bind(await fingerprint(PAT, KEY)).run();
  await addEdition(t.db, { set: "mini" });
  expect((await importSet(MINI, { "bylaws.md": TEXT.replace("Three.", "Drei.") })).status).toBe(201);
}

const exportPath = "/api/admin/export";
const exportResponse = (as = ROOT, d = deps()) => call(exportPath, {}, as, d);
const exported = async (): Promise<Archive> => JSON.parse(await (await exportResponse()).text()) as Archive;
const restore = (archive: unknown, as = ROOT, d = deps()) => call("/api/admin/restore", archive as Record<string, unknown>, as, d);
/** An archive with `change` applied to a copy of it. */
const tampered = (a: Archive, change: (c: Archive) => void): Archive => {
  const c = structuredClone(a);
  change(c);
  return c;
};
const find = (a: Archive, table: string, match: Record<string, unknown>) => rowsOf(a, table).find((r) => Object.entries(match).every(([k, v]) => r[k] === v))!;
/** Everything the database holds, in the archive's own form (without the time of the export). */
const dump = async () => {
  const { exportedAt: _, ...rest } = await exported();
  return rest;
};
const listed = async (res: Response) => ((await json(res))["problems"] as string[]).join("\n");
const snapshot = async () => assembleSnapshot(t.db, { now: () => NOW });
const count = async (table: string) => (await t.db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;

describe("the archive's columns", () => {
  it("are every column of every table, so a column added to the schema cannot be left out of a backup", async () => {
    const columns = async (table: string) => (await t.db.prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid").bind(table).all<{ name: string }>()).results.map((c) => c.name);
    for (const { sql, cols } of Object.values(TABLES)) expect(Object.keys(cols).sort(), sql).toEqual((await columns(sql)).sort());
    expect((await columns("instance_settings")).filter((c) => c !== "id").sort()).toEqual(Object.keys((await exported())["instanceSettings"] as object).sort());
  });
});

describe("export", () => {
  it.each(["private", "redacted", "public"])("accounts for the full %s restore request at the size limit", (visibility) => {
    const extra = visibility === "private" ? 0 : JSON.stringify({ confirmOpen: true }).length - 1;
    expect(fitsRestoreRequest(MAX_BACKUP_BYTES - extra, visibility)).toBe(true);
    expect(fitsRestoreRequest(MAX_BACKUP_BYTES - extra + 1, visibility)).toBe(false);
  });

  it("refuses to download a decision missing its history and restores an explicitly confirmed unbound decision", async () => {
    await build();
    await t.db.prepare("DELETE FROM status_events WHERE proposal_id = 'A.a1'").run();
    const rejected = await exportResponse();
    expect(rejected.status).toBe(409);
    expect(rejected.headers.has("content-disposition")).toBe(false);
    expect(await rejected.text()).toContain("A.a1");

    await t.db.prepare("INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_name, recorded_date, created_at) VALUES ('mini', 'A.a1', 'adopted', 'status', 'Chris Chair', '2026-11-17', 'n')").run();
    const archive = await exported();
    expect(find(archive, "statusEvents", { proposal_id: "A.a1" })["bound_rev"]).toBeNull();
    expect((await restore(archive)).status).toBe(201);
  });

  it("is a download: the whole instance, uncacheable, named by date", async () => {
    await build();
    const res = await exportResponse();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="librecanon-backup-2026-11-17.json"');
    const a = JSON.parse(await res.text()) as Archive;
    expect(Object.keys(a).sort()).toEqual(["baseTexts", "comments", "documents", "editions", "exportedAt", "format", "instanceSettings", "memberRoles", "members", "minorityReports", "minoritySigners", "passageIdeas", "passageSuggestions", "proposalRevisions", "proposals", "reportRationales", "sets", "statusEvents", "v"]);
    expect(a["format"]).toBe("librecanon-backup");
    expect(a["exportedAt"]).toBe(NOW);
    expect(rowsOf(a, "proposals").map((p) => p["id"])).toEqual(["A", "A.a1", "D"]);
    expect(rowsOf(a, "baseTexts")).toHaveLength(2); // the old text stays, so the proposals can be rebased after a restore
    expect(rowsOf(a, "statusEvents")).toHaveLength(2);
    expect(find(a, "comments", { proposal_id: "A" })["quote"]).toBe("One.\nTwo.");
    expect(rowsOf(a, "minorityReports")).toEqual([{ set_id: "mini", proposal_id: "D", for_id: "A", declarer_fingerprint: await fingerprint(PAT, KEY), declarer_name: "Pat Member", created_at: "2026-11-17T00:00:00Z" }]);
    expect(rowsOf(a, "minoritySigners")).toEqual([{ set_id: "mini", proposal_id: "D", fingerprint: await fingerprint(PAT, KEY), name: "Pat Member", note: "Except the proviso", created_at: "2026-11-17T00:00:00Z" }]);
  });

  it("holds fingerprints and never an email address", async () => {
    await build();
    const text = await (await exportResponse()).text();
    for (const email of [ROOT, PAT, CHAIR]) expect(text).not.toContain(email);
    expect(rowsOf(JSON.parse(text) as Archive, "members").map((m) => (m["fingerprint"] as string).length)).toEqual([64, 64, 64]);
  });

  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
  ])("refuses %s who is not an admin", async (_, as) => {
    await build();
    const res = await exportResponse(as);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("librecanon-backup\"");
  });

  it("exports only to a same-origin authenticated POST", async () => {
    await build();
    const url = `${ORIGIN}${exportPath}`;
    const get = (await handleWrite(new Request(url, { headers: { "x-email": ROOT } }), deps()))!;
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
    expect(get.headers.get("content-disposition")).toBeNull();
    const refusedHeaders: Record<string, string>[] = [
      {},
      { origin: "null" },
      { origin: "https://other.example" },
      { origin: ORIGIN, "sec-fetch-site": "same-site" },
      { origin: ORIGIN, "sec-fetch-site": "cross-site" },
    ];
    for (const headers of refusedHeaders) {
      const request = new Request(url, { method: "POST", headers: { "x-email": ROOT, "content-type": "application/json", ...headers }, body: "{}" });
      const denied = (await handleWrite(request, deps()))!;
      expect(denied.status).toBe(403);
      expect(await json(denied)).toEqual({ error: "bad-origin" });
      expect(denied.headers.get("content-disposition")).toBeNull();
    }
    const signedOut = await exportResponse(ROOT, deps({ verify: async () => Response.json({ error: "missing" }, { status: 401 }) }));
    expect(signedOut.status).toBe(401);
    expect(signedOut.headers.get("content-disposition")).toBeNull();
    const allowed = await exportResponse();
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("validates the archive export's empty JSON object", async () => {
    const post = async (type: string, body: string, site = "same-origin") => (await handleWrite(new Request(`${ORIGIN}${exportPath}`, {
      method: "POST", headers: { "x-email": ROOT, origin: ORIGIN, "content-type": type, "sec-fetch-site": site }, body,
    }), deps()))!;
    expect((await post("application/json-invalid", "{}")).status).toBe(415);
    expect((await post("application/json", '{"extra":true}')).status).toBe(400);
    expect((await post("application/json", "")).status).toBe(400);
    expect((await post("application/json", " ".repeat(1025))).status).toBe(413);
    for (const site of ["same-origin", "none"]) {
      expect((await post("Application/JSON; charset=UTF-8", "{}", site)).status).toBe(200);
    }
  });

  it("refuses a sign-in that is not on the list", async () => {
    expect((await exportResponse("stranger@example.org")).status).toBe(403);
  });
});

describe("restore", () => {
  it("round trip: export, wipe, restore gives the same snapshot (revision aside), a proposal that is behind included", async () => {
    await build();
    const before = await snapshot();
    expect(before.sets[0]!.proposals.map((p) => p.behind?.result)).toEqual(["rebased", "rebased", "rebased"]);
    const archive = await exported();
    await t.reset();
    await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true }); // the first admin of a fresh instance
    const res = await restore(archive);
    expect(res.status).toBe(201);
    const after = await snapshot();
    // Revision is the cache key: it moves on, past both the archive's and this database's, so no stale copy is ever served for it.
    expect(after.revision).toBe(Number((archive["instanceSettings"] as Record<string, unknown>)["data_version"]) + 1);
    expect(JSON.stringify({ ...after, revision: 0 })).toBe(JSON.stringify({ ...before, revision: 0 }));
    expect(after.sets[0]!.proposals.map((p) => [p.behind?.result, p.locked, p.status])).toEqual([["rebased", true, "discussing"], ["rebased", true, "adopted"], ["rebased", false, "discussing"]]);
    const again = await exported();
    expect({ ...again, exportedAt: 0, instanceSettings: 0 }).toEqual({ ...archive, exportedAt: 0, instanceSettings: 0 });
  });

  it("round trip with the real fixtures: both bylaws sets and both seeds", async () => {
    for (const dir of ["lp-national", "birthday-party"]) expect((await importSet(folder(dir).config, folder(dir).files)).status).toBe(201);
    expect((await seed(read("seed/lp-national-2026-test.yml"))).status).toBe(201);
    expect((await seed(read("seed/birthday-party-2027.yml"))).status).toBe(201);
    const before = await snapshot();
    const archive = await exported();
    await t.reset();
    await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
    expect((await restore(archive)).status).toBe(201);
    const after = await snapshot();
    expect(after.sets.reduce((n, s) => n + s.proposals.length, 0)).toBe(24);
    expect(JSON.stringify({ ...after, revision: 0 })).toBe(JSON.stringify({ ...before, revision: 0 }));
  });

  const staged = (archive: unknown) => restoreBackup(
    new File([JSON.stringify(archive)], "backup.json"), false, new AbortController().signal,
    (input, init) => call(String(input), JSON.parse(String(init?.body)), ROOT),
  );

  it("takes through staging what it takes whole, across a revision and a history longer than one step", async () => {
    await build();
    const archive = await exported();
    const base = String(find(archive, "documents", { id: "bylaws" })["sha"]);
    const texts = Array.from({ length: 150 }, (_, i) => "Wording " + i);
    find(archive, "proposalRevisions", { proposal_id: "A", rev: 1 })["changes_json"] = JSON.stringify(texts.map((text) => ({ docId: "bylaws", baseSha: base, text })));
    const amendment = find(archive, "proposalRevisions", { proposal_id: "A.a1", rev: 1 });
    amendment["changes_json"] = JSON.stringify([{ docId: "bylaws", baseSha: await sha(texts.at(-1)!), text: "On top." }]);
    const events = rowsOf(archive, "statusEvents");
    const consider = find(archive, "statusEvents", { proposal_id: "A", event_kind: "consider" });
    const top = Math.max(...events.map((e) => Number(e["id"])));
    for (let i = 0; i < 140; i++) events.push({ ...consider, id: top + 1 + i, ...(i % 2 ? {} : { event_kind: "return_to_drafting", note: "Released" }) });
    const whole = await restore(archive);
    expect(whole.status === 201 ? "" : await listed(whole)).toBe("");
    expect(await staged(archive)).toMatchObject({ ok: true });
    const lock = tampered(archive, (c) => { find(c, "proposals", { id: "A" })["lock_state"] = "draft"; });
    expect(await staged(lock)).toMatchObject({ ok: false, refusal: { problems: [expect.stringContaining("history")] } });
    amendment["changes_json"] = JSON.stringify([{ docId: "bylaws", baseSha: await sha("never written"), text: "On top." }]);
    expect(await staged(archive)).toMatchObject({ ok: false, refusal: { problems: [expect.stringContaining("baseSha")] } });
  }, 60_000);

  it("replaces what the instance holds: a row only the live database has is gone, and data_version moves past both", async () => {
    await build();
    const archive = await exported();
    await addComment(t.db, { set: "mini", proposal: "A", body: "after the backup" });
    await t.db.prepare("UPDATE instance_settings SET data_version = 40").run();
    expect((await restore(archive)).status).toBe(201);
    expect(await count("comments")).toBe(1);
    expect(await version()).toBe(41);
  });

  it("restores the instance settings too, not only the sets", async () => {
    await build();
    await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted', easter_eggs = 0, organization_json = '{\"name\":\"Mini\"}', branding_json = '{\"title\":\"T\"}', minority_report_json = '{\"allowed\":false,\"minSigners\":3}'").run();
    const archive = await exported();
    await t.db.prepare("UPDATE instance_settings SET visibility = 'private', easter_eggs = 1, organization_json = '{}', branding_json = '{}'").run();
    expect((await restore({ ...archive, confirmOpen: true })).status).toBe(201); // redacted over private opens the instance: it needs the word
    const row = (await t.db.prepare("SELECT visibility, easter_eggs, organization_json, branding_json, minority_report_json FROM instance_settings").first())!;
    expect(row).toEqual({ visibility: "redacted", easter_eggs: 0, organization_json: '{"name":"Mini"}', branding_json: '{"title":"T"}', minority_report_json: '{"allowed":false,"minSigners":3}' });
  });

  it("leaves machine review out of the archive, and a restore clears reviews and usage but keeps the review settings (#70)", async () => {
    await build();
    const print = "a".repeat(64);
    await t.db.batch([
      t.db.prepare("UPDATE review_settings SET enabled = 1, confirmed_host = 'llm.example.com', model = 'gpt-test', instructions = 'Be brief.', mode = 'auto', hourly_limit = 30, person_hourly_limit = 3, window_start = ?, window_count = 4 WHERE id = 1").bind(NOW),
      t.db.prepare("INSERT INTO reviews (set_id, number, state, run_id, model, revs_json, text, started_at, deadline_at, finished_at) VALUES ('mini', 1, 'done', 'r', 'gpt-test', '{}', 'No problems found.', ?, ?, ?)").bind(NOW, NOW, NOW),
      t.db.prepare("INSERT INTO review_usage (fingerprint, window_start, count) VALUES (?, ?, 2)").bind(print, NOW),
    ]);
    const archive = await exported();
    expect(Object.keys(archive).filter((k) => /review|usage/i.test(k))).toEqual([]);
    expect(JSON.stringify(archive)).not.toContain("No problems found.");
    const settings = await t.db.prepare("SELECT * FROM review_settings").first();
    expect((await restore(archive)).status).toBe(201);
    expect(await count("reviews")).toBe(0);
    expect(await count("review_usage")).toBe(0);
    expect(await t.db.prepare("SELECT * FROM review_settings").first()).toEqual(settings);
    // Restoring a private archive over an open instance turns review off and clears the confirmed host (#70).
    await t.db.prepare("UPDATE instance_settings SET visibility = 'public'").run();
    expect((await restore(archive)).status).toBe(201);
    expect(await t.db.prepare("SELECT enabled, confirmed_host, model FROM review_settings").first()).toEqual({ enabled: 0, confirmed_host: null, model: "gpt-test" });
  });

  it("leaves the sign-in list's state out of the archive, and a restore marks the list as possibly out of step (#77)", async () => {
    await build();
    await t.db.prepare("UPDATE sign_in_state SET lease_holder = 'x', lease_until = '2000-01-01T00:00:00.000Z' WHERE id = 1").run();
    const archive = await exported();
    expect(Object.keys(archive).filter((k) => /signIn|sign_in/i.test(k))).toEqual([]);
    expect(await readDrift(t.db)).toBeNull();
    // With no Access settings there is no policy to be out of step with, and no check that could clear a marker (the sandbox).
    expect((await restore(archive)).status).toBe(201);
    expect(await readDrift(t.db)).toBeNull();
    const withAccess = deps({ access: () => ({ read: async () => [], write: async () => undefined }) });
    expect((await restore(archive, ROOT, withAccess)).status).toBe(201);
    expect(await readDrift(t.db)).toEqual({ since: new Date(NOW).toISOString(), step: "restore" });
    expect(await t.db.prepare("SELECT lease_holder FROM sign_in_state").first()).toEqual({ lease_holder: null }); // the expired lease was taken and let go
    // A restore replaces the roster under a check that is running: it waits its turn, so the check cannot clear the marker it sets.
    await t.db.prepare("UPDATE sign_in_state SET lease_holder = 'tidy', lease_until = '2999-01-01T00:00:00.000Z', drift_step = NULL, drift_since = NULL WHERE id = 1").run();
    const version = await t.db.prepare("SELECT data_version FROM instance_settings").first();
    const busy = await restore(archive, ROOT, withAccess);
    expect([busy.status, await busy.json()]).toEqual([409, { error: "sign-in-busy" }]);
    expect(await t.db.prepare("SELECT data_version FROM instance_settings").first()).toEqual(version);
    expect(await readDrift(t.db)).toBeNull();
    // Without the Access settings nothing touches the policy, so no lease is needed.
    expect((await restore(archive)).status).toBe(201);
  });

  describe("visibility in an archive", () => {
    const withVisibility = async (live: string, inArchive: string) => {
      await build();
      const archive = tampered(await exported(), (c) => void ((c["instanceSettings"] as Row)["visibility"] = inArchive));
      await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(live).run();
      return archive;
    };
    it.each([["private", "public"], ["private", "redacted"], ["redacted", "public"]])("opening it (%s to %s) needs confirmOpen, and without it changes nothing", async (live, inArchive) => {
      const archive = await withVisibility(live, inArchive);
      const before = await dump();
      const res = await restore(archive);
      expect([res.status, await json(res)]).toEqual([409, { error: "confirm-required" }]);
      expect(await dump()).toEqual(before);
      expect((await restore({ ...archive, confirmOpen: false })).status).toBe(409);
      expect((await restore({ ...archive, confirmOpen: true })).status).toBe(201);
      expect((await t.db.prepare("SELECT visibility FROM instance_settings").first<{ visibility: string }>())!.visibility).toBe(inArchive);
    });
    it.each([["public", "private"], ["public", "redacted"], ["private", "private"]])("closing it or leaving it (%s to %s) needs no confirmation", async (live, inArchive) => {
      expect((await restore(await withVisibility(live, inArchive))).status).toBe(201);
    });
  });

  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
  ])("refuses %s who is not an admin, and changes nothing", async (_, as) => {
    await build();
    const archive = await exported();
    const before = await dump();
    expect((await restore(archive, as)).status).toBe(403);
    expect(await dump()).toEqual(before);
  });

  it("answers a non-admin with 403 before the body is read", async () => {
    const post = (as: string) => handleWrite(new Request(`${ORIGIN}/api/admin/restore`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, "x-email": as }, body: "{nope" }), deps()) as Promise<Response>;
    expect((await post(PAT)).status).toBe(403);
    expect((await post(ROOT)).status).toBe(400);
  });

  describe("an archive that would lock the caller out", () => {
    it.each([
      ["has no such member", (a: Archive) => void (a["members"] = rowsOf(a, "members").filter((m) => m["name"] !== "Ruth Root"))],
      ["lists the caller without the admin flag", (a: Archive) => void (find(a, "members", { name: "Ruth Root" })["admin"] = 0)],
    ])("is refused (409) when it %s, and changes nothing", async (_, change) => {
      await build();
      const a = await exported();
      // The roles of the removed member would be left pointing at nobody: take them out so the refusal is the self-lockout, not a dangling key.
      const archive = tampered(a, (c) => (change(c), (c["memberRoles"] = rowsOf(c, "memberRoles").filter((r) => (c["members"] as Rows).some((m) => m["fingerprint"] === r["fingerprint"])))));
      const before = await dump();
      const res = await restore(archive);
      expect(res.status).toBe(409);
      expect(await json(res)).toMatchObject({ error: "no-admin-in-archive" });
      expect(await dump()).toEqual(before);
    });
  });

  describe("an archive that is not what the engine writes", () => {
    const refused = async (archive: Archive, why: RegExp, status = 400) => {
      const before = await dump();
      const res = await restore(archive);
      expect(res.status).toBe(status);
      if (status === 400) expect(await listed(res)).toMatch(why);
      expect(await dump()).toEqual(before);
      const staged = await restoreBackup(
        new File([JSON.stringify(archive)], "legacy.json"), false, new AbortController().signal,
        (input, init) => call(String(input), JSON.parse(String(init?.body)), ROOT),
      );
      expect(staged.ok, "staged restore must reject " + why).toBe(false);
      expect(await dump()).toEqual(before);
    };
    let a: Archive;
    beforeEach(async () => {
      await build();
      a = await exported();
    });

    it("must name its format and version", async () => {
      await refused(tampered(a, (c) => void (c["format"] = "librecanon-backup-v1")), /format/);
      await refused(tampered(a, (c) => void (c["v"] = 1)), /format/);
    });
    it("must hold every table, as a list", async () => {
      await refused(tampered(a, (c) => void delete c["comments"]), /comments/);
      await refused(tampered(a, (c) => void (c["proposals"] = {})), /proposals/);
    });
    it("takes no field of its own invention", async () => {
      expect((await restore({ ...a, extra: 1 })).status).toBe(400);
    });
    it("must give each row exactly the columns of its table, of the right types", async () => {
      await refused(tampered(a, (c) => void delete find(c, "comments", { proposal_id: "A" })["body"]), /comments.*body/);
      await refused(tampered(a, (c) => void (find(c, "comments", { proposal_id: "A" })["secret"] = "x")), /comments.*secret/);
      await refused(tampered(a, (c) => void (find(c, "proposals", { id: "A" })["number"] = "1")), /proposals.*number/);
      await refused(tampered(a, (c) => void (find(c, "members", { name: "Pat Member" })["admin"] = null)), /members.*admin/);
    });
    it("must hold JSON where a column is JSON", async () => {
      await refused(tampered(a, (c) => void (find(c, "proposalRevisions", { proposal_id: "A", rev: 1 })["sections_json"] = "{nope")), /sections_json/);
      await refused(tampered(a, (c) => void ((c["instanceSettings"] as Record<string, unknown>)["branding_json"] = "{nope")), /branding_json/);
    });
    it("must hold a set config the engine reads", async () => {
      await refused(tampered(a, (c) => void (find(c, "sets", { id: "mini" })["config_json"] = JSON.stringify({ v: 2, id: "mini" }))), /sets.*mini/);
    });
    it("must carry each document's own hash", async () => {
      await refused(tampered(a, (c) => void (find(c, "documents", { id: "bylaws" })["text"] = TEXT)), /documents.*bylaws.*hash/);
    });
    it("must carry each base text's own hash", async () => {
      await refused(tampered(a, (c) => void (rowsOf(c, "baseTexts")[0]!["text"] = "# Other\n")), /baseTexts.*hash/);
    });
    it("must keep the current text of each document among its base texts", async () => {
      const current = (a["documents"] as Rows)[0]!["sha"];
      await refused(tampered(a, (c) => void (c["baseTexts"] = rowsOf(c, "baseTexts").filter((b) => b["sha"] !== current))), /baseTexts.*current/);
    });
    it("must keep the base text a revision was written on: without it the proposal could never be rebased", async () => {
      const old = await sha(TEXT);
      await refused(tampered(a, (c) => void (c["baseTexts"] = rowsOf(c, "baseTexts").filter((b) => b["sha"] !== old))), /baseSha.*no base text/);
    });
    it("takes a base that is an ancestor's revision rather than an adopted text", async () => {
      // A.a1 is written on A's text, not on any adopted text: dropping every old base text leaves A.a1's base resolved through its parent, and A's through nothing.
      const old = await sha(TEXT);
      const res = await restore(tampered(a, (c) => void (c["baseTexts"] = rowsOf(c, "baseTexts").filter((b) => b["sha"] !== old))));
      const problems = await listed(res);
      expect(problems).toMatch(/proposal A rev 1/);
      expect(problems).not.toMatch(/proposal A\.a1/);
    });
    it("must keep the status a proposal's recorded events derive", async () => {
      await refused(tampered(a, (c) => void (find(c, "proposals", { id: "A.a1" })["status_id"] = "pending")), /#2: pending\/decided would read as adopted\/decided/);
    });
    it("must not archive a proposal with a package status as a minority report (#96 U3)", async () => {
      await refused(tampered(a, (c) => {
        const set = find(c, "sets", { id: "mini" });
        const config = JSON.parse(String(set["config_json"])) as { statuses: { id: string; in_package?: boolean }[] };
        config.statuses.find((x) => x.id === "discussing")!.in_package = true;
        set["config_json"] = JSON.stringify(config);
      }), /standing recommendation/);
    });
    it("must keep the lock a proposal's recorded events derive", async () => {
      await refused(tampered(a, (c) => void (find(c, "proposals", { id: "A" })["lock_state"] = "draft")), /#1: discussing\/draft would read as discussing\/considering/);
      await refused(tampered(a, (c) => void (find(c, "proposals", { id: "A" })["lock_state"] = "decided")), /#1/);
    });
    it("must not record a decision the events do not hold", async () => {
      await refused(tampered(a, (c) => void (c["statusEvents"] = rowsOf(c, "statusEvents").filter((e) => e["proposal_id"] !== "A.a1"))), /#2: adopted\/decided would read as pending\/draft/);
    });
    it.each([
      ["a duplicate proposal id", (c: Archive) => void rowsOf(c, "proposals").push({ ...find(c, "proposals", { id: "A" }), number: 9 }), /proposals.*twice/],
      ["a duplicate proposal number", (c: Archive) => void (find(c, "proposals", { id: "A.a1" })["number"] = 1), /proposals.*number/],
      ["a proposal whose parent is not there", (c: Archive) => void (find(c, "proposals", { id: "A.a1" })["parent_id"] = "Z"), /parent/],
      ["a proposal whose parent comes after it", (c: Archive) => void (find(c, "proposals", { id: "A" })["parent_id"] = "A.a1"), /parent/],
      ["a proposal whose current revision is missing", (c: Archive) => void (find(c, "proposals", { id: "A" })["current_rev"] = 7), /current_rev/],
      ["a revision of no proposal", (c: Archive) => void (find(c, "proposalRevisions", { proposal_id: "A" })["proposal_id"] = "Z"), /proposalRevisions.*no proposal/],
      ["a comment on no proposal", (c: Archive) => void (find(c, "comments", { proposal_id: "A" })["proposal_id"] = "Z"), /comments.*no filed proposal/],
      ["an event on no proposal", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["proposal_id"] = "Z"), /statusEvents.*no filed proposal/],
      ["an event bound to a revision that is not there", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["bound_rev"] = 5), /bound_rev/],
      ["an event reconsidering one that is not there", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A.a1" })["reconsiders_event_id"] = 99), /reconsiders/],
      ["a base text of no document", (c: Archive) => void (rowsOf(c, "baseTexts")[0]!["doc_id"] = "ghost"), /baseTexts.*no document/],
      ["a signature on no proposal", (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["proposal_id"] = "Z"), /minoritySigners.*no proposal/],
      ["a signature under something that is not a fingerprint", (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["fingerprint"] = "pat@example.com"), /minoritySigners.*fingerprint/],
      ["a signer name the roster refuses", (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["name"] = "<b>x</b>"), /minoritySigners.*name/],
      ["a signature on a proposal that is not declared a minority report", (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["proposal_id"] = "A"), /minoritySigners.*no minority report/],
      ["a signer note with a line break", (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["note"] = "a\nb"), /minoritySigners.*note/],
      ["a signer note too long", (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["note"] = "x".repeat(501)), /minoritySigners.*note/],
      ["an empty signer note", (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["note"] = ""), /minoritySigners.*note/],
      ["a declaration on no proposal", (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["proposal_id"] = "Z"), /minorityReports.*no filed top-level proposal/],
      ["a declaration for no proposal of its set", (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["for_id"] = "Z"), /minorityReports.*for_id/],
      ["a declaration belonging to an amendment", (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["proposal_id"] = "A.a1"), /minorityReports.*no filed top-level proposal/],
      ["a declaration for an amendment", (c: Archive) => void Object.assign(rowsOf(c, "minorityReports")[0]!, { proposal_id: "A", for_id: "A.a1" }), /minorityReports.*for_id/],
      ["two declarations answering each other", (c: Archive) => void rowsOf(c, "minorityReports").push({ ...rowsOf(c, "minorityReports")[0]!, proposal_id: "A", for_id: "D" }), /minorityReports.*for_id/],
      ["a declaration for itself", (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["for_id"] = "D"), /minorityReports.*for_id/],
      ["a declarer that is not a fingerprint", (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["declarer_fingerprint"] = "pat@example.com"), /minorityReports.*declarer/],
      ["a declarer fingerprint with no name", (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["declarer_name"] = null), /minorityReports.*declarer/],
      ["a declarer name with no fingerprint", (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["declarer_fingerprint"] = null), /minorityReports.*declarer/],
      ["a declarer name the roster refuses", (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["declarer_name"] = "<b>x</b>"), /minorityReports.*declarer/],
      ["the same declaration twice", (c: Archive) => void rowsOf(c, "minorityReports").push({ ...rowsOf(c, "minorityReports")[0]! }), /minorityReports.*twice/],
      ["the same signature twice", (c: Archive) => void rowsOf(c, "minoritySigners").push({ ...rowsOf(c, "minoritySigners")[0]! }), /minoritySigners.*twice/],
      ["a role in a set that is not there", (c: Archive) => void (rowsOf(c, "memberRoles")[0]!["set_id"] = "nowhere"), /memberRoles.*set/],
      ["a role for nobody", (c: Archive) => void (rowsOf(c, "memberRoles")[0]!["fingerprint"] = "f".repeat(64)), /memberRoles.*member/],
      ["a document in no set", (c: Archive) => void (find(c, "documents", { id: "bylaws" })["set_id"] = "nowhere"), /documents.*set/],
      ["an edition in no set", (c: Archive) => void (rowsOf(c, "editions")[0]!["set_id"] = "nowhere"), /editions.*set/],
      ["a member with a fingerprint that is not one", (c: Archive) => void (find(c, "members", { name: "Pat Member" })["fingerprint"] = "pat@example.org"), /members.*fingerprint/],
      ["a member with no usable id", (c: Archive) => void (find(c, "members", { name: "Pat Member" })["id"] = 0), /members.*id/],
      ["a member id too large to count past", (c: Archive) => void (find(c, "members", { name: "Pat Member" })["id"] = Number.MAX_SAFE_INTEGER), /members.*id/],
      ["two members with one id", (c: Archive) => void (find(c, "members", { name: "Pat Member" })["id"] = find(c, "members", { name: "Chris Chair" })["id"]), /members.*id.*twice/],
      ["a member with a name the roster refuses", (c: Archive) => void (find(c, "members", { name: "Pat Member" })["name"] = "<b>Pat</b>"), /members.*name/],
    ])("must hold together: %s", async (_, change, why) => {
      await refused(tampered(a, change), why);
    });

    it("must hold revisions 1..n with the last current: the next edit writes current_rev + 1", async () => {
      const second = { ...find(a, "proposalRevisions", { proposal_id: "A", rev: 1 }), rev: 2 };
      await refused(tampered(a, (c) => void rowsOf(c, "proposalRevisions").push(second)), /current_rev 1, but its revisions are \[1, 2\]/);
      await refused(tampered(a, (c) => void (find(c, "proposalRevisions", { proposal_id: "A", rev: 1 })["rev"] = 2)), /revisions are \[2\]/);
    });
    it.each([
      ["blanks of null", "proposalRevisions", { proposal_id: "A", rev: 1 }, "blanks_json", "null"],
      ["sections that are an object", "proposalRevisions", { proposal_id: "A", rev: 1 }, "sections_json", "{}"],
      ["changes that are not a list", "proposalRevisions", { proposal_id: "A", rev: 1 }, "changes_json", '{"a":1}'],
      ["a section with an extra key", "proposalRevisions", { proposal_id: "A", rev: 1 }, "sections_json", '[{"heading":"H","text":"T","email":"a@b"}]'],
      ["a change with an extra key", "proposalRevisions", { proposal_id: "A", rev: 1 }, "changes_json", '[{"docId":"d","baseSha":"s","text":"t","email":"a@b"}]'],
      ["a tally of null", "statusEvents", { proposal_id: "A.a1" }, "tally_json", "null"],
      ["a roll that is an object", "statusEvents", { proposal_id: "A.a1" }, "roll_json", "{}"],
      ["a tally with an extra key", "statusEvents", { proposal_id: "A.a1" }, "tally_json", '{"yes":3,"no":0,"abstain":1,"email":"a@b"}'],
      ["a roll entry with an extra key", "statusEvents", { proposal_id: "A.a1" }, "roll_json", '[{"member":"M","vote":"yes","email":"a@b"}]'],
      ["an edition that is not frozen", "editions", { slug: "draft-1" }, "snapshot_json", "{}"],
    ])("refuses %s: a column the readers could not take would break every reader", async (_, table, where, column, value) => {
      await refused(tampered(a, (c) => void (find(c, table, where)[column] = value)), /readers|changes_json|tally|frozen/);
    });
    it.each([
      ["an accent that would reach the stylesheet", "branding_json", '{"accent":"red;}body{background:url(//x)"}'],
      ["a logo on another origin", "branding_json", '{"logo":"https://evil.example/l.svg"}'],
      ["a javascript url", "organization_json", '{"url":"javascript:alert(1)"}'],
      ["a key of its own invention", "organization_json", '{"name":"M","contact":"a@b.org"}'],
      ["a minority rule of no signers", "minority_report_json", '{"allowed":true,"minSigners":0}'],
    ])("refuses %s in the settings, as the settings endpoint does", async (_, column, value) => {
      await refused(tampered(a, (c) => void ((c["instanceSettings"] as Row)[column] = value)), new RegExp(`${column} does not pass the settings rules`));
    });
    it("refuses settings the readers could not take", async () => {
      await refused(tampered(a, (c) => void ((c["instanceSettings"] as Row)["minority_report_json"] = "null")), /minority_report_json/);
      await refused(tampered(a, (c) => void ((c["instanceSettings"] as Row)["organization_json"] = "[]")), /organization_json/);
    });
    it("takes an archive whose rows are in no order: restore sorts what the keys need", async () => {
      const shuffled = tampered(a, (c) => void ["proposals", "proposalRevisions", "statusEvents", "comments"].forEach((k) => rowsOf(c, k).reverse()));
      const before = await snapshot();
      expect((await restore(shuffled)).status).toBe(201);
      expect(JSON.stringify({ ...(await snapshot()), revision: 0 })).toBe(JSON.stringify({ ...before, revision: 0 }));
    });
    it.each([
      ["a later event", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["reconsiders_event_id"] = 2)],
      ["an event of another proposal", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A.a1" })["reconsiders_event_id"] = 1)],
    ])("must not reconsider %s", async (_, change) => {
      await refused(tampered(a, change), /reconsiders_event_id/);
    });
    it.each([
      ["an id no route accepts", (c: Archive) => void (find(c, "proposals", { id: "A" })["id"] = "bad id!"), /not an id/],
      ["number 0", (c: Archive) => void (find(c, "proposals", { id: "A" })["number"] = 0), /no route can reach/],
      ["a number past ten digits", (c: Archive) => void (find(c, "proposals", { id: "A" })["number"] = 10_000_000_000), /no route can reach/],
      ["a state its events do not give", (c: Archive) => void (find(c, "proposals", { id: "A" })["state"] = "withdrawn"), /#1: state withdrawn would read as open/],
      ["an author name the roster refuses", (c: Archive) => void (find(c, "comments", { proposal_id: "A" })["author_name"] = "<b>x</b>"), /comments.*author_name/],
      ["a recorder name the roster refuses", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["recorder_name"] = "a\nb"), /recorder_name/],
      ["a comment over a database row", (c: Archive) => void (find(c, "comments", { proposal_id: "A" })["body"] = "x".repeat(2_100_000)), /over 2 MB/],
      ["a data_version past exact arithmetic", (c: Archive) => void ((c["instanceSettings"] as Row)["data_version"] = 2 ** 53 - 1), /data_version/],
      ["a set whose documents are not the config's", (c: Archive) => ((c["documents"] = []), (c["baseTexts"] = [])), /listed by the set's config and missing/],
    ])("must also hold together: %s", async (_, change, why) => {
      await refused(tampered(a, change), why);
    });
    it("is refused as an amendment more than ten deep", async () => {
      const chain = tampered(a, (c) => {
        const base = find(c, "proposals", { id: "A.a1" });
        const rev = find(c, "proposalRevisions", { proposal_id: "A.a1" });
        for (let n = 1; n <= 11; n++) {
          const id = `X${n}`;
          rowsOf(c, "proposals").push({ ...base, id, number: 10 + n, parent_id: n === 1 ? "A.a1" : `X${n - 1}`, status_id: "pending", lock_state: "draft", current_rev: 1 });
          rowsOf(c, "proposalRevisions").push({ ...rev, proposal_id: id });
        }
      });
      await refused(chain, /more than 10 deep/);
    });
    it("cuts what it echoes of the archive, so a huge id makes no huge refusal", async () => {
      const res = await restore(tampered(a, (c) => void (find(c, "proposals", { id: "A" })["id"] = "A".repeat(1_000_000))));
      expect(res.status).toBe(400);
      expect((await res.text()).length).toBeLessThan(40_000);
    });
    it("takes no body over 10 MB (413)", async () => {
      expect((await restore({ ...a, format: "x".repeat(10_100_000) })).status).toBe(413);
    });

    it.each([
      ["a proposer name the roster refuses", (c: Archive) => void (find(c, "proposals", { id: "A" })["proposer_name"] = "<i>"), /proposer_name/],
      ["an editor name the roster refuses", (c: Archive) => void (find(c, "proposalRevisions", { proposal_id: "A" })["editor_name"] = "<i>"), /editor_name/],
      ["an edition publisher the roster refuses", (c: Archive) => void (rowsOf(c, "editions")[0]!["published_by_name"] = "<i>"), /published_by_name/],
      ["a document the set's config does not list", (c: Archive) => (rowsOf(c, "documents").push({ ...find(c, "documents", { id: "bylaws" }), id: "extra" }), rowsOf(c, "baseTexts").push({ ...find(c, "baseTexts", { sha: find(c, "documents", { id: "bylaws" })["sha"] }), doc_id: "extra" })), /extra is not listed by the set's config/],
    ])("must also hold together: %s", async (_, change, why) => {
      await refused(tampered(a, change), why);
    });
    it("refuses a document over a million bytes, even with its own hash", async () => {
      const text = `# Mini Bylaws\n\n${"a".repeat(1_000_001)}\n`;
      const hash = await sha(text);
      await refused(tampered(a, (c) => ((find(c, "documents", { id: "bylaws" })["text"] = text), (find(c, "documents", { id: "bylaws" })["sha"] = hash), rowsOf(c, "baseTexts").push({ set_id: "mini", doc_id: "bylaws", sha: hash, text }))), /longer than 1000000 bytes/);
    });
    it("refuses a document holding a text-direction control, even with its own hash", async () => {
      const text = "# Mini Bylaws\n\nFee: $50\u202E05$\n";
      const hash = await sha(text);
      await refused(tampered(a, (c) => ((find(c, "documents", { id: "bylaws" })["text"] = text), (find(c, "documents", { id: "bylaws" })["sha"] = hash), rowsOf(c, "baseTexts").push({ set_id: "mini", doc_id: "bylaws", sha: hash, text }))), /text-direction control or a tag character/);
    });
    describe("agreed wording and consensus", () => {
      /** A (under consideration on revision 1) gets agreed wording as revision 2, event 3. */
      const agreed = (c: Archive) => {
        const rev = find(c, "proposalRevisions", { proposal_id: "A" });
        rowsOf(c, "proposalRevisions").push({ ...rev, rev: 2, reason: "agree" });
        find(c, "proposals", { id: "A" })["current_rev"] = 2;
        const consider = find(c, "statusEvents", { proposal_id: "A" });
        rowsOf(c, "statusEvents").push({ ...consider, id: 3, event_kind: "agree", bound_rev: 2, from_rev: 1, note: "Agreed in the meeting" });
      };
      it("round-trips an agreed wording and a decision by consensus", async () => {
        const archive = tampered(a, (c) => {
          agreed(c);
          Object.assign(find(c, "statusEvents", { proposal_id: "A.a1" }), { tally_json: null, consensus: 1 });
        });
        expect((await restore(archive)).status).toBe(201);
        const [p] = (await snapshot()).sets[0]!.proposals;
        expect(p?.considerationHistory.map((e) => [e.action, e.boundRev, e.fromRev])).toEqual([["begin", 1, undefined], ["agree", 2, 1]]);
        expect((await snapshot()).sets[0]!.proposals[1]?.statusHistory[0]?.consensus).toBe(true);
      });
      it.each([
        ["agreed wording that names no replaced revision", (c: Archive) => (agreed(c), void (find(c, "statusEvents", { id: 3 })["from_rev"] = null)), /from_rev belongs to agreed wording/],
        ["a from_rev that is no revision of the proposal", (c: Archive) => (agreed(c), void (find(c, "statusEvents", { id: 3 })["from_rev"] = 7)), /from_rev 7/],
        ["a from_rev that is another proposal's revision", (c: Archive) => (rowsOf(c, "proposalRevisions").push({ ...find(c, "proposalRevisions", { proposal_id: "A.a1" }), rev: 2 }), (find(c, "proposals", { id: "A.a1" })["current_rev"] = 2), rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { proposal_id: "A" }), id: 3, event_kind: "agree", bound_rev: 1, from_rev: 2 })), /from_rev 2 is no revision/],
        ["a from_rev below the revision the proposal was filed at", (c: Archive) => (agreed(c), void (find(c, "proposals", { id: "A" })["filed_rev"] = 2)), /from_rev 1/],
        ["a from_rev on an event that is not agreed wording", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["from_rev"] = 1), /from_rev belongs to agreed wording/],
        ["agreed wording that is not a later revision", (c: Archive) => (agreed(c), void Object.assign(find(c, "statusEvents", { id: 3 }), { bound_rev: 1 })), /names a later revision/],
        ["agreed wording that carries a tally", (c: Archive) => (agreed(c), void (find(c, "statusEvents", { id: 3 })["tally_json"] = '{"yes":1,"no":0,"abstain":0}')), /carries no vote/],
        ["a consensus with a tally", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A.a1" })["consensus"] = 1), /consensus belongs to a decision/],
        ["a consensus that reconsiders a decision", (c: Archive) => (Object.assign(find(c, "statusEvents", { proposal_id: "A.a1" }), { tally_json: null, consensus: 1 }), rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { proposal_id: "A.a1" }), id: 3, reconsiders_event_id: 2 })), /consensus belongs to a decision/],
        ["agreed wording that reconsiders a decision", (c: Archive) => (agreed(c), void (find(c, "statusEvents", { id: 3 })["reconsiders_event_id"] = 2)), /carries no vote/],
        ["a consensus on a consideration", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["consensus"] = 1), /consensus belongs to a decision/],
      ])("is refused with %s", async (_, change, why) => {
        await refused(tampered(a, change), why);
      });
    });
    describe("a reconsideration", () => {
      /** Event 3 reconsiders the decision (event 2) on A.a1, which reopens it under consideration. */
      const reconsidered = (c: Archive) => {
        const decided = find(c, "statusEvents", { proposal_id: "A.a1" });
        rowsOf(c, "statusEvents").push({ ...decided, id: 3, reconsiders_event_id: 2, tally_json: null, bound_rev: 1 });
        Object.assign(find(c, "proposals", { id: "A.a1" }), { status_id: "pending", lock_state: "considering" });
      };
      it("is taken, and restored in id order whatever the order of the rows", async () => {
        expect((await restore(tampered(a, (c) => (reconsidered(c), rowsOf(c, "statusEvents").reverse())))).status).toBe(201);
        expect(await count("status_events")).toBe(3);
      });
      it("must name an earlier event: one that comes later is refused", async () => {
        await refused(tampered(a, (c) => (reconsidered(c), Object.assign(find(c, "statusEvents", { id: 2 }), { reconsiders_event_id: 3 }), Object.assign(find(c, "statusEvents", { id: 3 }), { reconsiders_event_id: null }))), /reconsiders_event_id 3 is no earlier event/);
      });
    });

    describe("a placement or a correction", () => {
      /** Event 3 is A's recommendation (9–2–1, revision 1), after its consideration (event 1). Placements and corrections name it, or something else. */
      const decided = (c: Archive) => {
        rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 2 }), id: 3, proposal_id: "A", status_id: "recommended", tally_json: '{"yes":9,"no":2,"abstain":1}' });
        Object.assign(find(c, "proposals", { id: "A" }), { status_id: "recommended", lock_state: "decided" });
      };
      const placement = (over: Row = {}) => (c: Archive) => void rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 3 }), id: 4, event_kind: "placement", target_event_id: 3, placement: "cut", carried: 1, question: "Remove from the report?", tally_json: '{"yes":7,"no":2,"abstain":0}', ...over });
      const correction = (over: Row = {}) => (c: Archive) => void rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 3 }), id: 5, event_kind: "correction", target_event_id: 3, bound_rev: null, note: "Miscopied from the minutes", ballot: "Minutes p. 2", tally_json: '{"yes":8,"no":3,"abstain":1}', ...over });
      it("round-trips a placement and a correction of it and of the decision", async () => {
        const archive = tampered(a, (c) => (decided(c), placement()(c), correction()(c), correction({ id: 6, target_event_id: 4, tally_json: '{"yes":6,"no":3,"abstain":0}' })(c)));
        expect((await restore(archive)).status).toBe(201);
        expect(rowsOf(await exported(), "statusEvents")).toEqual(rowsOf(archive, "statusEvents"));
      });
      it("restores an edition that froze a placement vote and a corrected count", async () => {
        const frozen = { ...frozenV2(), package: ["A"], composite: { included: false, reason: "None" }, proposals: [{
          id: "A", title: "T", number: 1, author: "Pat Member", cycle: "2027", status: "recommended", revision: 1, body: [], edits: {}, blanks: {}, passages: [], placement: "reserve",
          statusHistory: [{ id: "3", status: "recommended", tally: { yes: 9, no: 2, abstain: 1 }, corrections: [{ id: "5", tally: { yes: 8, no: 3, abstain: 1 }, reason: "Miscopied", source: "Minutes", by: "Chris Chair", date: "2026-11-17", recordedAt: "2026-11-17T00:00:00Z" }] }],
          considerationHistory: [], placementHistory: [{ id: "4", decision: "3", question: "Q?", placement: "reserve", carried: true, boundRev: 1, by: "Chris Chair", tally: { yes: 7, no: 2, abstain: 0 } }],
        }] };
        await addEdition(t.db, { set: "mini", slug: "draft-2", frozen });
        const archive = await exported();
        expect((await restore(archive)).status).toBe(201);
        expect(rowsOf(await exported(), "editions")).toEqual(rowsOf(archive, "editions"));
      });
      it("refuses an edition whose base text does not match its hash, and one in another format", async () => {
        await addEdition(t.db, { set: "mini", slug: "draft-2", frozen: { ...frozenV2(), package: [], composite: { included: false, reason: "None" }, proposals: [] } });
        const archive = await exported();
        const edit = (change: (frozen: Record<string, any>) => void) => tampered(archive, (c) => {
          const row = find(c, "editions", { slug: "draft-2" });
          const frozen = JSON.parse(String(row["snapshot_json"]));
          change(frozen);
          row["snapshot_json"] = JSON.stringify(frozen);
        });
        for (const change of [(f: Record<string, any>) => { f["baseTexts"][Object.keys(f["baseTexts"])[0]!] = "changed"; }, (f: Record<string, any>) => { f["v"] = 1; }, (f: Record<string, any>) => { f["v"] = 3; }]) {
          await refused(edit(change), /snapshot_json is not a frozen edition the reader can open/);
        }
      });
      it.each([
        ["a correction that names a later event", (c: Archive) => (decided(c), correction({ id: 4, target_event_id: 5 })(c), placement({ id: 5 })(c)), /target_event_id 5 is no earlier event of the proposal/],
        ["a correction that names another proposal's event", (c: Archive) => (decided(c), correction({ proposal_id: "A.a1", status_id: "adopted" })(c)), /target_event_id 3 is no earlier event of the proposal/],
        ["a correction that names a consent-only decision", (c: Archive) => (decided(c), Object.assign(find(c, "statusEvents", { id: 3 }), { tally_json: null, without_objection: 1 }), correction()(c)), /correction corrects a recorded count/],
        ["a correction with no source", (c: Archive) => (decided(c), correction({ ballot: null })(c)), /correction carries a reason, a source and a count/],
        ["a correction with a roll and no tally", (c: Archive) => (decided(c), correction({ tally_json: null, roll_json: '[{"member":"Pat Member","vote":"yes"}]' })(c)), /correction carries a reason, a source and a count/],
        ["a correction whose tally is not its roll's count", (c: Archive) => (decided(c), correction({ roll_json: '[{"member":"Pat Member","vote":"yes"}]' })(c)), /tally is not its roll's count/],
        ["a placement that names itself", (c: Archive) => (decided(c), placement({ target_event_id: 4 })(c)), /target_event_id 4 is no earlier event/],
        ["a placement that targets a reconsideration row", (c: Archive) => (decided(c), rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 3 }), id: 4, reconsiders_event_id: 3, tally_json: null }), Object.assign(find(c, "proposals", { id: "A" }), { status_id: "discussing", lock_state: "considering" }), placement({ id: 5, target_event_id: 4 })(c)), /placement targets a decision/],
        ["a placement on a status that is not a decision", (c: Archive) => (rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 2 }), id: 3, proposal_id: "A", status_id: "discussing", bound_rev: null, tally_json: null }), placement()(c)), /placement targets a decision/],
        ["a placement on an amendment", (c: Archive) => void rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 2 }), id: 3, event_kind: "placement", target_event_id: 2, placement: "cut", carried: 1, question: "Remove it?" }), /placement belongs to a proposal, not an amendment/],
        ["a placement with no manner", (c: Archive) => (decided(c), placement({ tally_json: null })(c)), /placement states its question, placement and outcome/],
        ["a placement with no question", (c: Archive) => (decided(c), placement({ question: " " })(c)), /placement states its question, placement and outcome/],
        ["a placement bound to other wording than its decision", (c: Archive) => {
          decided(c);
          rowsOf(c, "proposalRevisions").push({ ...find(c, "proposalRevisions", { proposal_id: "A" }), rev: 2, reason: "agree" });
          find(c, "proposals", { id: "A" })["current_rev"] = 2;
          placement({ bound_rev: 2 })(c);
        }, /placement is bound to the decided wording/],
        ["a target on an event that is neither", (c: Archive) => void (find(c, "statusEvents", { id: 2 })["target_event_id"] = 1), /target_event_id belongs to a placement or a correction/],
      ])("is refused with %s", async (_, change, why) => {
        await refused(tampered(a, change), why);
      });
    });

    describe("a report rationale (#65)", () => {
      /** Event 3 is A's recommendation on revision 1; rationale 1 was accepted for it, 2 corrects it and is pending, 3 was left stale by a later acceptance. */
      const decided = (c: Archive) => {
        rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 2 }), id: 3, proposal_id: "A", status_id: "recommended", tally_json: '{"yes":9,"no":2,"abstain":1}' });
        Object.assign(find(c, "proposals", { id: "A" }), { status_id: "recommended", lock_state: "decided" });
      };
      const PRINT = "a".repeat(64);
      const row = (over: Row = {}): Row => ({ id: 1, set_id: "mini", proposal_id: "A", decision_id: 3, bound_rev: 1, heading: "Justification", text: "Accepted words.", submitter_fingerprint: PRINT, submitter_name: "Pat Member", submitted_at: "2026-11-18T00:00:00Z", previous_accepted_id: null, acceptor_fingerprint: "c".repeat(64), acceptor_name: "Chris Chair", accepted_at: "2026-11-19T00:00:00Z", ...over });
      const history = (c: Archive) => {
        decided(c);
        rowsOf(c, "reportRationales").push(row(), row({ id: 2, text: "PRIVATE pending correction.", previous_accepted_id: 1, acceptor_fingerprint: null, acceptor_name: null, accepted_at: null }), row({ id: 3, text: "Stale draft.", acceptor_fingerprint: null, acceptor_name: null, accepted_at: null }));
      };
      it("round-trips pending, accepted and stale history through the admin archive, and only the accepted text reaches the snapshot", async () => {
        const archive = tampered(a, history);
        expect((await restore(archive)).status).toBe(201);
        expect(rowsOf(await exported(), "reportRationales")).toEqual(rowsOf(archive, "reportRationales"));
        const text = JSON.stringify(await snapshot());
        expect(text).toContain("Accepted words.");
        expect(text).not.toContain("PRIVATE");
        expect(text).not.toContain(PRINT);
      });
      it("is not offered by the paged export either when two acceptances replace the same one", async () => {
        expect((await restore(tampered(a, history))).status).toBe(201);
        await t.db.prepare("UPDATE report_rationales SET acceptor_fingerprint = ?, acceptor_name = 'Chris Chair', accepted_at = 'n' WHERE id = 3").bind("c".repeat(64)).run();
        const download = await openBackupDownload(new AbortController().signal, (input, init) => call(String(input), JSON.parse(String(init?.body)), ROOT));
        await expect(download.verify()).rejects.toMatchObject({ refusal: { problems: [expect.stringContaining("already replaces")] } });
      });
      it.each([
        ["a rationale on an amendment", (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { proposal_id: "A.a1" })), /reportRationales\[0\]: belongs to no top-level filed proposal/],
        ["a rationale for another proposal's decision", (c: Archive) => {
          history(c);
          rowsOf(c, "proposals").push({ ...find(c, "proposals", { id: "A" }), id: "B", number: 9 });
          rowsOf(c, "proposalRevisions").push({ ...find(c, "proposalRevisions", { proposal_id: "A" }), proposal_id: "B" });
          rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 3 }), id: 4, proposal_id: "B" });
          Object.assign(find(c, "reportRationales", { id: 1 }), { decision_id: 4 });
        }, /reportRationales\[0\]: decision_id 4 is no decision of the proposal/],
        ["two acceptances that replace the same one", (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 3 }), { acceptor_fingerprint: "c".repeat(64), acceptor_name: "Chris Chair", accepted_at: "2026-11-20T00:00:00Z" })), /reportRationales\[2\]: another acceptance already replaces the same one/],
        ["a rationale bound to other wording than its decision", (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { bound_rev: 2 })), /bound_rev 2 is not the revision its decision voted/],
        ["a rationale on a status that is not a decision", (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { decision_id: 1 })), /decision_id 1 is no decision of the proposal/],
        ["a correction of something not accepted", (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 2 }), { previous_accepted_id: 3 })), /previous_accepted_id 3 is no earlier acceptance/],
        ["an acceptance with no time", (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { accepted_at: null })), /acceptor and acceptance time go together/],
        ["blank text", (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { text: " " })), /text is blank or too long/],
        ["an unsafe submitter name", (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { submitter_name: "<b>x</b>" })), /submitter_name is not a name/],
      ])("is refused with %s, atomically", async (_, change, why) => {
        await refused(tampered(a, change), why);
      });
    });

    it("is refused whole when the database finds a rule the checks did not: nothing is written, and the old data stays", async () => {
      // A state the schema's CHECK rejects and the in-memory checks do not look at.
      await refused(tampered(a, (c) => void (find(c, "proposalRevisions", { proposal_id: "A" })["reason"] = "vanished")), /schema/);
      expect(await count("proposals")).toBe(3);
    });

    it("counts every problem it finds, so the admin fixes them in one pass", async () => {
      const res = await restore(tampered(a, (c) => ((find(c, "proposals", { id: "A" })["status_id"] = "adopted"), (find(c, "documents", { id: "bylaws" })["text"] = TEXT))));
      expect(res.status).toBe(400);
      expect(await listed(res)).toMatch(/documents[\s\S]*#1|#1[\s\S]*documents/);
    });
  });

  describe("a request that loses a race", () => {
    it("with the Access settings, a refused restore lets the lease go and leaves no marker (#77)", async () => {
      await build();
      const archive = await exported();
      const raced = afterBatch(t.db, 2, () => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
      const access = { access: () => ({ read: async () => [], write: async () => undefined }) };
      expect((await restore(archive, ROOT, deps({ db: raced, ...access }))).status).toBe(403);
      expect(await t.db.prepare("SELECT lease_holder, drift_step FROM sign_in_state").first()).toEqual({ lease_holder: null, drift_step: null });
    });

    it("an admin demoted after the checks is refused (403) and nothing is written", async () => {
      await build();
      const archive = await exported();
      const before = await dump();
      const raced = afterBatch(t.db, 2, () => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
      expect((await restore(archive, ROOT, deps({ db: raced }))).status).toBe(403);
      await t.db.prepare("UPDATE members SET admin = 1 WHERE name = 'Ruth Root'").run();
      expect(await dump()).toEqual(before);
    });

    it("a write landing after the checks is a conflict (409), and the write survives", async () => {
      await build();
      const archive = await exported();
      const late = () => call("/api/comment", { set: "mini", number: 1, body: "written while the restore ran" }, PAT);
      const res = await restore(archive, ROOT, deps({ db: afterBatch(t.db, 2, late) }));
      expect(res.status).toBe(409);
      expect((await t.db.prepare("SELECT body FROM comments ORDER BY id DESC LIMIT 1").first<{ body: string }>())!.body).toBe("written while the restore ran");
      expect(await count("comments")).toBe(2);
    });
  });
});

describe("member ids in a backup", () => {
  it("round-trips: the ids come back as they were, and a person added afterwards never takes one a removed person held", async () => {
    await build();
    const before = rowsOf(await exported(), "members").map((m) => [m["id"], m["name"]]);
    expect(before.length).toBe(3);
    expect(new Set(before.map(([id]) => id)).size).toBe(3);
    const a = await exported();
    expect((await restore(a)).status).toBe(201);
    expect(rowsOf(await exported(), "members").map((m) => [m["id"], m["name"]])).toEqual(before);
    await addMember(t.db, { fingerprint: await fingerprint("new@example.org", KEY), name: "Nina New" });
    const top = Math.max(...before.map(([id]) => id as number));
    expect((await t.db.prepare("SELECT id FROM members WHERE name = 'Nina New'").first<{ id: number }>())!.id).toBeGreaterThan(top);
  });

  it("is a restore of ids chosen by the archive, so a later person is still given a higher one", async () => {
    await build();
    const a = tampered(await exported(), (c) => void (find(c, "members", { name: "Pat Member" })["id"] = 500));
    expect((await restore(a)).status).toBe(201);
    await addMember(t.db, { fingerprint: await fingerprint("new@example.org", KEY), name: "Nina New" });
    expect((await t.db.prepare("SELECT id FROM members WHERE name = 'Nina New'").first<{ id: number }>())!.id).toBeGreaterThan(500);
  });
});
