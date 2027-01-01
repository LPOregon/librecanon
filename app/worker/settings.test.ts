// POST /api/admin/settings (SPEC §7, §15 Instance configuration, Visibility): admin only, every field validated before anything is
// written, one statement that also moves data_version, and the organization and branding in the snapshot.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { redactSnapshot } from "../core/redact";
import { handleRead } from "./read";
import { assembleSnapshot } from "./snapshot";
import { addMember } from "./seedD1";
import { KEY, NOW, ORIGIN, afterBatch, json, writeKit } from "./testkit";
import { handleWrite } from "./write";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
const ROOT = "root@example.org";
const CHAIR = "chair@example.org";
const PAT = "pat@example.org";
const { call, deps } = writeKit(() => t.db);

beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
  expect((await call("/api/admin/import-set", { config: CONFIG, files: { "bylaws.md": "# B\n\nOne.\n" } }, ROOT)).status).toBe(201);
  await addMember(t.db, { fingerprint: await fingerprint(CHAIR, KEY), name: "Chris Chair", roles: { mini: "chair" } });
  await addMember(t.db, { fingerprint: await fingerprint(PAT, KEY), name: "Pat Member", roles: { mini: "member" } });
});
const CONFIG = `v: 2
id: mini
name: Mini
short: M
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template: []
`;
const settings = (body: Record<string, unknown>, as = ROOT, d = deps()) => call("/api/admin/settings", body, as, d);
const row = async () =>
  t.db
    .prepare("SELECT visibility, easter_eggs, organization_json, branding_json, minority_report_json, data_version FROM instance_settings")
    .first<Record<string, unknown>>();
const snapshot = () => assembleSnapshot(t.db, { now: () => NOW });

describe("who may change settings", () => {
  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
  ])("refuses %s, and changes nothing", async (_, as) => {
    const before = await row();
    expect((await settings({ easterEggs: false }, as)).status).toBe(403);
    expect(await row()).toEqual(before);
  });

  it("answers a non-admin with 403 before it reads or validates the body", async () => {
    expect((await settings({ visibility: "nonsense" }, PAT)).status).toBe(403);
    expect((await settings({ visibility: "nonsense" })).status).toBe(400);
    const post = (as: string) =>
      handleWrite(
        new Request(`${ORIGIN}/api/admin/settings`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN, "x-email": as },
          body: "{nope",
        }),
        deps(),
      ) as Promise<Response>;
    expect((await post(PAT)).status).toBe(403); // not even parsed
    expect((await post(ROOT)).status).toBe(400);
  });

  it("an admin demoted after the sign-in is refused (403) and nothing is written", async () => {
    const before = await row();
    const raced = afterBatch(t.db, 1, () => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
    expect((await settings({ easterEggs: false }, ROOT, deps({ db: raced }))).status).toBe(403);
    expect(await row()).toEqual(before);
  });
});

describe("what it changes", () => {
  it("sets each field, keeps the ones not sent, and moves data_version by one", async () => {
    const before = await row();
    const res = await settings({
      easterEggs: false,
      organization: { name: "Mini Party", short: "MP", url: "https://mini.example.org/about" },
      branding: { title: "Mini Rules", accent: "#1a2b3c", logo: "/logo.svg" },
      minorityReport: { allowed: false, minSigners: 3, basis: "Bylaws Art. 5" },
    });
    expect(res.status).toBe(201);
    const after = await row();
    expect(after).toEqual({
      visibility: "private",
      easter_eggs: 0,
      organization_json: '{"name":"Mini Party","short":"MP","url":"https://mini.example.org/about"}',
      branding_json: '{"title":"Mini Rules","accent":"#1a2b3c","logo":"/logo.svg"}',
      minority_report_json: '{"allowed":false,"minSigners":3,"basis":"Bylaws Art. 5"}',
      data_version: (before!["data_version"] as number) + 1,
    });
    expect(await json(res)).toMatchObject({
      ok: true,
      dataVersion: after!["data_version"],
      settings: {
        visibility: "private",
        easterEggs: false,
        organization: { name: "Mini Party" },
        branding: { accent: "#1a2b3c" },
        minorityReport: { allowed: false, minSigners: 3 },
      },
    });
  });

  it("takes an http url, and stores the form a browser would navigate to", async () => {
    expect((await settings({ organization: { url: "http://mini.example.org" } })).status).toBe(201);
    expect((await row())!["organization_json"]).toBe('{"url":"http://mini.example.org/"}');
  });

  it("keeps the instance's time zone, last of the organization's fields", async () => {
    await settings({ organization: { timeZone: "America/Los_Angeles", name: "Mini Party" } });
    expect((await row())!["organization_json"]).toBe('{"name":"Mini Party","timeZone":"America/Los_Angeles"}');
    for (const timeZone of ["+05:00", "", "Mars/Base", "America/Los Angeles", "UTC'", `America/${"a".repeat(64)}`, 5])
      expect([timeZone, await json(await settings({ organization: { timeZone } }))]).toEqual([
        timeZone,
        { error: "invalid-settings", problems: ["organization.timeZone is not valid"] },
      ]);
  });

  it("names the field that is wrong, so a refused save says why", async () => {
    const res = await settings({ organization: { name: "Mini", url: "javascript:alert(1)" } });
    expect([res.status, await json(res)]).toEqual([400, { error: "invalid-settings", problems: ["organization.url is not valid"] }]);
    expect(await json(await settings({ branding: { accent: "red" } }))).toMatchObject({ problems: ["branding.accent is not valid"] });
    expect(await json(await settings({ minorityReport: { allowed: true, minSigners: 0 } }))).toMatchObject({
      problems: ["minorityReport.minSigners is not valid"],
    });
  });

  it("changes one field and leaves the others as they were", async () => {
    await settings({ organization: { name: "Mini Party" } });
    const before = await row();
    expect((await settings({ easterEggs: false })).status).toBe(201);
    expect(await row()).toEqual({ ...before, easter_eggs: 0, data_version: (before!["data_version"] as number) + 1 });
  });

  it("replaces an object whole, so an empty one clears it", async () => {
    await settings({ organization: { name: "Mini Party", short: "MP" } });
    await settings({ organization: { name: "Other" } });
    expect((await row())!["organization_json"]).toBe('{"name":"Other"}');
    await settings({ organization: {} });
    expect((await row())!["organization_json"]).toBe("{}");
    expect(await snapshot()).not.toHaveProperty("organization");
  });

  it("puts organization and branding in the snapshot, only when set, and only the fields it knows", async () => {
    expect(await snapshot()).not.toHaveProperty("branding");
    await settings({
      organization: { name: "Mini Party", short: "MP", url: "https://mini.example.org" },
      branding: { title: "Mini Rules", accent: "#1a2b3c", logo: "/logo.svg" },
    });
    expect(await snapshot()).toMatchObject({
      organization: { name: "Mini Party", short: "MP", url: "https://mini.example.org/" },
      branding: { title: "Mini Rules", accent: "#1a2b3c", logo: "/logo.svg" },
    });
    // A column written some other way is served only if it passes the same rules: otherwise not at all.
    for (const [org, brand] of [
      ['{"name":"Mini","contact":"someone@example.org"}', '{"internal":1}'],
      ['{"url":"javascript:alert(1)"}', '{"accent":"red;}body{background:url(//x)"}'],
      ["{}", '{"logo":"https://evil.example/l.svg"}'],
    ]) {
      await t.db.prepare("UPDATE instance_settings SET organization_json = ?, branding_json = ?").bind(org, brand).run();
      const s = await snapshot();
      expect(s).not.toHaveProperty("organization");
      expect(s).not.toHaveProperty("branding");
    }
  });

  it("is rebuilt field by field when redacted: a field outside the known ones is not passed on", async () => {
    await settings({ organization: { name: "Mini Party" }, branding: { accent: "#1a2b3c" } });
    const s = await snapshot();
    const loose = {
      ...s,
      organization: { ...s.organization, contact: "someone@example.org" },
      branding: { ...s.branding, owner: "x" },
    } as typeof s;
    expect(redactSnapshot(loose)).toMatchObject({ organization: { name: "Mini Party" }, branding: { accent: "#1a2b3c" } });
    expect(JSON.stringify(redactSnapshot(loose))).not.toMatch(/someone@|owner/);
  });

  it("is served by GET /api/snapshot, redacted instances included, which keeps them (they name an organization, not a person)", async () => {
    await settings({
      visibility: "redacted",
      confirmOpen: true,
      organization: { name: "Mini Party", timeZone: "UTC" },
      branding: { accent: "#1a2b3c" },
    });
    const res = await handleRead(new Request("https://example.org/api/snapshot"), deps());
    expect(await json(res!)).toMatchObject({
      visibility: "redacted",
      organization: { name: "Mini Party", timeZone: "UTC" },
      branding: { accent: "#1a2b3c" },
    });
  });
});

describe("visibility: opening up needs the admin's word, because what was exposed stays exposed (SPEC §15)", () => {
  it.each([
    ["private", "redacted"],
    ["private", "public"],
    ["redacted", "public"],
  ])("%s to %s needs confirmOpen, and without it changes nothing", async (from, to) => {
    await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(from).run();
    const before = await row();
    const res = await settings({ visibility: to });
    expect([res.status, await json(res)]).toEqual([409, { error: "confirm-required" }]);
    expect(await row()).toEqual(before);
    expect((await settings({ visibility: to, confirmOpen: true })).status).toBe(201);
    expect((await row())!["visibility"]).toBe(to);
  });

  it.each([
    ["public", "private"],
    ["public", "redacted"],
    ["redacted", "private"],
    ["private", "private"],
  ])("%s to %s needs no confirmation", async (from, to) => {
    await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(from).run();
    expect((await settings({ visibility: to })).status).toBe(201);
    expect((await row())!["visibility"]).toBe(to);
  });

  it("is a conflict (409) when the visibility changed after the check: the confirmation was for another change", async () => {
    const opened = () => t.db.prepare("UPDATE instance_settings SET visibility = 'public'").run();
    const res = await settings({ visibility: "redacted", confirmOpen: true }, ROOT, deps({ db: afterBatch(t.db, 2, opened) }));
    expect(res.status).toBe(409);
    expect((await row())!["visibility"]).toBe("public");
  });

  it("is not opened by confirmOpen: false", async () => {
    expect((await settings({ visibility: "public", confirmOpen: false })).status).toBe(409);
    expect((await row())!["visibility"]).toBe("private");
  });

  it("takes confirmOpen only with a visibility (400), and ignores it when the change closes", async () => {
    expect((await settings({ confirmOpen: true, easterEggs: false })).status).toBe(400);
    await t.db.prepare("UPDATE instance_settings SET visibility = 'public'").run();
    expect((await settings({ visibility: "private", confirmOpen: true })).status).toBe(201);
  });

  it("a change that closes cannot become one that opens: another write closing the instance further after the check is a conflict", async () => {
    await t.db.prepare("UPDATE instance_settings SET visibility = 'public'").run();
    const closed = () => t.db.prepare("UPDATE instance_settings SET visibility = 'private'").run();
    const res = await settings({ visibility: "redacted" }, ROOT, deps({ db: afterBatch(t.db, 2, closed) })); // public -> redacted needs no word; private -> redacted would
    expect(res.status).toBe(409);
    expect((await row())!["visibility"]).toBe("private");
  });
});

describe("what it refuses (400), changing nothing", () => {
  it.each([
    ["no field at all", {}],
    ["a field of its own invention", { easterEggs: false, fingerprint: "x" }],
    ["a visibility that does not exist", { visibility: "open" }],
    ["easter eggs that are text", { easterEggs: "off" }],
    ["an organization that is a list", { organization: [] }],
    ["an organization with an unknown key", { organization: { name: "M", motto: "x" } }],
    ["an organization name the roster would refuse", { organization: { name: "<b>M</b>" } }],
    ["an organization name over 100 characters", { organization: { name: "M".repeat(101) } }],
    ["a short name over 20 characters", { organization: { short: "M".repeat(21) } }],
    ["an organization url that is not http(s)", { organization: { url: "javascript:alert(1)" } }],
    ["an organization url with a password", { organization: { url: "https://user:pw@example.org/" } }],
    ["an organization url that is not a url", { organization: { url: "example.org" } }],
    ["an organization url with a space in it", { organization: { url: "https://example.org/a b" } }],
    ["an organization url past 300 characters", { organization: { url: `https://example.org/${"a".repeat(300)}` } }],
    ["a confirmation that is text", { visibility: "public", confirmOpen: "yes" }],
    ["an organization field that is a number", { organization: { name: 5 } }],
    ["a branding title with a line break", { branding: { title: "a\nb" } }],
    ["an accent that is not #rrggbb", { branding: { accent: "red" } }],
    ["an accent that would reach the stylesheet", { branding: { accent: "#fff; background:url(x)" } }],
    ["a logo on another origin (the CSP allows img from here only)", { branding: { logo: "https://evil.example/l.svg" } }],
    ["a protocol-relative logo", { branding: { logo: "//evil.example/l.svg" } }],
    ["a logo that climbs out", { branding: { logo: "/../secret.svg" } }],
    ["a logo that is a script", { branding: { logo: "javascript:alert(1)" } }],
    ["a logo that is a data URI", { branding: { logo: "data:image/svg+xml,<svg/>" } }],
    ["a logo on the API (a page would call it on every load)", { branding: { logo: "/api/admin/export/start" } }],
    ["an empty accent", { branding: { accent: "" } }],
    ["an organization name with a bidi override", { organization: { name: "\u202eevil" } }],
    ["a branding title with a zero-width space", { branding: { title: "a\u200bb" } }],
    ["a name with a leading space", { organization: { name: " Mini" } }],
    ["a url with backslashes", { organization: { url: "https:\\evil.example" } }],
    ["a url a browser reads with another host", { organization: { url: "https://ok.example\\@evil.example" } }],
    ["a url that is not http(s)", { organization: { url: "ftp://example.org/" } }],
    ["a url with no slashes after the scheme", { organization: { url: "https:evil.example" } }],
    ["a minority report basis with a bidi override", { minorityReport: { allowed: true, minSigners: 1, basis: "a\u202eb" } }],
    ["a minority report basis with a tag", { minorityReport: { allowed: true, minSigners: 1, basis: "<b>x</b>" } }],
    ["a minority report with unknown keys", { minorityReport: { allowed: true, minSigners: 1, signers: 2 } }],
    ["a minority report that needs no signers", { minorityReport: { allowed: true, minSigners: 0 } }],
    ["a minority report that needs 101 signers", { minorityReport: { allowed: true, minSigners: 101 } }],
    ["a minority report whose allowed is text", { minorityReport: { allowed: "yes", minSigners: 1 } }],
    ["a minority report with no allowed", { minorityReport: { minSigners: 1 } }],
    ["a minority report basis with a line break", { minorityReport: { allowed: true, minSigners: 1, basis: "a\nb" } }],
  ])("%s", async (_, body) => {
    const before = await row();
    expect((await settings(body)).status).toBe(400);
    expect(await row()).toEqual(before);
  });
});

describe("the values the form showed", () => {
  /** As the Admin form reads them: from the snapshot. */
  const shown = async () => {
    const now = await snapshot();
    return {
      visibility: now.visibility,
      easterEggs: now.easterEggs,
      organization: now.organization ?? {},
      branding: now.branding ?? {},
      minorityReport: now.minorityReport,
    };
  };

  it("accepts a save that shows the stored values, whatever the order of their fields", async () => {
    expect(
      (await settings({ organization: { name: "Mini Party", short: "MP" }, minorityReport: { allowed: true, minSigners: 2 } })).status,
    ).toBe(201);
    const now = await shown();
    const turned = { ...now, minorityReport: { minSigners: 2, allowed: true }, organization: { short: "MP", name: "Mini Party" } };
    expect((await settings({ easterEggs: false, shown: turned })).status).toBe(201);
  });

  it.each([
    ["who can read", { visibility: "public", confirmOpen: true }],
    ["the organization", { organization: { name: "Mini Party" } }],
    ["the site title", { branding: { title: "Mini" } }],
    ["the minority-report rule", { minorityReport: { allowed: false, minSigners: 3 } }],
    ["the small surprises", { easterEggs: false }],
  ])("refuses a save once %s changed since the form was read, and changes nothing", async (_, change) => {
    const before = await shown();
    expect((await settings(change)).status).toBe(201);
    const held = await row();
    const res = await settings({
      visibility: "private",
      easterEggs: true,
      organization: {},
      branding: {},
      minorityReport: { allowed: true, minSigners: 2 },
      shown: before,
    });
    expect([res.status, (await json(res))["error"]]).toEqual([409, "settings-changed"]);
    expect(await row()).toEqual(held);
  });

  it("answers a save sent again after a lost answer as saved, and writes nothing", async () => {
    const before = await shown();
    const save = { visibility: "private", easterEggs: false, organization: { name: "Mini Party" }, branding: {}, shown: before };
    expect((await settings(save)).status).toBe(201);
    const held = await row();
    expect((await settings(save)).status).toBe(201);
    expect(await row()).toEqual(held);
  });

  it("refuses a save when the settings change between its check and its write", async () => {
    const raced = afterBatch(t.db, 2, () =>
      t.db.prepare("UPDATE instance_settings SET easter_eggs = 0, data_version = data_version + 1 WHERE id = 1").run(),
    );
    const res = await settings(
      { visibility: "private", organization: { name: "Mini Party" }, shown: await shown() },
      ROOT,
      deps({ db: raced }),
    );
    expect(res.status).toBe(409);
    expect((await snapshot()).organization).toBeUndefined();
  });

  it("still takes a save that shows nothing", async () => {
    expect((await settings({ easterEggs: false })).status).toBe(201);
  });
});
