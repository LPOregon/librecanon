// The paged export and the staged restore (SPEC §7, Portable backups): admin only, complete, validated over private staging, atomic.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { fingerprint } from "../core/members";
import { sha256Hex as sha } from "../core/hash";
import { restoreBackup } from "../core/backupTransfer";
import { TABLES, filled } from "./backup";
import { addComment, addMember } from "./seedD1";
import { KEY, NOW, afterBatch, json } from "./testkit";
import { readDrift } from "./signInState";
import {
  Archive,
  build,
  builtArchive,
  call,
  CHAIR,
  count,
  deps,
  dump,
  exported,
  find,
  folder,
  importSet,
  listed,
  PAT,
  read,
  restore,
  ROOT,
  Row,
  Rows,
  rowsOf,
  seed,
  snapshot,
  t,
  tampered,
  version,
} from "./backupKit";

describe("the archive's columns", () => {
  it("are every column of every table, so a column added to the schema cannot be left out of a backup", async () => {
    const columns = async (table: string) =>
      (await t.db.prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid").bind(table).all<{ name: string }>()).results.map(
        (c) => c.name,
      );
    for (const { sql, cols } of Object.values(TABLES)) expect(Object.keys(cols).sort(), sql).toEqual((await columns(sql)).sort());
    expect((await columns("instance_settings")).filter((c) => c !== "id").sort()).toEqual(
      Object.keys((await exported())["instanceSettings"] as object).sort(),
    );
  });
});

describe("export", () => {
  it("keeps a proposal's assignment to a new author, and restores it", async () => {
    await build();
    await t.db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_name, recorded_date, note, created_at) SELECT 'mini', id, status_id, 'assigned', 'Chris Chair', '2026-11-17', 'From Pat Member to Lee Member', '2026-11-17T00:00:00Z' FROM proposals WHERE id = 'A'",
      )
      .run();
    const [archive, before] = [await exported(), await dump()];
    expect((await restore(archive)).status).toBe(201);
    const after = await dump();
    // A restore raises data_version and adds itself to the log.
    expect({ ...after, instanceSettings: 0, auditLog: 0 }).toEqual({ ...before, instanceSettings: 0, auditLog: 0 });
    expect(await t.db.prepare("SELECT note FROM status_events WHERE event_kind = 'assigned'").all()).toMatchObject({
      results: [{ note: "From Pat Member to Lee Member" }],
    });
  });

  it("refuses to download a decision missing its history and restores an explicitly confirmed unbound decision", async () => {
    await build();
    await t.db.prepare("DELETE FROM status_events WHERE proposal_id = 'A.a1'").run();
    await expect(exported()).rejects.toMatchObject({ refusal: { problems: [expect.stringContaining("history")] } });

    await t.db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_name, recorded_date, created_at) VALUES ('mini', 'A.a1', 'adopted', 'status', 'Chris Chair', '2026-11-17', '2026-11-17T00:00:00Z')",
      )
      .run();
    const archive = await exported();
    expect(find(archive, "statusEvents", { proposal_id: "A.a1" })["bound_rev"]).toBeNull();
    expect((await restore(archive)).status).toBe(201);
  });

  it("is the whole instance", async () => {
    await build();
    const a = await exported();
    expect(Object.keys(a).sort()).toEqual([
      "auditLog",
      "baseTexts",
      "comments",
      "documents",
      "editions",
      "exportedAt",
      "format",
      "instanceSettings",
      "memberRoles",
      "members",
      "minorityReports",
      "minoritySigners",
      "passageIdeas",
      "passageSuggestions",
      "proposalRevisions",
      "proposals",
      "reportRationales",
      "sets",
      "statusEvents",
      "v",
    ]);
    expect(a["format"]).toBe("librecanon-backup");
    expect(a["exportedAt"]).toBe(NOW);
    expect(rowsOf(a, "proposals").map((p) => p["id"])).toEqual(["A", "A.a1", "D"]);
    expect(rowsOf(a, "baseTexts")).toHaveLength(2); // the old text stays, so the proposals can be rebased after a restore
    expect(rowsOf(a, "statusEvents")).toHaveLength(2);
    expect(find(a, "comments", { proposal_id: "A" })["quote"]).toBe("One.\nTwo.");
    expect(rowsOf(a, "minorityReports")).toEqual([
      {
        set_id: "mini",
        proposal_id: "D",
        for_id: "A",
        declarer_fingerprint: await fingerprint(PAT, KEY),
        declarer_name: "Pat Member",
        created_at: "2026-11-17T00:00:00Z",
      },
    ]);
    expect(rowsOf(a, "minoritySigners")).toEqual([
      {
        set_id: "mini",
        proposal_id: "D",
        fingerprint: await fingerprint(PAT, KEY),
        name: "Pat Member",
        note: "Except the proviso",
        created_at: "2026-11-17T00:00:00Z",
      },
    ]);
  });

  // Of somebody named by a name: v0.11.0 let the name itself be an address, and its backups keep one (the v0.11.0 tests below).
  it("holds fingerprints and never an email address", async () => {
    await build();
    const archive = await exported();
    for (const email of [ROOT, PAT, CHAIR]) expect(JSON.stringify(archive)).not.toContain(email);
    expect(rowsOf(archive, "members").map((m) => (m["fingerprint"] as string).length)).toEqual([64, 64, 64]);
  });

  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
    ["a sign-in that is not on the list", "stranger@example.org"],
  ])("refuses %s who is not an admin", async (_, as) => {
    await build();
    await expect(exported(as)).rejects.toMatchObject({ refusal: { status: 403 } });
  });

  it("refuses a download when the sign-in is gone", async () => {
    await build();
    await expect(exported(ROOT, deps({ verify: async () => Response.json({ error: "missing" }, { status: 401 }) }))).rejects.toMatchObject({
      refusal: { status: 401 },
    });
  });
});

// The staged restore takes a few round trips per archive, and many tests here restore more than one.
describe("restore", { timeout: 60_000 }, () => {
  it("restores a wording-only passage idea whose proposal exists only in the archive", async () => {
    await build();
    const archive = await exported();
    const idea = "11111111-1111-4111-8111-111111111111";
    const d = find(archive, "proposals", { id: "D" });
    const rev = find(archive, "proposalRevisions", { proposal_id: "D", rev: 1 });
    const base = (JSON.parse(rev["changes_json"] as string) as { baseSha: string }[])[0]!.baseSha;
    rowsOf(archive, "proposals").push({ ...d, id: "~" + idea, number: null, filed_rev: null, current_rev: 1 });
    rowsOf(archive, "proposalRevisions").push({ ...rev, proposal_id: "~" + idea, reason: "create" });
    rowsOf(archive, "passageIdeas").push({
      idea_id: idea,
      set_id: "mini",
      proposal_id: "~" + idea,
      doc_id: "bylaws",
      base_sha: base,
      start_line: 2,
      end_line: 3,
      question: "", // wording-only: the check reads the proposal's current revision, which must be the archive's
      quote: null,
      resolved_by: null,
      resolved_at: null,
    });
    await t.reset();
    await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
    const res = await restore(archive);
    expect([res.status, await res.text()]).toEqual([201, expect.any(String)]);
  });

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
    expect(after.sets[0]!.proposals.map((p) => [p.behind?.result, p.locked, p.status])).toEqual([
      ["rebased", true, "discussing"],
      ["rebased", true, "adopted"],
      ["rebased", false, "discussing"],
    ]);
    const again = await exported();
    expect({ ...again, exportedAt: 0, instanceSettings: 0, auditLog: 0 }).toEqual({
      ...archive,
      exportedAt: 0,
      instanceSettings: 0,
      auditLog: 0,
    });
    expect(again["auditLog"]).toEqual([...(archive["auditLog"] as object[]), expect.objectContaining({ action: "restore" })]);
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

  // Both were written by v0.11.0's own export (git archive v0.11.0), from a database its test kit filled by its routes and by SQL, and are never
  // made again (SPEC §15, Format versions). The small one is this kit's `build` plus what v0.11.0 stored and later releases refuse to write: a
  // member whose name is an email address, and an amendment filed as a competing version of its own proposal. The other is v0.11.0's own
  // fixtures/lived-in.sql with the admin below added. Neither has an admin log.
  const v011 = { small: "backup-v0.11.0.json", "lived-in": "backup-v0.11.0-lived-in.json.gz" };
  const restored = async (name: keyof typeof v011) => {
    const raw = readFileSync(fileURLToPath(new URL(`../../fixtures/${v011[name]}`, import.meta.url)));
    const old = JSON.parse((raw[0] === 0x1f ? gunzipSync(raw) : raw).toString("utf8")) as Archive;
    await t.reset();
    await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
    const later = deps({ now: () => "2027-01-15T09:00:00Z" });
    const res = await restore(old, ROOT, later);
    expect([res.status, await res.text()]).toEqual([201, expect.any(String)]);
    return { old, later };
  };

  it.each(["small", "lived-in"] as const)("takes a backup made by v0.11.0, every row and column as it was (%s)", async (name) => {
    const { old, later } = await restored(name);
    expect(Object.keys(old)).not.toContain("auditLog");
    const now = await exported(ROOT, later); // the export holds the live tables to the same checks
    // What the later columns hold is null: nothing is made up for them.
    const sorted = (rows: Rows) => rows.map((r) => JSON.stringify(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1)))).sort();
    for (const [table, rows] of Object.entries(old).filter(([, v]) => Array.isArray(v)) as [string, Rows][])
      expect(sorted(rowsOf(now, table)), table).toEqual(sorted(rows.map((r) => filled(r, TABLES[table]!.cols))));
    expect(now["auditLog"]).toEqual([expect.objectContaining({ action: "restore", detail: old["exportedAt"] })]);
  });

  it("lets somebody whose name is an email address, as v0.11.0 allowed, take part after the restore", async () => {
    const { old, later } = await restored("small");
    expect(rowsOf(old, "members").map((m) => m["name"])).toContain("pat@example.org");
    const said = await call("/api/comment", { set: "mini", number: 1, body: "Still here." }, PAT, later);
    expect([said.status, await said.text()]).toEqual([201, expect.any(String)]);
  });

  // The class: a write route that holds what is already stored to a rule made since, so that nobody can save the record they have.
  it.each(["small", "lived-in"] as const)("leaves every author able to save their open draft as it stands (%s)", async (name) => {
    const { old, later } = await restored(name);
    const people = new Set(
      rowsOf(old, "memberRoles").flatMap((r) =>
        r["role"] === "member" || r["role"] === "chair" ? [r["set_id"] + "/" + r["fingerprint"]] : [],
      ),
    );
    const declared = new Set(rowsOf(old, "minorityReports").map((r) => r["set_id"] + "/" + r["proposal_id"]));
    const drafts = rowsOf(old, "proposals").filter(
      (p) =>
        p["number"] !== null &&
        p["state"] === "open" &&
        p["lock_state"] === "draft" &&
        p["passed_first"] === null &&
        !declared.has(p["set_id"] + "/" + p["id"]) &&
        people.has(p["set_id"] + "/" + p["proposer_fingerprint"]),
    );
    expect(drafts.length).toBeGreaterThan(0);
    if (name === "small") expect(drafts.map((p) => p["parent_id"])).toContainEqual(expect.any(String));
    for (const p of drafts) {
      const r = find(old, "proposalRevisions", { set_id: p["set_id"], proposal_id: p["id"], rev: p["current_rev"] });
      const blanks = JSON.parse(String(r["blanks_json"])) as object;
      const res = await call(
        `/api/proposal/${p["number"]}/edit`,
        {
          set: p["set_id"],
          expectedRev: p["current_rev"],
          title: r["title"],
          sections: JSON.parse(String(r["sections_json"])),
          ...(Object.keys(blanks).length > 0 && { blanks }),
          alternatives: JSON.parse(String(r["alternatives_json"])),
          ...(r["condition_text"] !== null && { condition: r["condition_text"] }),
        },
        "author@example.org",
        { ...later, fingerprint: async () => String(p["proposer_fingerprint"]) },
      );
      expect([p["id"], res.status, await res.text()]).toEqual([p["id"], 201, expect.any(String)]);
    }
  });

  it("keeps the site's own time zone when the backup names none, and takes the backup's when it does", async () => {
    const zone = async (live: string, archived: string) => {
      const archive = tampered(await t.fixture(builtArchive), (c) => void ((c["instanceSettings"] as Row)["organization_json"] = archived));
      await t.db.prepare("UPDATE instance_settings SET organization_json = ? WHERE id = 1").bind(live).run();
      expect((await restore(archive)).status).toBe(201);
      return (await t.db.prepare("SELECT organization_json AS o FROM instance_settings").first<{ o: string }>())!.o;
    };
    const [la, utc] = ['"timeZone":"America/Los_Angeles"', '"timeZone":"Etc/UTC"'];
    expect(JSON.parse(await zone(`{"name":"Live",${la}}`, '{"name":"Mini"}'))).toEqual({ name: "Mini", timeZone: "America/Los_Angeles" });
    expect(await zone(`{${la}}`, `{"name":"Mini",${utc}}`)).toBe(`{"name":"Mini",${utc}}`);
    expect(await zone('{"name":"Live"}', "{}")).toBe("{}");
  });

  it.each(["larkspur-closed-2028", "lived-in"])("round trip of a database people worked in for a year (fixtures/%s.sql)", async (name) => {
    await t.reset();
    const rows = read(`fixtures/${name}.sql`).split("\n"); // one statement a line
    await t.db.batch(rows.filter((line) => line && !line.startsWith("--")).map((line) => t.db.prepare(line)));
    await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
    const before = await snapshot();
    // After both were worked in: a log row later than the backup's own day is refused.
    const later = deps({ now: () => "2027-01-15T09:00:00Z" });
    const archive = await exported(ROOT, later);
    await t.reset();
    await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
    const res = await restore(archive, ROOT, later);
    expect([res.status, await res.text()]).toEqual([201, expect.any(String)]);
    expect(JSON.stringify({ ...(await snapshot()), revision: 0 })).toBe(JSON.stringify({ ...before, revision: 0 }));
    const again = await exported(ROOT, later);
    // The order of rows is the database's own.
    const sorted = (a: object) =>
      Object.entries({ ...a, exportedAt: 0, instanceSettings: 0, auditLog: 0 }).map(([k, v]) => [
        k,
        Array.isArray(v) ? v.map((r) => JSON.stringify(r)).sort() : v,
      ]);
    expect(sorted(again)).toEqual(sorted(archive));
    const log = archive["auditLog"] as object[];
    if (name === "lived-in") expect(log.length).toBeGreaterThan(0);
    expect(again["auditLog"]).toEqual([...log, expect.objectContaining({ action: "restore" })]);
  });

  const staged = (archive: unknown) =>
    restoreBackup(new File([JSON.stringify(archive)], "backup.json"), false, new AbortController().signal, (input, init) =>
      call(String(input), JSON.parse(String(init?.body)), ROOT),
    );

  it("takes through staging what it takes whole, across a revision and a history longer than one step", async () => {
    await build();
    const archive = await exported();
    const base = String(find(archive, "documents", { id: "bylaws" })["sha"]);
    const texts = Array.from({ length: 150 }, (_, i) => "Wording " + i);
    find(archive, "proposalRevisions", { proposal_id: "A", rev: 1 })["changes_json"] = JSON.stringify(
      texts.map((text) => ({ docId: "bylaws", baseSha: base, text })),
    );
    const amendment = find(archive, "proposalRevisions", { proposal_id: "A.a1", rev: 1 });
    amendment["changes_json"] = JSON.stringify([{ docId: "bylaws", baseSha: await sha(texts.at(-1)!), text: "On top." }]);
    const events = rowsOf(archive, "statusEvents");
    const consider = find(archive, "statusEvents", { proposal_id: "A", event_kind: "consider" });
    const top = Math.max(...events.map((e) => Number(e["id"])));
    for (let i = 0; i < 140; i++)
      events.push({ ...consider, id: top + 1 + i, ...(i % 2 ? {} : { event_kind: "return_to_drafting", note: "Released" }) });
    const whole = await restore(archive);
    expect(whole.status === 201 ? "" : await listed(whole)).toBe("");
    expect(await staged(archive)).toMatchObject({ ok: true });
    const lock = tampered(archive, (c) => {
      find(c, "proposals", { id: "A" })["lock_state"] = "draft";
    });
    expect(await staged(lock)).toMatchObject({ ok: false, refusal: { problems: [expect.stringContaining("history")] } });
    amendment["changes_json"] = JSON.stringify([{ docId: "bylaws", baseSha: await sha("never written"), text: "On top." }]);
    expect(await staged(archive)).toMatchObject({ ok: false, refusal: { problems: [expect.stringContaining("baseSha")] } });
  });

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
    await t.db
      .prepare(
        'UPDATE instance_settings SET visibility = \'redacted\', easter_eggs = 0, organization_json = \'{"name":"Mini","timeZone":"America/Los_Angeles"}\', branding_json = \'{"title":"T"}\', minority_report_json = \'{"allowed":false,"minSigners":3}\'',
      )
      .run();
    const archive = await exported();
    await t.db
      .prepare("UPDATE instance_settings SET visibility = 'private', easter_eggs = 1, organization_json = '{}', branding_json = '{}'")
      .run();
    expect((await restore({ ...archive, confirmOpen: true })).status).toBe(201); // redacted over private opens the instance: it needs the word
    const row = (await t.db
      .prepare("SELECT visibility, easter_eggs, organization_json, branding_json, minority_report_json FROM instance_settings")
      .first())!;
    expect(row).toEqual({
      visibility: "redacted",
      easter_eggs: 0,
      organization_json: '{"name":"Mini","timeZone":"America/Los_Angeles"}',
      branding_json: '{"title":"T"}',
      minority_report_json: '{"allowed":false,"minSigners":3}',
    });
  });

  it("leaves machine review out of the archive, and a restore clears reviews and usage but keeps the review settings", async () => {
    await build();
    const print = "a".repeat(64);
    await t.db.batch([
      t.db
        .prepare(
          "UPDATE review_settings SET enabled = 1, confirmed_host = 'llm.example.com', model = 'gpt-test', instructions = 'Be brief.', mode = 'auto', hourly_limit = 30, person_hourly_limit = 3, window_start = ?, window_count = 4 WHERE id = 1",
        )
        .bind(NOW),
      t.db
        .prepare(
          "INSERT INTO reviews (set_id, number, state, run_id, model, revs_json, text, started_at, deadline_at, finished_at) VALUES ('mini', 1, 'done', 'r', 'gpt-test', '{}', 'No problems found.', ?, ?, ?)",
        )
        .bind(NOW, NOW, NOW),
      t.db.prepare("INSERT INTO review_usage (fingerprint, window_start, count) VALUES (?, ?, 2)").bind(print, NOW),
    ]);
    await t.db.prepare("INSERT INTO rankings SELECT id, lower(hex(zeroblob(32))), '[]','[]','now' FROM sets").run();
    await t.db.prepare("INSERT INTO meeting_now SELECT set_id, min(id), 'now' FROM proposals GROUP BY set_id").run();
    const archive = await exported();
    expect(archive).not.toHaveProperty("rankings");
    expect(archive).not.toHaveProperty("meeting_now");
    expect(Object.keys(archive).filter((k) => /review|usage/i.test(k))).toEqual([]);
    expect(JSON.stringify(archive)).not.toContain("No problems found.");
    const settings = await t.db.prepare("SELECT * FROM review_settings").first();
    expect((await restore(archive)).status).toBe(201);
    expect(await count("rankings")).toBe(0);
    expect(await count("meeting_now")).toBe(0);
    expect(await count("reviews")).toBe(0);
    expect(await count("review_usage")).toBe(0);
    expect(await t.db.prepare("SELECT * FROM review_settings").first()).toEqual(settings);
    // Restoring a private archive over an open instance turns review off and clears the confirmed host.
    await t.db.prepare("UPDATE instance_settings SET visibility = 'public'").run();
    expect((await restore(archive)).status).toBe(201);
    expect(await t.db.prepare("SELECT enabled, confirmed_host, model FROM review_settings").first()).toEqual({
      enabled: 0,
      confirmed_host: null,
      model: "gpt-test",
    });
  });

  it("leaves the update machinery's tables out of the archive, and a restore leaves both untouched", async () => {
    await build();
    await t.db.batch([
      t.db.prepare("INSERT INTO schema_steps (id, applied_at) VALUES ('base-0123456789abcdef', ?), ('0001-add-column', ?)").bind(NOW, NOW),
      t.db.prepare("INSERT INTO update_status (id, notice, version, at) VALUES (1, 'failing', 'v1.2.0', ?)").bind(NOW),
    ]);
    const archive = await exported();
    expect(Object.keys(archive).filter((k) => /step|update/i.test(k))).toEqual([]);
    const before = {
      steps: (await t.db.prepare("SELECT * FROM schema_steps ORDER BY id").all()).results,
      status: await t.db.prepare("SELECT * FROM update_status").first(),
    };
    expect((await restore(archive)).status).toBe(201);
    expect({
      steps: (await t.db.prepare("SELECT * FROM schema_steps ORDER BY id").all()).results,
      status: await t.db.prepare("SELECT * FROM update_status").first(),
    }).toEqual(before);
    expect(before.steps).toHaveLength(2);
  });

  it("leaves the sign-in list's state out of the archive, and a restore marks the list as possibly out of step", async () => {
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
    await t.db
      .prepare(
        "UPDATE sign_in_state SET lease_holder = 'tidy', lease_until = '2999-01-01T00:00:00.000Z', drift_step = NULL, drift_since = NULL WHERE id = 1",
      )
      .run();
    const version = await t.db.prepare("SELECT data_version FROM instance_settings").first();
    // The app waits ten seconds between its asks while the check runs: skip the waiting, keep the asking.
    const realTimeout = globalThis.setTimeout;
    const quick = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) =>
        realTimeout(fn, ms === 10_000 ? 0 : ms, ...rest)) as typeof setTimeout);
    const busy = await restore(archive, ROOT, withAccess).finally(() => quick.mockRestore());
    expect([busy.status, await busy.json()]).toEqual([409, { error: "sign-in-busy" }]);
    expect(await t.db.prepare("SELECT data_version FROM instance_settings").first()).toEqual(version);
    expect(await readDrift(t.db)).toBeNull();
    // Without the Access settings nothing touches the policy, so no lease is needed.
    expect((await restore(archive)).status).toBe(201);
  }, 60_000);

  describe("visibility in an archive", () => {
    const withVisibility = async (live: string, inArchive: string) => {
      await build();
      const archive = tampered(await exported(), (c) => void ((c["instanceSettings"] as Row)["visibility"] = inArchive));
      await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(live).run();
      return archive;
    };
    it.each([
      ["private", "public"],
      ["private", "redacted"],
      ["redacted", "public"],
    ])("opening it (%s to %s) needs confirmOpen, and without it changes nothing", async (live, inArchive) => {
      const archive = await withVisibility(live, inArchive);
      const before = await dump();
      const res = await restore(archive);
      expect([res.status, await json(res)]).toEqual([409, { error: "confirm-required" }]);
      expect(await dump()).toEqual(before);
      expect((await restore({ ...archive, confirmOpen: false })).status).toBe(409);
      expect((await restore({ ...archive, confirmOpen: true })).status).toBe(201);
      expect((await t.db.prepare("SELECT visibility FROM instance_settings").first<{ visibility: string }>())!.visibility).toBe(inArchive);
    });
    it.each([
      ["public", "private"],
      ["public", "redacted"],
      ["private", "private"],
    ])("closing it or leaving it (%s to %s) needs no confirmation", async (live, inArchive) => {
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

  describe("an archive that would lock the caller out", () => {
    it.each([
      ["has no such member", (a: Archive) => void (a["members"] = rowsOf(a, "members").filter((m) => m["name"] !== "Ruth Root"))],
      ["lists the caller without the admin flag", (a: Archive) => void (find(a, "members", { name: "Ruth Root" })["admin"] = 0)],
    ])("is refused (409) when it %s, and changes nothing", async (_, change) => {
      await build();
      const a = await exported();
      // The roles of the removed member would be left pointing at nobody: take them out so the refusal is the self-lockout, not a dangling key.
      const archive = tampered(
        a,
        (c) => (
          change(c),
          (c["memberRoles"] = rowsOf(c, "memberRoles").filter((r) =>
            (c["members"] as Rows).some((m) => m["fingerprint"] === r["fingerprint"]),
          ))
        ),
      );
      const before = await dump();
      const res = await restore(archive);
      expect(res.status).toBe(409);
      expect(await json(res)).toMatchObject({ error: "no-admin-in-archive" });
      expect(await dump()).toEqual(before);
    });
  });

  describe("a request that loses a race", () => {
    it("with the Access settings, a refused restore lets the lease go and leaves no marker", async () => {
      await build();
      const archive = await exported();
      const raced = afterBatch(t.db, 2, () => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
      const access = { access: () => ({ read: async () => [], write: async () => undefined }) };
      expect((await restore(archive, ROOT, deps({ db: raced, ...access }))).status).toBe(403);
      expect(await t.db.prepare("SELECT lease_holder, drift_step FROM sign_in_state").first()).toEqual({
        lease_holder: null,
        drift_step: null,
      });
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
