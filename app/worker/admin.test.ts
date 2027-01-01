// POST /api/admin/import-set and POST /api/admin/seed (SPEC §7, §12, §15): admin-only, atomic, and the same proposals as the golden fixtures.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Edit } from "../core/merge/difflib";
import { fingerprint } from "../core/members";
import { sha256Hex as sha } from "../core/hash";
import { assembleSnapshot } from "./snapshot";
import { buildFileText, effectiveText, newBaseText } from "../core/edit/draft";
import { splitlines } from "../core/merge/merge";
import { addMember, addSet } from "./seedD1";
import { KEY, ORIGIN, afterBatch, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";
import { handleWrite } from "./write";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(async () => {
  await t.reset();
  for (const [email, name, admin] of [
    [ROOT, "Ruth Root", true],
    [PAT, "Pat Member", false],
    [CHAIR, "Chris Chair", false],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, admin });
});
/** Chris holds the chair of `mini`: a chair is not an admin. */
const makeChair = async () =>
  void (await t.db
    .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'mini', 'chair')")
    .bind(await fingerprint(CHAIR, KEY))
    .run());
const { call, deps } = writeKit(() => t.db);

const ROOT = "root@example.org";
const PAT = "pat@example.org";
const CHAIR = "chair@example.org";
const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

/** The upload for a set folder under texts/: its config.yml as text and each document it lists. */
const files = (dir: string, doc: Record<string, string> = {}) => {
  const config = read(`texts/${dir}/config.yml`);
  const names = [...config.matchAll(/^\s+file:\s*(\S+)/gm)].map((m) => m[1]!);
  return { config, files: Object.fromEntries(names.map((n) => [n, doc[n] ?? read(`texts/${dir}/${n}`)])) };
};
const importSet = (body: Record<string, unknown>, as = ROOT) => call("/api/admin/import-set", body, as);
const seed = (text: string, as = ROOT, d = deps()) => call("/api/admin/seed", { seed: text }, as, d);
const afterReads = (action: () => Promise<unknown>) => afterBatch(t.db, 2, action);
/** The problems a refusal lists, one per line. */
const listed = async (res: Response) => ((await json(res))["problems"] as string[]).join("\n");
const one = async <T>(sql: string, ...v: unknown[]) =>
  (await t.db
    .prepare(sql)
    .bind(...v)
    .first<T>())!;
const count = async (table: string) => (await one<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).n;
const version = async () => (await one<{ v: number }>("SELECT data_version AS v FROM instance_settings")).v;

const MINI = `v: 2
id: mini
name: Mini Committee
short: MC
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: adopted, label: Adopted, applies_to: [amendment], decided: true, enables_fold: true, roles: [chair] }
template:
  - { heading: Justification, role: rationale, required: true }
`;
const TEXT = "# Mini Bylaws\n\nOne.\nTwo.\nThree.\n";
const mini = (over: Record<string, unknown> = {}) => ({ config: MINI, files: { "bylaws.md": TEXT }, ...over });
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
`;

describe("import-set", () => {
  it("refuses the starter config until its id is replaced, then imports it", async () => {
    const starter = read("app/public/starter-config.yml");
    const refused = await importSet({ config: starter, files: {} });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({
      problems: ["id must be lower-case letters, digits and hyphens, not starting with a hyphen"],
    });
    const config = starter.replace("YOUR-SET-ID", "starter");
    expect(await (await importSet({ config, files: { "bylaws.md": TEXT } })).json()).toMatchObject({
      problems: expect.arrayContaining(["bylaws: no file uploaded as YOUR-DOCUMENT.md"]),
    });
    expect((await importSet({ config, files: { "YOUR-DOCUMENT.md": TEXT } })).status).toBe(201);
  });
  it("imports past the legacy heap limit without dropping historical texts", async () => {
    await t.db
      .prepare("UPDATE members SET founding = '' WHERE fingerprint = ?")
      .bind(await fingerprint(CHAIR, KEY))
      .run();
    const revision = (i: number) => `${TEXT}${"x".repeat(950_000)}${i}\n`;
    const replace = (i: number) => importSet(mini({ files: { "bylaws.md": revision(i) } }), CHAIR);
    for (let i = 0; i < 10; i++) expect((await replace(i)).status).toBe(201);
    expect((await seed(SEED, CHAIR)).status).toBe(201);
    expect(
      (
        await call(
          "/api/admin/import-document",
          {
            set: "mini",
            doc: "bylaws",
            expectedSha: await sha(revision(9)),
            text: revision(10),
          },
          ROOT,
        )
      ).status,
    ).toBe(201);
    expect(await count("base_texts")).toBe(11);
    expect(await count("proposals")).toBe(2);
  }, 60_000);
  it("creates the set from the real fixtures: config, documents, their hashes, and the old text key", async () => {
    for (const dir of ["lp-national", "birthday-party"]) expect((await importSet(files(dir))).status).toBe(201);
    expect((await t.db.prepare("SELECT id FROM sets ORDER BY sort_order").all<{ id: string }>()).results.map((r) => r.id)).toEqual([
      "lp-national",
      "birthday-party",
    ]);
    const docs = (
      await t.db
        .prepare("SELECT set_id, id, title, text, sha, source, adopted FROM documents ORDER BY set_id, sort_order")
        .all<Record<string, string>>()
    ).results;
    expect(docs.map((d) => `${d["set_id"]}/${d["id"]}`)).toEqual([
      "birthday-party/bylaws",
      "lp-national/bylaws",
      "lp-national/special-rules",
    ]);
    for (const d of docs) {
      expect(d["sha"]).toBe(await sha(d["text"]!));
      expect(
        await one("SELECT 1 AS ok FROM base_texts WHERE set_id = ? AND doc_id = ? AND sha = ?", d["set_id"], d["id"], d["sha"]),
      ).toEqual({ ok: 1 });
    }
    expect(docs[0]).toMatchObject({ title: "The Birthday Party Bylaws", adopted: "2025-04-12 (Annual Convention, Port Hamlet)" });
    expect(docs[0]!["text"]).toBe(read("texts/birthday-party/bylaws.md"));
  });

  it("reports an unknown top-level key instead of storing it, and bumps data_version", async () => {
    const before = await version();
    const birthdayParty = files("birthday-party");
    const res = await importSet({ ...birthdayParty, config: `${birthdayParty.config}\ntypo_key: x\n` });
    expect(await json(res)).toMatchObject({
      ok: true,
      set: "birthday-party",
      ignored: ["typo_key"],
      documents: [{ id: "bylaws", changed: true }],
    });
    expect(await version()).toBe(before + 1);
    expect(JSON.parse((await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json)).not.toHaveProperty("typo_key");
  });

  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
  ])("refuses %s who is not an admin, and changes nothing", async (_, as) => {
    expect((await importSet(mini())).status).toBe(201);
    await makeChair();
    const before = await version();
    expect((await importSet(mini({ files: { "bylaws.md": TEXT.replace("One.", "Uno.") } }), as)).status).toBe(403);
    expect((await one<{ text: string }>("SELECT text FROM documents")).text).toBe(TEXT);
    expect(await version()).toBe(before);
  });

  it("answers a non-admin with 403 before it reads or validates anything: invalid input gets no problem list", async () => {
    expect((await importSet(mini({ config: "v: 1" }), PAT)).status).toBe(403);
    expect((await importSet({ config: 5 }, PAT)).status).toBe(403);
  });

  it("refuses a config that carries an engine block", async () => {
    const res = await importSet(mini({ config: `${MINI}engine: { repo: x }\n` }));
    expect(res.status).toBe(400);
    expect(await listed(res)).toMatch(/engine/);
    expect(await count("sets")).toBe(0);
  });

  it("refuses a status that only a non-voting role may record, naming the status and the role", async () => {
    const config = MINI.replace("roles: [chair]", "roles: [nonvoting]");
    const res = await importSet(mini({ config }));
    expect(res.status).toBe(400);
    expect(await listed(res)).toMatch(/status "adopted".*nonvoting/);
    expect(await count("sets")).toBe(0);
  });

  it.each([
    ["version 1", MINI.replace("v: 2", "v: 1"), /v must be 2/],
    ["a version newer than the engine reads", MINI.replace("v: 2", "v: 3"), /v must be 2/],
    ["a decided flag that is text", MINI.replace("decided: true", 'decided: "true"'), /decided must be true or false/],
    ["no default for amendments", MINI.replace("default: true }\n  - { id: adopted", "}\n  - { id: adopted"), /default for amendment/],
    ["a status named twice", MINI.replace("id: adopted", "id: pending"), /duplicate status id/],
    ["an unquoted cycle", MINI.replace('cycle: "2027"', "cycle: 2027"), /cycle must be/],
    ["a document path", MINI.replace("file: bylaws.md", "file: ../bylaws.md"), /plain file name/],
  ])("refuses %s", async (_, config, why) => {
    const res = await importSet(mini({ config }));
    expect(res.status).toBe(400);
    expect(await listed(res)).toMatch(why);
    expect(await count("sets")).toBe(0);
  });

  it("refuses a missing document file, an unlisted one, and text that breaks the blank-line rules", async () => {
    expect(await listed(await importSet(mini({ files: {} })))).toMatch(/no file uploaded as bylaws\.md/);
    expect(await listed(await importSet(mini({ files: { "bylaws.md": TEXT, "extra.md": "x\n" } })))).toMatch(
      /extra\.md: uploaded but no document lists it/,
    );
    expect(await listed(await importSet(mini({ files: { "bylaws.md": "# T\n\n\nTwo blank lines above.\n" } })))).toMatch(/two blank lines/);
    expect(await listed(await importSet(mini({ files: { "bylaws.md": "# T\r\nCRLF.\n" } })))).toMatch(/line break/);
    expect(await count("sets")).toBe(0);
  });

  it("replacing a document keeps the old text under its hash, and leaves a proposal written on it behind", async () => {
    expect((await importSet(mini())).status).toBe(201);
    expect((await seed(SEED)).status).toBe(201);
    const oldSha = await sha(TEXT);
    const next = TEXT.replace("Three.", "Drei.");
    const res = await importSet(mini({ files: { "bylaws.md": next } }));
    expect(await json(res)).toMatchObject({ documents: [{ id: "bylaws", changed: true, sha: await sha(next) }] });
    expect((await one<{ text: string }>("SELECT text FROM documents")).text).toBe(next);
    expect((await one<{ text: string }>("SELECT text FROM base_texts WHERE sha = ?", oldSha)).text).toBe(TEXT);
    expect(await count("base_texts")).toBe(2);
    const snapshot = await assembleSnapshot(t.db);
    // Written on the old text and the change is elsewhere: rebased onto the new one.
    expect(snapshot.sets[0]!.proposals.map((p) => p.behind?.result)).toEqual(["rebased", "rebased"]);
    expect((await json(await importSet(mini({ files: { "bylaws.md": next } }))))["documents"]).toEqual([
      { id: "bylaws", changed: false, sha: await sha(next) },
    ]);
  });

  it("refuses a config that drops a status a proposal uses, or a document the set holds, and changes nothing", async () => {
    expect((await importSet(mini())).status).toBe(201);
    expect((await seed(SEED)).status).toBe(201);
    const before = await version();
    const dropped = await importSet(
      mini({
        config: MINI.replace("{ id: pending, label: Pending,", "{ id: filed, label: Filed,"),
      }),
    );
    expect(dropped.status).toBe(400);
    expect(await listed(dropped)).toMatch(/status pending is still used/);
    const second = await importSet(
      mini({
        config: MINI.replace("{ id: bylaws, file: bylaws.md, title: Mini Bylaws }", "{ id: rules, file: rules.md, title: Rules }"),
        files: { "rules.md": "# Rules\n" },
      }),
    );
    expect(await listed(second)).toMatch(/bylaws: document is in the set but not in this config/);
    expect(await version()).toBe(before);
  });

  it("an admin demoted after the checks is refused (403) and nothing is written", async () => {
    const raced = afterReads(() => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
    expect((await call("/api/admin/import-set", mini(), ROOT, deps({ db: raced }))).status).toBe(403);
    expect(await count("sets")).toBe(0);
  });

  it("with create, refuses a set that exists and changes nothing of it", async () => {
    expect((await importSet(mini())).status).toBe(201);
    const was = await t.db.prepare("SELECT config_json FROM sets WHERE id = 'mini'").first();
    const res = await importSet({ ...mini({ files: { "bylaws.md": "# Other\n" } }), create: true });
    expect([res.status, await res.json()]).toEqual([409, { error: "set-exists" }]);
    expect(await t.db.prepare("SELECT config_json FROM sets WHERE id = 'mini'").first()).toEqual(was);
    expect((await one<{ text: string }>("SELECT text FROM documents")).text).toBe(TEXT);
  });

  it("with create, imports a set that does not exist", async () => {
    expect((await importSet({ ...mini(), create: true })).status).toBe(201);
  });

  it("refuses a create that is not true", async () => {
    for (const create of ["yes", false, 1, null]) expect((await importSet({ ...mini(), create })).status).toBe(400);
    expect(await count("sets")).toBe(0);
  });

  it("with create, a set made after the checks is set-exists, not a conflict", async () => {
    const raced = afterReads(() => importSet(mini()));
    const res = await call(
      "/api/admin/import-set",
      { ...mini({ files: { "bylaws.md": "# Other\n" } }), create: true },
      ROOT,
      deps({ db: raced }),
    );
    expect([res.status, await res.json()]).toEqual([409, { error: "set-exists" }]);
    expect((await one<{ text: string }>("SELECT text FROM documents")).text).toBe(TEXT);
  });

  it("with create, an admin demoted after the checks is refused (403)", async () => {
    const raced = afterReads(() => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
    expect((await call("/api/admin/import-set", { ...mini(), create: true }, ROOT, deps({ db: raced }))).status).toBe(403);
    expect(await count("sets")).toBe(0);
  });

  it("a decision recorded after the checks, with a status the config drops, is a conflict (409) and the config is kept", async () => {
    expect((await importSet(mini())).status).toBe(201);
    const dropping = MINI.replace(
      "  - { id: adopted, label: Adopted, applies_to: [amendment], decided: true, enables_fold: true, roles: [chair] }\n",
      "",
    );
    // A proposal and its revision go in together: the key between them is deferred.
    const record = () =>
      t.db.batch([
        t.db.prepare(
          "INSERT INTO proposals (set_id, id, number, cycle, proposer_name, status_id, current_rev, created_at, updated_at) VALUES ('mini', 'X', 1, '2027', 'Pat', 'adopted', 1, 'n', 'n')",
        ),
        t.db.prepare(
          "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) VALUES ('mini', 'X', 1, 'Pat', 'seed', 'X', '[]', '{}', '[]', '[]', 'n')",
        ),
      ]);
    const res = await call("/api/admin/import-set", mini({ config: dropping }), ROOT, deps({ db: afterReads(record) }));
    expect(res.status).toBe(409);
    expect(JSON.parse((await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json).statuses).toHaveLength(3);
  });

  it("refuses a config that uses YAML aliases with a short answer: a few bytes of them expand to megabytes", async () => {
    const laugh = [
      'a: &a ["x", "x", "x", "x", "x", "x", "x", "x", "x", "x"]',
      "b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]",
      "c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]",
      "d: [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]",
    ].join("\n");
    const res = await importSet(mini({ config: `${MINI}${laugh}\n` }));
    expect([res.status, (await res.text()).length < 1000]).toEqual([400, true]);
    expect(await count("sets")).toBe(0);
  });

  it("refuses a config whose cycle slug a past cycle of the set already has (409 cycle-used) and keeps the stored config", async () => {
    expect((await importSet(mini())).status).toBe(201);
    await t.db.batch([
      t.db.prepare(
        "INSERT INTO proposals (set_id, id, number, cycle, proposer_name, status_id, current_rev, created_at, updated_at) VALUES ('mini', 'X', 1, '2026', 'Pat', 'discussing', 1, 'n', 'n')",
      ),
      t.db.prepare(
        "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) VALUES ('mini', 'X', 1, 'Pat', 'seed', 'X', '[]', '{}', '[]', '[]', 'n')",
      ),
    ]);
    const before = (await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json;
    const res = await importSet(mini({ config: MINI.replace('cycle: "2027"', 'cycle: "2026"') }));
    expect([res.status, (await json(res))["error"]]).toEqual([409, "cycle-used"]);
    expect((await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json).toBe(before);
    expect((await importSet(mini({ config: MINI.replace('cycle: "2027"', 'cycle: "2028"') }))).status).toBe(201);
  });

  it("refuses a config that changes the cycle while a filed proposal sits under the held one (409 cycle-used)", async () => {
    expect((await importSet(mini())).status).toBe(201);
    await t.db.batch([
      t.db.prepare(
        "INSERT INTO proposals (set_id, id, number, cycle, proposer_name, status_id, current_rev, created_at, updated_at) VALUES ('mini', 'Y', 2, '2027', 'Pat', 'discussing', 1, 'n', 'n')",
      ),
      t.db.prepare(
        "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) VALUES ('mini', 'Y', 1, 'Pat', 'seed', 'Y', '[]', '{}', '[]', '[]', 'n')",
      ),
    ]);
    const res = await importSet(mini({ config: MINI.replace('cycle: "2027"', 'cycle: "2207"') }));
    expect([res.status, (await json(res))["error"]]).toEqual([409, "cycle-used"]);
  });

  it("answers a non-admin with 403 even when the body is not JSON: nothing is read or parsed for them", async () => {
    const post = (as: string) =>
      handleWrite(
        new Request(`${ORIGIN}/api/admin/import-set`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN, "x-email": as },
          body: "{nope",
        }),
        deps(),
      ) as Promise<Response>;
    expect((await post(PAT)).status).toBe(403);
    expect((await post(ROOT)).status).toBe(400);
  });

  describe("a config that would change what a recorded decision means", () => {
    const decide = async () => {
      await importSet(mini());
      await seed(SEED);
      // The chair recorded `adopted` on the amendment: the status and the lock it derives to are stored with it.
      await t.db.batch([
        t.db.prepare(
          "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, recorded_date, created_at) VALUES ('mini', 'A.a1', 'adopted', 'status', 1, 'Chris Chair', '2026-11-17', 'n')",
        ),
        t.db.prepare("UPDATE proposals SET status_id = 'adopted', lock_state = 'decided' WHERE set_id = 'mini' AND id = 'A.a1'"),
      ]);
    };
    it("refuses to make a status that was decided undecided, and names the proposal", async () => {
      await decide();
      const res = await importSet(mini({ config: MINI.replace("decided: true, ", "") }));
      expect(res.status).toBe(400);
      expect(await listed(res)).toMatch(/#2: adopted\/decided would read as adopted\/draft/);
      expect(JSON.parse((await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json).statuses[2]).toHaveProperty(
        "decided",
        true,
      );
    });
    it("refuses to move the default of a kind while an item still sits in the old one", async () => {
      await importSet(mini());
      await seed(SEED);
      const moved = MINI.replace(
        "{ id: pending, label: Pending, applies_to: [amendment], default: true }",
        "{ id: pending, label: Pending, applies_to: [amendment] }\n  - { id: filed, label: Filed, applies_to: [amendment], default: true }",
      );
      const res = await importSet(mini({ config: moved }));
      expect([res.status, await listed(res)]).toEqual([400, expect.stringMatching(/pending\/draft would read as filed\/draft/)]);
    });
    it("takes a change of wording, and a document replaced, as they are", async () => {
      await decide();
      expect(
        (
          await importSet(
            mini({ config: MINI.replace("label: Adopted", "label: Carried"), files: { "bylaws.md": TEXT.replace("Three.", "Drei.") } }),
          )
        ).status,
      ).toBe(201);
    });
  });

  it("a status event recorded after the checks is a conflict (409), whatever the config does with it", async () => {
    await importSet(mini());
    await seed(SEED);
    const record = () =>
      t.db
        .prepare(
          "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, recorded_date, created_at) VALUES ('mini', 'A.a1', 'adopted', 'status', 1, 'Chris Chair', '2026-11-17', 'n')",
        )
        .run();
    const res = await call(
      "/api/admin/import-set",
      mini({ config: MINI.replace("label: Adopted", "label: Carried") }),
      ROOT,
      deps({ db: afterReads(record) }),
    );
    expect(res.status).toBe(409);
    expect(JSON.parse((await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json).statuses[2]).toHaveProperty(
      "label",
      "Adopted",
    );
  });

  it("another import landing after the checks is a conflict (409): neither overwrites the other unseen", async () => {
    await importSet(mini());
    const theirs = MINI.replace("Mini Committee", "Theirs");
    const res = await call(
      "/api/admin/import-set",
      mini({ config: MINI.replace("Mini Committee", "Ours") }),
      ROOT,
      deps({ db: afterReads(() => importSet(mini({ config: theirs }))) }),
    );
    expect(res.status).toBe(409);
    expect(JSON.parse((await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json).name).toBe("Theirs");
  });

  it("the same set created by another import after the checks is a conflict (409)", async () => {
    const res = await call(
      "/api/admin/import-set",
      mini(),
      ROOT,
      deps({ db: afterReads(() => importSet(mini({ config: MINI.replace("Mini Committee", "Theirs") }))) }),
    );
    expect(res.status).toBe(409);
    expect(JSON.parse((await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json).name).toBe("Theirs");
  });

  it("counts a document in bytes, not characters: D1 holds 2 MB per row", async () => {
    const wide = `# T\n\n${"あ".repeat(340_000)}\n`; // 340 thousand characters, over a million bytes
    const res = await importSet(mini({ files: { "bylaws.md": wide } }));
    expect(res.status).toBe(400);
    expect(await listed(res)).toMatch(/bylaws: is longer than/);
    expect(await count("sets")).toBe(0);
  });

  it("takes a config with no template: a set whose proposals have no body sections", async () => {
    const config = MINI.replace(/template:\n.*\n/s, "");
    expect(config).not.toMatch(/template/);
    expect((await importSet(mini({ config }))).status).toBe(201);
    expect(JSON.parse((await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json).template).toEqual([]);
  });
});

it("ends an imported text in a newline, so what the page writes on it matches what is stored", async () => {
  expect((await importSet(mini({ files: { "bylaws.md": TEXT.trimEnd() } }))).status).toBe(201);
  await makeChair();
  const page = async () => (await assembleSnapshot(t.db)).sets[0]!;
  // As the editor builds and hashes them (core/edit/draft.ts).
  const file = async (parent: number | undefined, from: string, to: string) => {
    const set = await page();
    const base = newBaseText(set, set.proposals.find((p) => p.number === parent), "bylaws"); // prettier-ignore
    const text = buildFileText(base, splitlines(base.replace(from, to)));
    const changes = [{ doc: "bylaws", baseSha: await sha(base), text }];
    return call("/api/propose", { set: "mini", title: to, sections: [], changes, ...(parent && { parent }) }, CHAIR);
  };
  expect((await file(undefined, "One.", "Uno.")).status).toBe(201);
  const amended = await file(1, "Two.", "Dos.");
  expect(amended.status, await amended.clone().text()).toBe(201);
  const set = await page();
  expect(
    effectiveText(
      set,
      set.proposals.find((p) => p.number === 2)!,
      "bylaws",
    ),
  ).toBe("# Mini Bylaws\n\nUno.\nDos.\nThree.\n");
  const again = { set: "mini", doc: "bylaws", expectedSha: await sha(TEXT), text: TEXT.trimEnd() };
  expect(await json(await call("/api/admin/import-document", again, ROOT))).toMatchObject({ changed: false });
});

it("ends a seeded or sent wording in a newline too, so it can be amended", async () => {
  expect((await importSet(mini({ files: { "bylaws.md": "# Mini Bylaws\n\nOne.\nTwo.\n" } }))).status).toBe(201);
  await makeChair();
  const cut = `set: mini
proposals:
  - id: "A"
    title: Change two
    justification: Because.
    edits:
      - find: |
          Two.
        replace: Dos.
`;
  const seeded = await seed(cut);
  expect(seeded.status, await seeded.clone().text()).toBe(201);
  const send = async (parent: number | undefined, from: string, to: string, end = "") => {
    const set = (await assembleSnapshot(t.db)).sets[0]!;
    const under = set.proposals.find((p) => p.number === parent);
    const base = newBaseText(set, under, "bylaws");
    const changes = [{ doc: "bylaws", baseSha: await sha(base), text: base.replace(from, to).trimEnd() + end }];
    return call("/api/propose", { set: "mini", title: to, sections: [], changes, ...(parent && { parent }) }, CHAIR);
  };
  const amended = await send(1, "One.", "Uno.");
  expect(amended.status, await amended.clone().text()).toBe(201);
  // That amendment was sent without its last newline; one to it is still taken.
  const again = await send(2, "Uno.", "Eins.", "\n");
  expect(again.status, await again.clone().text()).toBe(201);
});

describe("import-document", () => {
  const NEW = "# Mini Bylaws\n\nUno.\nTwo.\nThree.\n";
  const importDoc = (body: Record<string, unknown>, as = ROOT, d = deps()) => call("/api/admin/import-document", body, as, d);
  const body = async (over: Record<string, unknown> = {}) => ({
    set: "mini",
    doc: "bylaws",
    expectedSha: await sha(TEXT),
    text: NEW,
    ...over,
  });
  const stored = () =>
    one<{ text: string; sha: string; adopted: string | null; source: string | null }>(
      "SELECT text, sha, adopted, source FROM documents WHERE set_id = 'mini' AND id = 'bylaws'",
    );
  beforeEach(async () => {
    expect((await importSet(mini())).status).toBe(201);
    await makeChair();
  });

  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
  ])("refuses %s who is not an admin, and changes nothing", async (_, as) => {
    const before = await version();
    expect((await importDoc(await body(), as)).status).toBe(403);
    expect((await stored()).text).toBe(TEXT);
    expect(await version()).toBe(before);
  });

  it("refuses a non-admin before reading the body: a malformed one is still 403", async () => {
    const post = (as: string) =>
      handleWrite(
        new Request(`${ORIGIN}/api/admin/import-document`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN, "x-email": as },
          body: "{nope",
        }),
        deps(),
      ) as Promise<Response>;
    expect((await post(PAT)).status).toBe(403);
    expect((await post(CHAIR)).status).toBe(403);
    expect((await post(ROOT)).status).toBe(400);
  });

  it("an admin demoted after the checks is refused (403) and nothing is written", async () => {
    const raced = afterReads(() => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
    expect((await importDoc(await body(), ROOT, deps({ db: raced }))).status).toBe(403);
    expect((await stored()).text).toBe(TEXT);
  });

  it("refuses a stale expectedSha (409) and changes nothing", async () => {
    const before = await version();
    const res = await importDoc(await body({ expectedSha: await sha("something else\n") }));
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("conflict");
    expect((await stored()).text).toBe(TEXT);
    expect(await version()).toBe(before);
  });

  it("a text imported by someone else after the checks is a conflict (409), and theirs stays", async () => {
    const theirs = TEXT.replace("Three.", "Drei.");
    const raced = afterReads(() => importSet(mini({ files: { "bylaws.md": theirs } })));
    expect((await importDoc(await body(), ROOT, deps({ db: raced }))).status).toBe(409);
    expect((await stored()).text).toBe(theirs);
  });

  it("refuses a text that breaks the document rules, listing each problem", async () => {
    const res = await importDoc(await body({ text: "\n# Mini\n\n\nOne.\n" }));
    expect(res.status).toBe(400);
    const refusal = await json(res);
    expect(refusal["error"]).toBe("invalid-document");
    const list = (refusal["problems"] as string[]).join("\n");
    expect(list).toMatch(/starts with a blank line/);
    expect(list).toMatch(/two blank lines/);
    for (const bad of ["", "a\rb\n", "---\n- not a mapping\n---\nOne.\n"])
      expect((await importDoc(await body({ text: bad }))).status).toBe(400);
    const long = await importDoc(await body({ text: `---\nadopted: "${"x".repeat(501)}"\n---\n${NEW}` }));
    expect(long.status).toBe(400);
    expect(((await json(long))["problems"] as string[]).join("\n")).toMatch(/front matter adopted is longer than 500 characters/);
    expect((await stored()).text).toBe(TEXT);
  });

  it("refuses a text a later save would refuse for its nesting", async () => {
    const text = `# Mini Bylaws\n\n${">".repeat(33)} One.\n`;
    for (const res of [await importDoc(await body({ text })), await importSet(mini({ files: { "bylaws.md": text } }))]) {
      expect(res.status).toBe(400);
      expect(await listed(res)).toMatch(/nests quotes or lists more than 32 deep/);
    }
    expect((await stored()).text).toBe(TEXT);
  });

  it("refuses an unknown set or document (404) and a malformed body (400)", async () => {
    expect((await importDoc(await body({ doc: "nope" }))).status).toBe(404);
    expect((await importDoc(await body({ set: "nope" }))).status).toBe(404);
    expect((await importDoc(await body({ expectedSha: 7 }))).status).toBe(400);
    expect((await importDoc(await body({ text: 7 }))).status).toBe(400);
  });

  it("imports the text: hash, front matter, both texts kept by hash, data_version bumped", async () => {
    const before = await version();
    const text = `---\nsource: "https://example.org/bylaws.pdf"\nadopted: "2027-05-01 (Convention)"\n---\n${NEW}`;
    const res = await importDoc(await body({ text }));
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ set: "mini", doc: "bylaws", sha: await sha(text), changed: true, dataVersion: before + 1 });
    expect(await stored()).toEqual({
      text,
      sha: await sha(text),
      adopted: "2027-05-01 (Convention)",
      source: "https://example.org/bylaws.pdf",
    });
    for (const s of [TEXT, text])
      expect(await one("SELECT 1 AS ok FROM base_texts WHERE set_id = 'mini' AND doc_id = 'bylaws' AND sha = ?", await sha(s))).toEqual({
        ok: 1,
      });
    expect(await version()).toBe(before + 1);
  });

  it("the same text again changes nothing and says so", async () => {
    const before = await version();
    const res = await importDoc(await body({ text: TEXT }));
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ changed: false, sha: await sha(TEXT), dataVersion: null });
    expect(await version()).toBe(before);
  });
});

describe("the text an import replaced", () => {
  const previous = async () => (await one<{ p: string | null }>("SELECT previous_sha AS p FROM documents WHERE set_id = 'mini'")).p;
  const NEXT = TEXT.replace("One.", "Uno.");
  const LAST = TEXT.replace("One.", "Eins.");
  const byDocument = async (from: string, text: string) =>
    call("/api/admin/import-document", { set: "mini", doc: "bylaws", expectedSha: await sha(from), text }, ROOT);
  const bySet = (_: string, text: string) => importSet(mini({ files: { "bylaws.md": text } }));

  it.each([
    ["import-document", byDocument],
    ["import-set", bySet],
  ])("is named by its hash after %s, and stays named when the same text comes again", async (_, next) => {
    expect((await importSet(mini())).status).toBe(201);
    expect(await previous()).toBeNull();
    expect((await next(TEXT, NEXT)).status).toBe(201);
    expect(await previous()).toBe(await sha(TEXT));
    expect((await next(NEXT, NEXT)).status).toBe(201);
    expect(await previous()).toBe(await sha(TEXT));
    expect((await next(NEXT, LAST)).status).toBe(201);
    expect(await previous()).toBe(await sha(NEXT));
    expect(await one("SELECT text FROM base_texts WHERE sha = ?", await previous())).toEqual({ text: NEXT });
  });

  it("stays named by an import of the configuration alone", async () => {
    await importSet(mini());
    await byDocument(TEXT, NEXT);
    expect((await importSet({ config: MINI.replace("Mini Bylaws", "Renamed"), files: {} })).status).toBe(201);
    expect(await previous()).toBe(await sha(TEXT));
  });
});

describe("config-only import", () => {
  const stored = async () => (await one<{ config_json: string }>("SELECT config_json FROM sets")).config_json;
  const doc = () =>
    one<{ text: string; sha: string; title: string; kind: string | null; source: string | null; adopted: string | null }>(
      "SELECT text, sha, title, kind, source, adopted FROM documents",
    );

  it("with the same documents keeps the stored texts and updates titles, kinds and rules", async () => {
    const withFront = `---\nsource: The Source\nadopted: 2026-01-01\n---\n${TEXT}`;
    expect((await importSet(mini({ files: { "bylaws.md": withFront } }))).status).toBe(201);
    const before = await doc();
    const bases = await count("base_texts");
    const v = await version();
    const config = MINI.replace("title: Mini Bylaws", "title: Renamed Bylaws, kind: Bylaws").replace(
      "kind: Bylaws }",
      "kind: Bylaws, default_rule: { label: Two thirds } }",
    );
    const res = await importSet({ config, files: {} });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ documents: [{ id: "bylaws", sha: before.sha, changed: false }] });
    const after = await doc();
    expect(after).toEqual({ ...before, title: "Renamed Bylaws", kind: "Bylaws" });
    expect(await count("base_texts")).toBe(bases);
    expect(JSON.parse(await stored()).documents[0]).toMatchObject({ title: "Renamed Bylaws", default_rule: { label: "Two thirds" } });
    expect(await version()).toBe(v + 1);
  });

  it("whose id is `admin` is refused (400 invalid-config): that route is the instance page", async () => {
    const res = await importSet({ config: MINI.replace(/^id: .*$/m, "id: admin"), files: {} });
    expect([res.status, (await json(res.clone()))["error"]]).toEqual([400, "invalid-config"]);
    expect(await listed(res)).toMatch(/id admin is a reserved word/);
  });

  it("that adds or drops a document, or changes a file name, is refused (400 invalid-set) naming it, and nothing is written", async () => {
    expect((await importSet(mini())).status).toBe(201);
    const before = [await stored(), await doc(), await version()];
    const added = MINI.replace(
      "  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }\n",
      "  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }\n  - { id: rules, file: rules.md, title: Rules }\n",
    );
    const dropped = MINI.replace(
      "  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }\n",
      "  - { id: rules, file: rules.md, title: Rules }\n",
    );
    const renamed = MINI.replace("file: bylaws.md", "file: renamed.md");
    for (const [config, why] of [
      [added, /rules: .*needs its file/],
      [dropped, /bylaws: document is in the set but not in this config/],
      [renamed, /bylaws: file is renamed\.md.*bylaws\.md/],
    ] as const) {
      const res = await importSet({ config, files: {} });
      expect([res.status, (await json(res.clone()))["error"]]).toEqual([400, "invalid-set"]);
      expect(await listed(res)).toMatch(why);
    }
    expect([await stored(), await doc(), await version()]).toEqual(before);
  });

  it("an empty upload for a set that does not exist yet is still refused for its missing files", async () => {
    expect(await listed(await importSet({ config: MINI, files: {} }))).toMatch(/no file uploaded as bylaws\.md/);
    expect(await count("sets")).toBe(0);
  });

  it("a text replaced by another import after the checks is a conflict (409): the stale stored text never overwrites it", async () => {
    expect((await importSet(mini())).status).toBe(201);
    const replace = () => t.db.prepare("UPDATE documents SET text = 'Newer text.\n', sha = 'newer'").run();
    const res = await call(
      "/api/admin/import-set",
      { config: MINI.replace("title: Mini Bylaws", "title: Other"), files: {} },
      ROOT,
      deps({ db: afterReads(replace) }),
    );
    expect(res.status).toBe(409);
    expect((await doc()).text).toBe("Newer text.\n");
  });

  it.each(["report_order", "agenda_order"])("keeps the stored %s unless the upload sets one, and then replaces it", async (key) => {
    expect((await importSet(mini({ config: MINI.replace("template:", `${key}: ["2", "1"]\ntemplate:`) }))).status).toBe(201);
    const order = async () => JSON.parse(await stored())[key];
    expect(await order()).toEqual(["2", "1"]);
    expect((await importSet(mini({ config: MINI.replace("Mini Committee", "Renamed Committee") }))).status).toBe(201); // a full import too
    expect(await order()).toEqual(["2", "1"]);
    expect((await importSet({ config: MINI.replace("Mini Committee", "Again"), files: {} })).status).toBe(201);
    expect(await order()).toEqual(["2", "1"]);
    expect((await importSet({ config: MINI.replace("template:", `${key}: ["1"]\ntemplate:`), files: {} })).status).toBe(201);
    expect(await order()).toEqual(["1"]);
  });
});

describe("seed", () => {
  it("refuses a caller who is not an admin, and writes nothing", async () => {
    await importSet(mini());
    await makeChair();
    expect((await seed(SEED, CHAIR)).status).toBe(403);
    expect((await seed(SEED, PAT)).status).toBe(403);
    expect(await count("proposals")).toBe(0);
  });

  it("answers a non-admin with 403 whatever the seed holds or names", async () => {
    expect((await seed("set: nowhere\nproposals: []\n", PAT)).status).toBe(403);
    expect((await seed("not: [valid", PAT)).status).toBe(403);
  });

  it("refuses a seed for a set that was not imported", async () => {
    expect((await seed(SEED)).status).toBe(404);
  });

  const B = `  - id: "B"
    title: Another way
    justification: Instead.
    edits:
      - { find: "Three.", replace: "Drei." }
`;
  it("refuses a seed whose section or wording nests more than 32 deep", async () => {
    await importSet(mini());
    const deep = "> ".repeat(33) + "deep";
    for (const text of [SEED.replace('replace: "Uno."', `replace: "${deep}"`), SEED + B.replace("Instead.", `"${deep}"`)]) {
      const res = await seed(text);
      expect(res.status).toBe(400);
      expect(await listed(res)).toContain("nests quotes or lists more than 32 deep");
    }
    expect(await count("proposals")).toBe(0);
  });

  it("a seed declares a minority report for another proposal of the seed, with no declarer and no signers", async () => {
    await importSet(mini());
    expect((await seed(SEED + B + '    minority_report: { for: "A" }\n')).status).toBe(201);
    expect(await one("SELECT proposal_id, for_id, declarer_fingerprint, declarer_name FROM minority_reports")).toEqual({
      proposal_id: "B",
      for_id: "A",
      declarer_fingerprint: null,
      declarer_name: null,
    });
    expect(await count("minority_signers")).toBe(0);
    expect((await assembleSnapshot(t.db)).sets[0]?.proposals.find((p) => p.id === "B")?.minorityReport).toEqual({
      for: "A",
      declaredAt: expect.any(String),
      signers: [],
    });
  });

  it("refuses minority reports that answer each other or chain", async () => {
    await importSet(mini());
    const C = `  - id: "C"
    title: A third way
    justification: Neither.
    edits:
      - { find: "Two.", replace: "Deux." }
`;
    const mutual =
      SEED.replace(
        '      - { find: "One.", replace: "Uno." }\n',
        '      - { find: "One.", replace: "Uno." }\n    minority_report: { for: "B" }\n',
      ) +
      B +
      '    minority_report: { for: "A" }\n';
    const chain = SEED + B + '    minority_report: { for: "A" }\n' + C + '    minority_report: { for: "B" }\n';
    for (const text of [mutual, chain]) {
      const res = await seed(text);
      expect(res.status).toBe(400);
      expect(JSON.stringify(await json(res))).toContain("minority_report");
    }
    expect(await count("proposals")).toBe(0);
  });

  it("refuses a minority_report that names itself, a proposal not in the set, or carries signers, and writes nothing", async () => {
    await importSet(mini());
    for (const m of ['{ for: "B" }', '{ for: "Z" }', '{ for: "A.a1" }', '{ for: "A", signers: ["Pat"] }', '"A"']) {
      const res = await seed(SEED + B + `    minority_report: ${m}\n`);
      expect(res.status, m).toBe(400);
      expect(JSON.stringify(await json(res)), m).toContain("minority_report");
    }
    expect(await count("proposals")).toBe(0);
  });

  it("refuses a minority_report on an amendment, and writes nothing", async () => {
    await importSet(mini());
    const res = await seed(SEED + '    minority_report: { for: "A" }\n');
    expect(res.status).toBe(400);
    expect(JSON.stringify(await json(res))).toContain("minority_report");
    expect(await count("proposals")).toBe(0);
  });

  it("writes an amendment on its parent: the base is the parent's text, the status the default of its kind", async () => {
    await importSet(mini());
    const before = await version();
    const res = await seed(SEED);
    expect(await json(res)).toMatchObject({
      ok: true,
      set: "mini",
      proposals: [
        { id: "A", number: 1 },
        { id: "A.a1", number: 2 },
      ],
      skipped: [],
      dataVersion: before + 1,
    });
    const parentText = TEXT.replace("One.", "Uno.");
    const rows = (
      await t.db
        .prepare(
          "SELECT id, parent_id, status_id, state, lock_state, current_rev, cycle, proposer_name, proposer_fingerprint FROM proposals ORDER BY number",
        )
        .all<Record<string, unknown>>()
    ).results;
    expect(rows).toEqual([
      {
        id: "A",
        parent_id: null,
        status_id: "discussing",
        state: "open",
        lock_state: "draft",
        current_rev: 1,
        cycle: "2027",
        proposer_name: "Seed import",
        proposer_fingerprint: null,
      },
      {
        id: "A.a1",
        parent_id: "A",
        status_id: "pending",
        state: "open",
        lock_state: "draft",
        current_rev: 1,
        cycle: "2027",
        proposer_name: "Seed import",
        proposer_fingerprint: null,
      },
    ]);
    const revs = (
      await t.db
        .prepare("SELECT proposal_id, reason, editor_name, sections_json, changes_json FROM proposal_revisions ORDER BY proposal_id")
        .all<Record<string, string>>()
    ).results;
    expect(revs.map((r) => [r["proposal_id"], r["reason"], r["editor_name"]])).toEqual([
      ["A", "seed", "Ruth Root"],
      ["A.a1", "seed", "Ruth Root"],
    ]);
    expect(JSON.parse(revs[0]!["sections_json"]!)).toEqual([{ heading: "Justification", text: "Because." }]);
    expect(JSON.parse(revs[0]!["changes_json"]!)).toEqual([{ docId: "bylaws", baseSha: await sha(TEXT), text: parentText }]);
    expect(JSON.parse(revs[1]!["changes_json"]!)).toEqual([
      { docId: "bylaws", baseSha: await sha(parentText), text: parentText.replace("Two.", "Zwei.") },
    ]);
    // The assembler reads it as current: nothing is behind, and the amendment's edits are against the adopted text.
    const [a, amendment] = (await assembleSnapshot(t.db)).sets[0]!.proposals;
    expect([a!.behind, amendment!.behind, amendment!.depth]).toEqual([undefined, undefined, 1]);
  });

  it("is run again without harm: proposals that exist are skipped, nothing is written, data_version stays", async () => {
    await importSet(mini());
    await seed(SEED);
    const before = await version();
    expect(await json(await seed(SEED))).toMatchObject({ ok: true, proposals: [], skipped: ["A", "A.a1"] });
    expect(await count("proposals")).toBe(2);
    expect(await version()).toBe(before);
  });

  it.each([
    ["a find that occurs twice", SEED.replace('"One."', '"."'), /find occurs \d+ times, not once/],
    ["a find that does not occur", SEED.replace('"One."', '"Nine."'), /find occurs 0 times/],
    ["an edit that changes nothing", SEED.replace('replace: "Uno."', 'replace: "One."'), /edits change nothing/],
    [
      "an edit that leaves two blank lines",
      SEED.replace('{ find: "One.", replace: "Uno." }', '{ find: "One.\\n", replace: "One.\\n\\n\\n" }'),
      /two blank lines/,
    ],
    ["an amendment whose parent is later", SEED.replace('parent: "A"', 'parent: "Z"'), /parent must be the id of a proposal earlier/],
    ["a key it does not know", SEED.replace("title: Change one", "title: Change one\n    color: red"), /unknown key "color"/],
    ["an id that is not quoted text", SEED.replace('id: "A"\n', "id: 4.0\n"), /id must be a quoted string/],
    ["an id used twice", SEED.replace('id: "A.a1"', 'id: "A"').replace('    parent: "A"\n', ""), /id is used twice/],
    [
      "a proposal and its amendment as competing versions",
      SEED.replace("title: Change one\n", 'title: Change one\n    alternatives: ["A.a1"]\n').replace(
        '    parent: "A"\n',
        '    parent: "A"\n    alternatives: ["A"]\n',
      ),
      /#A\.a1: alternative A is a proposal it amends/,
    ],
    [
      "alternatives that name each other one way only",
      SEED.replace("title: Change one\n", 'title: Change one\n    alternatives: ["A.a1"]\n'),
      /does not name #A back/,
    ],
  ])("refuses %s, and writes none of the proposals", async (_, text, why) => {
    await importSet(mini());
    const res = await seed(text);
    expect(res.status).toBe(400);
    expect(await listed(res)).toMatch(why);
    expect(await count("proposals")).toBe(0);
    expect(await count("proposal_revisions")).toBe(0);
  });

  it("a problem in the last proposal leaves the first unwritten", async () => {
    await importSet(mini());
    const res = await seed(SEED.replace('"Two."', '"Nine."'));
    expect(res.status).toBe(400);
    expect(await count("proposals")).toBe(0);
  });

  it("an adopted text replaced after the plan was made is a conflict (409), and nothing is written", async () => {
    await importSet(mini());
    const raced = afterReads(() => importSet(mini({ files: { "bylaws.md": TEXT.replace("Three.", "Drei.") } })));
    expect((await seed(SEED, ROOT, deps({ db: raced }))).status).toBe(409);
    expect(await count("proposals")).toBe(0);
  });

  it("a set config replaced after the plan was made is a conflict (409): the proposals would carry the old cycle", async () => {
    await importSet(mini());
    const raced = afterReads(() => importSet(mini({ config: MINI.replace('"2027"', '"2028"') })));
    expect((await seed(SEED, ROOT, deps({ db: raced }))).status).toBe(409);
    expect(await count("proposals")).toBe(0);
  });

  it("an admin demoted after the plan was made is refused (403), and nothing is written", async () => {
    await importSet(mini());
    const raced = afterReads(() => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
    expect((await seed(SEED, ROOT, deps({ db: raced }))).status).toBe(403);
    expect(await count("proposals")).toBe(0);
  });

  it("seeds a set whose config has no template: the proposals have no sections", async () => {
    await importSet(mini({ config: MINI.replace(/template:\n.*\n/s, "") }));
    const res = await seed(SEED.replace("    justification: Because.\n", ""));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    expect(JSON.parse((await one<{ s: string }>("SELECT sections_json AS s FROM proposal_revisions WHERE proposal_id = 'A'")).s)).toEqual(
      [],
    );
  });

  it("takes a replacement literally: `$&` and `$1` are text, not patterns", async () => {
    await importSet(mini());
    const res = await seed(SEED.replace('replace: "Uno."', () => 'replace: "Uno $& $1 $$ end."'));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    const [change] = JSON.parse(
      (await one<{ c: string }>("SELECT changes_json AS c FROM proposal_revisions WHERE proposal_id = 'A'")).c,
    ) as Array<{ text: string }>;
    expect(change!.text).toContain("Uno $& $1 $$ end.");
  });

  it("an amendment that touches a document its parent changed and one it did not: each is based on the right text", async () => {
    const two = {
      config: MINI.replace(
        "  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }",
        "  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }\n  - { id: rules, file: rules.md, title: Rules }",
      ),
      files: { "bylaws.md": TEXT, "rules.md": "# Rules\n\nAlpha.\nBeta.\n" },
    };
    expect((await importSet(two)).status).toBe(201);
    const text = `set: mini
proposals:
  - id: "A"
    title: Parent
    edits:
      - { doc: bylaws, find: "One.", replace: "Uno." }
  - id: "A.a1"
    title: Child
    parent: "A"
    edits:
      - { doc: bylaws, find: "Two.", replace: "Zwei." }
      - { doc: rules, find: "Beta.", replace: "Gamma." }
`;
    const res = await seed(text);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    const parent = TEXT.replace("One.", "Uno.");
    const changes = JSON.parse(
      (await one<{ c: string }>("SELECT changes_json AS c FROM proposal_revisions WHERE proposal_id = 'A.a1'")).c,
    ) as Array<{ docId: string; baseSha: string; text: string }>;
    expect(changes).toEqual([
      { docId: "bylaws", baseSha: await sha(parent), text: parent.replace("Two.", "Zwei.") },
      { docId: "rules", baseSha: await sha("# Rules\n\nAlpha.\nBeta.\n"), text: "# Rules\n\nAlpha.\nGamma.\n" },
    ]);
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals.map((p) => p.behind)).toEqual([undefined, undefined]);
  });

  it("reads a template heading as a name, never as a property of the proposal or of Object", async () => {
    const config = MINI.replace(
      "{ heading: Justification, role: rationale, required: true }",
      "{ heading: Justification, role: rationale, required: true }\n  - { heading: Constructor }\n  - { heading: Title }",
    );
    await importSet(mini({ config }));
    const res = await seed(SEED);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    // The title is not also the body of a section headed "Title", and nothing is made of `constructor`.
    expect(JSON.parse((await one<{ s: string }>("SELECT sections_json AS s FROM proposal_revisions WHERE proposal_id = 'A'")).s)).toEqual([
      { heading: "Justification", text: "Because." },
    ]);
  });

  it("an empty `doc:` means the only document, as in the seed fixtures", async () => {
    await importSet(mini());
    expect((await seed(SEED.replace("{ find:", '{ doc: "", find:'))).status).toBe(201);
  });

  it("counts a seed file in bytes, not characters: 340 thousand characters of 3 bytes are over the megabyte", async () => {
    await importSet(mini());
    expect((await seed(SEED.replace('replace: "Uno."', `replace: "${"あ".repeat(340_000)}"`))).status).toBe(400);
    expect(await count("proposals")).toBe(0);
  });

  it("counts the changed text of one revision in bytes: an amendment that carries both documents is over the cap although the file is under it", async () => {
    const two = {
      config: MINI.replace(
        "  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }",
        "  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }\n  - { id: rules, file: rules.md, title: Rules }",
      ),
      files: { "bylaws.md": TEXT, "rules.md": `# Rules\n\n${"Alpha.\n".repeat(20_000)}` },
    };
    expect((await importSet(two)).status).toBe(201);
    const text = `set: mini
proposals:
  - id: "A"
    title: Parent
    edits:
      - { doc: bylaws, find: "One.", replace: "${"あ".repeat(328_000)}" }
  - id: "A.a1"
    title: Child
    parent: "A"
    edits:
      - { doc: bylaws, find: "Two.", replace: "Zwei." }
      - { doc: rules, find: "# Rules", replace: "# Regeln" }
`;
    const res = await seed(text);
    expect(res.status).toBe(400);
    expect(await listed(res)).toMatch(/#A\.a1: the changed documents exceed/);
    expect(await count("proposals")).toBe(0);
  });

  it("an adopted text whose base text is missing is a conflict (409): a rebase could not be computed for it later", async () => {
    await importSet(mini());
    await t.db.prepare("DELETE FROM base_texts").run();
    expect((await seed(SEED)).status).toBe(409);
    expect(await count("proposals")).toBe(0);
  });
});

type Oracle = {
  sets: Array<{
    id: string;
    proposals: Array<{ id: string; title: string; alternatives: string[]; blanks: unknown; body: unknown; edits: Record<string, Edit[]> }>;
  }>;
};

describe("the seed files of the repository", () => {
  /** The golden result of importing each seed (`fixtures/<set>/seed-import.json`), frozen from the retired Python build; `npm run fixtures` rewrites it. */
  const golden = (): Oracle => ({
    sets: ["birthday-party-2027", "lp-national-2026"].map((dir) => JSON.parse(read(`fixtures/${dir}/seed-import.json`))),
  });
  it("import the proposals the golden files hold: 18 and 6, numbered in turn, with the same edits", async () => {
    const oracle = golden();
    for (const [dir, file] of [
      ["birthday-party", "seed/birthday-party-2027.yml"],
      ["lp-national", "seed/lp-national-2026-test.yml"],
    ] as const) {
      expect((await importSet(files(dir))).status).toBe(201);
      const res = await seed(read(file));
      expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    }
    expect(await count("proposals")).toBe(24);
    expect(
      (
        await t.db
          .prepare("SELECT set_id, count(*) AS n, min(number) AS lo, max(number) AS hi FROM proposals GROUP BY set_id ORDER BY lo")
          .all<Record<string, unknown>>()
      ).results,
    ).toEqual([
      { set_id: "birthday-party", n: 18, lo: 1, hi: 18 },
      { set_id: "lp-national", n: 6, lo: 19, hi: 24 },
    ]);
    const got = await assembleSnapshot(t.db);
    for (const set of oracle.sets) {
      const mine = got.sets.find((s) => s.id === set.id)!;
      expect(mine.proposals.map((p) => p.id)).toEqual(set.proposals.map((p) => p.id));
      for (const p of set.proposals) {
        const q = mine.proposals.find((x) => x.id === p.id)!;
        expect(q.behind, `${set.id}#${p.id}`).toBeUndefined();
        expect(q.edits, `${set.id}#${p.id} edits`).toEqual(p.edits);
        expect([q.title, q.alternatives, q.blanks, q.body], `${set.id}#${p.id} fields`).toEqual([
          p.title,
          p.alternatives,
          p.blanks,
          p.body,
        ]);
      }
    }
    // The national proposals that touch both documents carry both in one revision.
    const docs = (id: string) =>
      one<{ c: string }>("SELECT changes_json AS c FROM proposal_revisions WHERE set_id = 'lp-national' AND proposal_id = ?", id).then(
        (r) => (JSON.parse(r.c) as Array<{ docId: string }>).map((c) => c.docId),
      );
    expect(await docs("4")).toEqual(["bylaws", "special-rules"]);
    expect(await docs("8")).toEqual(["bylaws", "special-rules"]);
  });

  it("another set's proposals can be seeded after the first (the numbers are the instance's, not the set's)", async () => {
    await addSet(t.db, "other");
    expect((await importSet(mini())).status).toBe(201);
    expect((await json(await seed(SEED)))["proposals"]).toEqual([
      { id: "A", number: 1 },
      { id: "A.a1", number: 2 },
    ]);
  });
});

describe("delete-set", () => {
  const FP = "a".repeat(64);
  const del = async (set: string, over: Record<string, unknown> = {}, as = ROOT, d = deps()) =>
    call("/api/admin/delete-set", { set, expectedDataVersion: await version(), ...over }, as, d);
  /** Every table that carries a `set_id`, so a table added later without a delete here fails the test below; the admin log outlives its set. */
  const scoped = async () =>
    (
      await t.db
        .prepare(
          "SELECT m.name AS name FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table' AND p.name = 'set_id' AND m.name <> 'audit_log' ORDER BY m.name",
        )
        .all<{ name: string }>()
    ).results.map((r) => r.name);
  const owned = async (set: string) =>
    Object.fromEntries(
      await Promise.all(
        (await scoped()).map(async (name) => [
          name,
          (await one<{ n: number }>(`SELECT count(*) AS n FROM ${name} WHERE set_id = ?`, set)).n,
        ]),
      ),
    );
  /** One row of each kind the seed does not write, on the set's first proposal and its first document. */
  const fill = async (set: string) => {
    await t.db.prepare("INSERT INTO rankings SELECT id, lower(hex(zeroblob(32))), '[]','[]','now' FROM sets WHERE id = ?").bind(set).run();
    const { id, rev } = await one<{ id: string; rev: number }>(
      "SELECT id, current_rev AS rev FROM proposals WHERE set_id = ? ORDER BY number LIMIT 1",
      set,
    );
    const other = await one<{ id: string }>("SELECT id FROM proposals WHERE set_id = ? AND id <> ? ORDER BY number LIMIT 1", set, id);
    await t.db.prepare("INSERT INTO meeting_now VALUES (?, ?, 'now')").bind(set, id).run();
    const doc = await one<{ id: string; sha: string }>("SELECT id, sha FROM documents WHERE set_id = ? LIMIT 1", set);
    await t.db.batch(
      [
        ["INSERT INTO comments (set_id, proposal_id, author_name, body, created_at) VALUES (?, ?, 'Pat', 'Hm.', 'n')", [set, id]],
        [
          "INSERT INTO editions (set_id, slug, title, designation, published_by_name, published_at, snapshot_json) VALUES (?, 'e', 'E', 'draft', 'Pat', 'n', '{}')",
          [set],
        ],
        [
          "INSERT INTO reviews (set_id, number, state, run_id, model, revs_json, text, started_at, deadline_at, finished_at) VALUES (?, 1, 'done', 'r', 'm', '[]', 'ok', 'n', 'n', 'n')",
          [set],
        ],
        [
          "INSERT INTO passage_ideas (idea_id, set_id, proposal_id, doc_id, base_sha, start_line, end_line, question) VALUES (?, ?, ?, ?, ?, 0, 1, 'Why?')",
          [`i-${set}`, set, id, doc.id, doc.sha],
        ],
        [
          "INSERT INTO passage_suggestions (suggestion_id, set_id, proposal_id, source_rev, doc_id, source_sha, start_line, end_line, excerpt, replacement, author_fingerprint, author_name, created_at) VALUES (?, ?, ?, ?, ?, 'x', 0, 1, 'a', 'b', ?, 'Pat', 'n')",
          [`s-${set}`, set, id, rev, doc.id, FP],
        ],
        ["INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES (?, ?, ?, 'n')", [set, other.id, id]],
        [
          "INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, created_at) VALUES (?, ?, ?, 'Pat', 'n')",
          [set, other.id, FP],
        ],
        [
          "INSERT INTO status_events (set_id, proposal_id, status_id, recorder_name, created_at) VALUES (?, ?, 'discussing', 'Pat', 'n')",
          [set, id],
        ],
        [
          "INSERT INTO report_rationales (set_id, proposal_id, decision_id, bound_rev, heading, text, submitter_name, submitted_at) VALUES (?, ?, (SELECT max(id) FROM status_events), ?, 'H', 'T', 'Pat', 'n')",
          [set, id, rev],
        ],
        ["INSERT OR IGNORE INTO snapshot_paths (set_id, id, path) VALUES (?, ?, '/x')", [set, id]],
        [
          "INSERT OR IGNORE INTO snapshot_edits (set_id, proposal_id, rev, doc_id, edits_json, eol) VALUES (?, ?, ?, ?, '[]', 1)",
          [set, id, rev, doc.id],
        ],
      ].map(([sql, params]) => t.db.prepare(sql as string).bind(...(params as unknown[]))),
    );
  };
  const both = async () => {
    for (const [dir, file] of [
      ["birthday-party", "seed/birthday-party-2027.yml"],
      ["lp-national", "seed/lp-national-2026-test.yml"],
    ] as const) {
      expect((await importSet(files(dir))).status).toBe(201);
      expect((await seed(read(file))).status).toBe(201);
      await fill(dir);
    }
  };
  const exists = async (set: string) => (await t.db.prepare("SELECT 1 AS ok FROM sets WHERE id = ?").bind(set).first()) !== null;

  it("removes the set and every row it owns, and leaves the other set as it was", async () => {
    await both();
    await t.db.prepare("UPDATE members SET founding = 'birthday-party' WHERE name = 'Pat Member'").run();
    const before = { gone: await owned("birthday-party"), kept: await owned("lp-national") };
    for (const [table, n] of Object.entries(before.gone))
      if (table !== "member_roles") expect(n, `${table} has a row to delete`).toBeGreaterThan(0);
    const was = await version();
    const res = await del("birthday-party");
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, set: "birthday-party", dataVersion: was + 1 });
    expect(await exists("birthday-party")).toBe(false);
    expect(Object.values(await owned("birthday-party")).every((n) => n === 0)).toBe(true);
    expect(await owned("lp-national")).toEqual(before.kept);
    expect(await exists("lp-national")).toBe(true);
    expect((await one<{ founding: string | null }>("SELECT founding FROM members WHERE name = 'Pat Member'")).founding).toBeNull();
    expect(await version()).toBe(was + 1);
  });

  it("can be imported again afterwards", async () => {
    expect((await importSet(files("birthday-party"))).status).toBe(201);
    expect((await del("birthday-party")).status).toBe(201);
    expect((await importSet(files("birthday-party"))).status).toBe(201);
    expect(await exists("birthday-party")).toBe(true);
  });

  it("refuses while anyone still holds a role in the set (409 has-people) and changes nothing", async () => {
    expect((await importSet(mini())).status).toBe(201);
    await makeChair();
    const was = await version();
    const res = await del("mini");
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("has-people");
    expect(await exists("mini")).toBe(true);
    expect(await count("member_roles")).toBe(1);
    expect(await version()).toBe(was);
  });

  it("answers an unknown set with 404 and a malformed body with 400", async () => {
    expect((await importSet(mini())).status).toBe(201);
    expect((await del("nowhere")).status).toBe(404);
    for (const over of [
      { set: 3 },
      { set: "Not A Set" },
      { expectedDataVersion: "1" },
      { expectedDataVersion: 1.5 },
      { expectedDataVersion: undefined },
    ])
      expect((await del("mini", over)).status).toBe(400);
    expect(await exists("mini")).toBe(true);
  });

  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
  ])("refuses %s who is not an admin (403) before reading the body", async (_, as) => {
    expect((await importSet(mini())).status).toBe(201);
    await makeChair();
    expect((await call("/api/admin/delete-set", {}, as)).status).toBe(403);
    expect((await del("mini", {}, as)).status).toBe(403);
    expect(await exists("mini")).toBe(true);
  });

  it("refuses a record that moved since the admin looked (409) and changes nothing", async () => {
    expect((await importSet(mini())).status).toBe(201);
    const seen = await version();
    expect((await seed(SEED)).status).toBe(201);
    const res = await del("mini", { expectedDataVersion: seen });
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("conflict");
    expect(await exists("mini")).toBe(true);
    expect(await count("proposals")).toBe(2);
  });

  it("a moved record is told before has-people, so nothing downstream runs against a record the admin never saw", async () => {
    expect((await importSet(mini())).status).toBe(201);
    await makeChair();
    const seen = await version();
    expect((await seed(SEED)).status).toBe(201);
    const res = await del("mini", { expectedDataVersion: seen });
    expect([res.status, (await json(res))["error"]]).toEqual([409, "conflict"]);
    expect(await exists("mini")).toBe(true);
    expect(await count("member_roles")).toBe(1);
  });

  it("a person given a role after sign-in was read is a conflict (409 has-people), and the set stays", async () => {
    expect((await importSet(mini())).status).toBe(201);
    const raced = afterBatch(t.db, 1, () => makeChair());
    const res = await del("mini", {}, ROOT, deps({ db: raced }));
    expect([res.status, (await json(res))["error"]]).toEqual([409, "has-people"]);
    expect(await exists("mini")).toBe(true);
  });

  it("an admin demoted after sign-in was read is refused (403) and nothing is deleted", async () => {
    expect((await importSet(mini())).status).toBe(201);
    const raced = afterBatch(t.db, 1, () => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
    expect((await del("mini", {}, ROOT, deps({ db: raced }))).status).toBe(403);
    expect(await exists("mini")).toBe(true);
  });
});
