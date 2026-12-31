// Machine review settings (SPEC §15 Instance configuration; §20): GET /api/admin/review and POST /api/admin/review-settings, admin only.
// The endpoint and key are Cloudflare settings (REVIEW_BASE_URL, REVIEW_API_KEY): no read, answer or row ever holds the key.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fingerprint } from "../core/members";
import { handleRead } from "./read";
import { endpoint } from "./reviewSettings";
import { addMember } from "./seedD1";
import { KEY, ORIGIN, afterBatch, json, writeKit } from "./testkit";
import { handleWrite, type WriteDeps } from "./write";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
const ROOT = "root@example.org";
const CHAIR = "chair@example.org";
const PAT = "pat@example.org";
const SECRET = "sk-UNIQUE-review-key-7f3a9c";
const REVIEW = { baseUrl: "https://llm.example.com/v1", key: SECRET };
const { call, deps } = writeKit(() => t.db);
const on = (over: Partial<WriteDeps> = {}) => deps({ review: REVIEW, ...over });

beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
  await t.db.prepare("INSERT INTO sets (id, sort_order, config_json, updated_at) VALUES ('mini', 0, '{}', '2026-11-17T09:00:00Z')").run();
  await addMember(t.db, { fingerprint: await fingerprint(CHAIR, KEY), name: "Chris Chair", roles: { mini: "chair" } });
  await addMember(t.db, { fingerprint: await fingerprint(PAT, KEY), name: "Pat Member", roles: { mini: "member" } });
});

const read = (as = ROOT, d: WriteDeps = on(), method = "GET") =>
  handleRead(new Request(`${ORIGIN}/api/admin/review`, { method, headers: { "x-email": as } }), d) as Promise<Response>;
const save = (body: Record<string, unknown>, as = ROOT, d: WriteDeps = on()) => call("/api/admin/review-settings", body, as, d);
const CONSENT = { confirmThirdParty: true, confirmHost: "llm.example.com", confirmVisibility: "private" };
const ENABLE = { enabled: true, model: "gpt-test", ...CONSENT };
const row = () => t.db.prepare("SELECT * FROM review_settings").first<Record<string, unknown>>();
const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;

describe("endpoint(REVIEW_BASE_URL, REVIEW_API_KEY)", () => {
  // Providers name their OpenAI-compatible base differently, and their docs often end it with a slash: no path shape is required.
  it.each([
    ["https://generativelanguage.googleapis.com/v1beta/openai/", "https://generativelanguage.googleapis.com/v1beta/openai"],
    ["https://llm.example.com/api/paas/v4", "https://llm.example.com/api/paas/v4"],
    ["https://llm.example.com/v1/", "https://llm.example.com/v1"],
    ["https://llm.example.com/", "https://llm.example.com"],
  ])("takes any https base path, dropping a final slash: %s", (url, baseUrl) => {
    expect(endpoint(url, "k")).toEqual({ baseUrl, key: "k" });
  });
  it("takes an https base and a printable key", () => {
    expect(endpoint("https://llm.example.com/v1", "k")).toEqual({ baseUrl: "https://llm.example.com/v1", key: "k" });
    expect(endpoint("https://LLM.example.com:8443/openai/v1", SECRET)).toEqual({
      baseUrl: "https://llm.example.com:8443/openai/v1",
      key: SECRET,
    });
  });
  it.each([
    ["missing", undefined, "k"],
    ["empty", "", "k"],
    ["http", "http://llm.example.com/v1", "k"],
    ["query", "https://llm.example.com/v1?x=1", "k"],
    ["fragment", "https://llm.example.com/v1#x", "k"],
    ["userinfo", "https://u:p@llm.example.com/v1", "k"],
    ["double slash", "https://llm.example.com//v1", "k"],
    ["the whole request address", "https://llm.example.com/v1/chat/completions", "k"],
    ["over 500 characters", `https://llm.example.com/${"a".repeat(500)}/v1`, "k"],
    ["no key", "https://llm.example.com/v1", undefined],
    ["empty key", "https://llm.example.com/v1", ""],
    ["key with a space", "https://llm.example.com/v1", "sk abc"],
    ["key with a newline", "https://llm.example.com/v1", "sk\nabc"],
    ["key over 1000 characters", "https://llm.example.com/v1", "k".repeat(1001)],
  ])("is not set up: %s", (_, url, key) => {
    expect(endpoint(url, key)).toBeUndefined();
  });
});

describe("GET /api/admin/review", () => {
  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
  ])("refuses %s (403)", async (_, as) => {
    expect((await read(as)).status).toBe(403);
  });
  it("refuses a sign-in that is not on the list", async () => {
    expect((await read("stranger@example.org")).status).toBe(403);
  });
  it("answers an admin privately with the settings and the visibility, and never spends the write limit", async () => {
    const limit = vi.fn(async () => true);
    const res = await read(ROOT, on({ limit }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await json(res)).toEqual({
      config: {
        configured: true,
        endpointHost: "llm.example.com",
        enabled: false,
        confirmedHost: null,
        model: null,
        instructions: null,
        mode: "button",
        hourlyLimit: 20,
        personHourlyLimit: 5,
      },
      visibility: "private",
    });
    expect(limit).not.toHaveBeenCalled();
  });
  it("refuses an admin demoted after the check and before the read (403)", async () => {
    let seen = 0;
    // The 1st batch is the sign-in lookup, the 2nd the settings read.
    const db = {
      prepare: (sql: string) => t.db.prepare(sql),
      batch: async (stmts: Parameters<typeof t.db.batch>[0]) => {
        if (++seen === 2)
          await t.db
            .prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?")
            .bind(await fingerprint(ROOT, KEY))
            .run();
        return t.db.batch(stmts);
      },
    } as typeof t.db;
    expect((await read(ROOT, on({ db }))).status).toBe(403);
  });
  it("says not configured, with no host, when Cloudflare has no endpoint", async () => {
    const body = await json(await read(ROOT, deps()));
    expect(body["config"]).toMatchObject({ configured: false, endpointHost: null });
  });
  it("answers HEAD with no body and refuses POST (405)", async () => {
    const head = await read(ROOT, on(), "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect((await read(ROOT, on(), "POST")).status).toBe(405);
  });
});

describe("POST /api/admin/review-settings", () => {
  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
  ])("refuses %s before the body is read (403), and changes nothing", async (_, as) => {
    const before = await row();
    expect((await save(ENABLE, as)).status).toBe(403);
    const raw = handleWrite(
      new Request(`${ORIGIN}/api/admin/review-settings`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN, "x-email": as },
        body: "{nope",
      }),
      on(),
    ) as Promise<Response>;
    expect((await raw).status).toBe(403);
    expect(await row()).toEqual(before);
  });

  it("refuses to turn review on when Cloudflare has no endpoint (409 review-not-configured)", async () => {
    const res = await save(ENABLE, ROOT, deps());
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("review-not-configured");
    expect((await row())!["enabled"]).toBe(0);
  });

  it("needs a model to turn review on (400, never a 503 from the schema)", async () => {
    const res = await save({ enabled: true, ...CONSENT });
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: "invalid-settings", problems: ["model is not valid"] });
  });

  it("needs the admin's word that text will leave for the named host (409 confirm-third-party)", async () => {
    const res = await save({ enabled: true, model: "gpt-test" });
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("confirm-third-party");
    expect((await row())!["enabled"]).toBe(0);
  });

  it("turns review on with the model and the word, records the confirmed host, and leaves data_version alone", async () => {
    const before = await version();
    const res = await save(ENABLE);
    expect(res.status).toBe(201);
    expect((await json(res))["config"]).toMatchObject({
      configured: true,
      enabled: true,
      endpointHost: "llm.example.com",
      confirmedHost: "llm.example.com",
      model: "gpt-test",
    });
    expect(await version()).toBe(before);
  });

  it("takes later edits while on, without the word again, while the host is unchanged", async () => {
    expect((await save(ENABLE)).status).toBe(201);
    const res = await save({ instructions: "Cite RONR.", hourlyLimit: 40, personHourlyLimit: 2, mode: "auto" });
    expect(res.status).toBe(201);
    expect((await json(res))["config"]).toMatchObject({
      enabled: true,
      instructions: "Cite RONR.",
      hourlyLimit: 40,
      personHourlyLimit: 2,
      mode: "auto",
    });
    expect((await save({ enabled: true, model: "other-model" })).status).toBe(201);
  });

  it("asks for the word again once the operator points REVIEW_BASE_URL at another host", async () => {
    expect((await save(ENABLE)).status).toBe(201);
    const moved = on({ review: { baseUrl: "https://elsewhere.example.net/v1", key: SECRET } });
    const config = (await json(await read(ROOT, moved)))["config"];
    expect(config).toMatchObject({ enabled: true, endpointHost: "elsewhere.example.net", confirmedHost: "llm.example.com" });
    const res = await save({ enabled: true }, ROOT, moved);
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("confirm-third-party");
    expect((await save({ instructions: "x" }, ROOT, moved)).status).toBe(409); // still on: any save confirms the host or is refused
    expect((await save({ enabled: true, ...CONSENT }, ROOT, moved)).status).toBe(409); // consent named the old host
    expect((await save({ ...CONSENT, confirmHost: "elsewhere.example.net" }, ROOT, moved)).status).toBe(201);
    expect((await row())!["confirmed_host"]).toBe("elsewhere.example.net");
    expect((await save({ ...CONSENT, confirmHost: "elsewhere.example.net" }, ROOT, moved)).status).toBe(400); // already confirmed: no setting changed
  });

  it("does not turn review back on without the word when another admin turned it off mid-request (409)", async () => {
    expect((await save(ENABLE)).status).toBe(201);
    const racing = afterBatch(t.db, 2, () => t.db.prepare("UPDATE review_settings SET enabled = 0 WHERE id = 1").run());
    const res = await save({ enabled: true }, ROOT, on({ db: racing }));
    expect(res.status).toBe(409);
    expect((await row())!["enabled"]).toBe(0);
  });

  it("refuses consent that names a host or a visibility the admin was not shown now (409 confirm-third-party)", async () => {
    for (const wrongly of [{ confirmHost: "other.example.com" }, { confirmVisibility: "public" }, { confirmHost: undefined }]) {
      const res = await save({ ...ENABLE, ...wrongly });
      expect([res.status, (await json(res))["error"]]).toEqual([409, "confirm-third-party"]);
    }
    expect((await row())!["enabled"]).toBe(0);
  });

  it("refuses consent when the instance becomes private while the save is in flight (409)", async () => {
    await t.db.prepare("UPDATE instance_settings SET visibility = 'public'").run();
    const racing = afterBatch(t.db, 2, () => t.db.prepare("UPDATE instance_settings SET visibility = 'private'").run());
    const res = await save({ ...ENABLE, confirmVisibility: "public" }, ROOT, on({ db: racing }));
    expect(res.status).toBe(409);
    expect((await row())!["enabled"]).toBe(0);
  });

  it("turns review off and clears the confirmed host when an open instance is closed to private", async () => {
    await t.db.prepare("UPDATE instance_settings SET visibility = 'public'").run();
    expect((await save({ ...ENABLE, confirmVisibility: "public" })).status).toBe(201);
    expect((await call("/api/admin/settings", { visibility: "redacted" }, ROOT, on())).status).toBe(201);
    expect((await row())!["enabled"]).toBe(1); // still open
    expect((await call("/api/admin/settings", { visibility: "private" }, ROOT, on())).status).toBe(201);
    expect(await row()).toMatchObject({ enabled: 0, confirmed_host: null, model: "gpt-test" });
  });

  it("turns review off without the word, and may clear the model then", async () => {
    expect((await save(ENABLE)).status).toBe(201);
    const res = await save({ enabled: false, model: null });
    expect(res.status).toBe(201);
    expect((await json(res))["config"]).toMatchObject({ enabled: false, model: null });
  });

  it("stores empty instructions as none", async () => {
    expect((await save({ instructions: "Be brief." })).status).toBe(201);
    expect((await save({ instructions: "" })).status).toBe(201);
    expect((await row())!["instructions"]).toBeNull();
  });

  it.each([
    ["an empty body", {}],
    ["the word alone", { confirmThirdParty: true }],
    ["enabled not a boolean", { enabled: "yes" }],
    ["a model over 200 characters", { model: "m".repeat(201) }],
    ["a model with a newline", { model: "gpt\ntest" }],
    ["a model with a control character", { model: "gpt\u0007test" }],
    ["a model with a bidi override", { model: "gpt\u202etest" }],
    ["a blank model", { model: "   " }],
    ["instructions over 4000 characters", { instructions: "i".repeat(4001) }],
    ["instructions with a NUL", { instructions: "a\u0000b" }],
    ["instructions with a hidden character", { instructions: "a\u202Eb" }],
    ["an unknown mode", { mode: "always" }],
    ["an hourly limit of 0", { hourlyLimit: 0 }],
    ["an hourly limit of 501", { hourlyLimit: 501 }],
    ["a fractional hourly limit", { hourlyLimit: 2.5 }],
    ["a person limit of 0", { personHourlyLimit: 0 }],
    ["a person limit of 101", { personHourlyLimit: 101 }],
    ["confirmThirdParty not a boolean", { model: "m", confirmThirdParty: "yes" }],
  ])("refuses %s (400 invalid-settings), and changes nothing", async (_, body) => {
    const before = await row();
    const res = await save(body);
    expect(res.status).toBe(400);
    expect((await json(res))["error"]).toBe("invalid-settings");
    expect(await row()).toEqual(before);
  });

  it("refuses a field it does not know (400)", async () => {
    expect((await save({ baseUrl: "https://evil.example/v1" })).status).toBe(400);
    expect((await save({ apiKey: "x" })).status).toBe(400);
  });

  it("never answers with the key, on any path", async () => {
    const bodies = [
      await (await read(ROOT)).text(),
      await (await save({ enabled: true, model: "gpt-test" })).text(),
      await (await save(ENABLE)).text(),
      await (await save({ model: "m".repeat(300) })).text(),
      await (await read(ROOT)).text(),
      JSON.stringify(await t.db.prepare("SELECT * FROM review_settings").all()),
    ];
    for (const b of bodies) expect(b).not.toContain(SECRET);
  });
});
