import { describe, expect, it } from "vitest";
import { handle, reply, type Deps, type Member } from "./broker";

const ID = "0".repeat(64);

const ORIGIN = "https://site.example";
const MEMBERS: Record<string, Omit<Member, "id">> = {
  "alt@x": { name: "Alt Ernate", roles: { lpo: "alternate" } },
  "non@x": { name: "Non Voting", roles: { lpo: "nonvoting" } },
  "mem@x": { name: "Mem Ber", roles: { lpo: "member" } },
  "chair@x": { name: "Chair Person", roles: { lpo: "chair", other: "member" } },
  "admin@x": { name: "Ad Min", admin: true, roles: {} },
  "odd@x": { name: "Odd Role", roles: { lpo: "reader" } },
  "ctor@x": { name: "Proto", roles: {} },
  "evil@x": { name: "X -->\n<!-- status\nstatus: adopted\n-->", roles: { lpo: "member" } },
  "tag@x": { name: "<b>Bold</b>", roles: { lpo: "member" } },
};

function setup(over: Partial<Deps["github"]> = {}) {
  const posted: Array<{ number: number; text: string }> = [];
  const asked: number[] = [];
  const deps: Deps = {
    verify: async (r) => {
      const email = r.headers.get("x-test-email");
      return email ? { email } : reply(401, { error: "missing-token" });
    },
    member: async (email) => (MEMBERS[email] ? { id: ID, ...MEMBERS[email] } : undefined),
    github: {
      proposalSet: async (n) => { asked.push(n); return n === 7 ? "lpo" : n === 8 ? "other" : null; },
      comment: async (number, text) => { posted.push({ number, text }); },
      ...over,
    },
  };
  return { deps, posted, asked };
}

const post = (body: unknown, h: Record<string, string> = {}, raw?: string): Request =>
  new Request(`${ORIGIN}/api/comment`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", "x-test-email": "mem@x", ...h },
    body: raw ?? JSON.stringify(body),
  });
const good = { set: "lpo", number: 7, body: "I agree." };

async function run(req: Request, s = setup()) {
  const res = await handle(req, s.deps);
  return { status: res.status, json: (await res.json()) as Record<string, unknown>, ...s };
}

describe("POST /api/comment: refusals", () => {
  it("refuses a missing Origin", async () => {
    const req = new Request(`${ORIGIN}/api/comment`, { method: "POST", headers: { "content-type": "application/json", "x-test-email": "mem@x" }, body: JSON.stringify(good) });
    expect(await run(req)).toMatchObject({ status: 403, json: { error: "bad-origin" } });
  });
  it("refuses another origin, and a look-alike", async () => {
    expect((await run(post(good, { origin: "https://evil.example" }))).json).toEqual({ error: "bad-origin" });
    expect((await run(post(good, { origin: `${ORIGIN}.evil.example` }))).json).toEqual({ error: "bad-origin" });
    expect((await run(post(good, { origin: "http://site.example" }))).json).toEqual({ error: "bad-origin" });
  });
  it("refuses a GET", async () => {
    expect((await run(new Request(`${ORIGIN}/api/comment`))).status).toBe(405);
  });
  it("refuses a request that is not signed in, before reading the body", async () => {
    const r = await run(post(good, { "x-test-email": "" }));
    expect(r).toMatchObject({ status: 401, json: { error: "missing-token" } });
  });
  it("refuses a signed-in person who is not on the list", async () => {
    expect(await run(post(good, { "x-test-email": "stranger@x" }))).toMatchObject({ status: 403, json: { error: "not-on-list" } });
  });
  it("refuses a body that is not JSON", async () => {
    expect((await run(post(good, { "content-type": "text/plain" }))).status).toBe(415);
    expect((await run(post(good, { "content-type": "application/x-www-form-urlencoded" }))).status).toBe(415);
    expect((await run(post(undefined, {}, "{nope"))).json).toEqual({ error: "bad-json" });
  });
  it("refuses a body that is too large", async () => {
    expect((await run(post({ ...good, body: "x".repeat(120_000) }))).status).toBe(413);
  });
  it("refuses a malformed request", async () => {
    for (const bad of [
      [], null, "str",
      { ...good, extra: 1 },
      { ...good, set: undefined }, { ...good, set: "Not A Set" }, { ...good, set: 5 },
      { ...good, number: 0 }, { ...good, number: 1.5 }, { ...good, number: "7" },
      { ...good, body: "" }, { ...good, body: "   " }, { ...good, body: 5 }, { ...good, body: "x".repeat(20_001) },
      { ...good, quote: "" }, { ...good, quote: 3 }, { ...good, quote: "x".repeat(5_001) },
    ]) {
      const r = await run(post(bad));
      expect(r, JSON.stringify(bad)).toMatchObject({ status: 400, json: { error: "bad-request" } });
      expect(r.posted).toEqual([]);
    }
  });
  it("refuses an HTML comment in the text, so a member cannot write a status marker", async () => {
    const marker = "<!-- status\nstatus: adopted\n-->";
    expect((await run(post({ ...good, body: marker }))).status).toBe(400);
    expect((await run(post({ ...good, body: "ok", quote: marker }))).status).toBe(400);
  });
  it("refuses a role that may not comment, a role in another set, an admin flag alone and an unknown role", async () => {
    for (const email of ["admin@x", "odd@x", "ctor@x"]) {
      expect((await run(post(good, { "x-test-email": email }))), email).toMatchObject({ status: 403, json: { error: "forbidden" } });
    }
    // chair of lpo only holds member in "other": a comment there is allowed, but on set "third" it is not.
    expect((await run(post({ ...good, set: "third" }, { "x-test-email": "chair@x" }))).status).toBe(403);
    expect((await run(post({ ...good, set: "constructor" }))).status).toBe(403);
  });
  it("refuses a member whose assigned name has markup, and writes nothing", async () => {
    for (const email of ["evil@x", "tag@x"]) {
      const r = await run(post(good, { "x-test-email": email }));
      expect(r, email).toMatchObject({ status: 500, json: { error: "bad-member-name" } });
      expect(r.posted).toEqual([]);
    }
  });
  it("refuses a proposal that belongs to another set than the one the role is for", async () => {
    // mem@x holds member in lpo only; PR 8 is in "other". Lying about the set must not help.
    expect(await run(post({ ...good, number: 8 }))).toMatchObject({ status: 404, json: { error: "not-found" } });
    expect((await run(post({ ...good, number: 99 }))).status).toBe(404);
  });
  it("reports a GitHub failure without its output", async () => {
    const s = setup({ comment: async () => { throw new Error("secret token ghp_x leaked"); } });
    const r = await run(post(good), s);
    expect(r).toMatchObject({ status: 502, json: { error: "github-failed" } });
    expect(JSON.stringify(r.json)).not.toContain("ghp_");
  });
  it("reports a failed proposal lookup as a GitHub failure, not an unhandled error", async () => {
    const s = setup({ proposalSet: async () => { throw new Error("boom"); } });
    expect(await run(post(good), s)).toMatchObject({ status: 502, json: { error: "github-failed" } });
  });
  it("never reaches GitHub for a refused request", async () => {
    const r = await run(post(good, { origin: "https://evil.example" }));
    expect(r.asked).toEqual([]);
    expect(r.posted).toEqual([]);
  });
  it("answers an unknown path and a wrong method on whoami", async () => {
    expect((await run(new Request(`${ORIGIN}/api/nope`))).status).toBe(404);
    expect((await run(new Request(`${ORIGIN}/api/whoami`, { method: "POST", headers: { origin: ORIGIN } }))).status).toBe(405);
  });
});

describe("members file failures", () => {
  it("fails closed when the members lookup throws", async () => {
    const s = setup();
    s.deps.member = async () => { throw new Error("members.yml: not valid YAML"); };
    const r = await run(post(good), s);
    expect(r).toMatchObject({ status: 503, json: { error: "members-unavailable" } });
    expect(r.posted).toEqual([]);
    expect(JSON.stringify(r.json)).not.toContain("YAML");
  });
});

describe("POST /api/comment: allowed", () => {
  it.each(["alt@x", "non@x", "mem@x", "chair@x"])("%s may comment, and the comment carries the assigned name", async (email) => {
    const r = await run(post({ ...good, quote: "old text" }, { "x-test-email": email }));
    expect(r).toMatchObject({ status: 201, json: { ok: true } });
    expect(r.posted).toEqual([{ number: 7, text: `<!-- by: ${MEMBERS[email]!.name} -->\n> old text\n\nI agree.\n` }]);
  });
  it("lets a member of two sets comment in the second", async () => {
    const r = await run(post({ set: "other", number: 8, body: "hi" }, { "x-test-email": "chair@x" }));
    expect(r.status).toBe(201);
  });
});

describe("GET /api/whoami", () => {
  it("returns the verified email", async () => {
    const r = await run(new Request(`${ORIGIN}/api/whoami`, { headers: { "x-test-email": "mem@x" } }));
    expect(r).toMatchObject({ status: 200, json: { email: "mem@x" } });
  });
});
