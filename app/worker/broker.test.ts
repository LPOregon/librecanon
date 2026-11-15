import { describe, expect, it } from "vitest";
import { parseStatusComment } from "../src/core/api";
import { toStatusEntry } from "../src/core/harness";
import { buildStatusComment } from "../src/core/statusRecord";
import { handle, reply, type Deps, type Member } from "./broker";
import { ProposeError, type ProposeArgs, type ProposalInfo } from "./proposals";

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

const STATUSES: ProposalInfo["statuses"] = [
  { id: "discussing", applies_to: ["proposal"] },
  { id: "recommended", applies_to: ["proposal"], roles: ["chair"] },
  { id: "pending", applies_to: ["amendment"] },
  { id: "adopted", applies_to: ["amendment"], roles: ["chair"] },
];

const info = (set: string, over: Partial<ProposalInfo> = {}): ProposalInfo => ({
  set, kind: "proposal", open: true, labels: ["status:discussing"], statuses: STATUSES,
  id: "7", cycle: "2027", head: { ref: "lpo/p/7-foo", sha: "0".repeat(40) }, ...over,
});

function setup(over: Partial<Deps["github"]> = {}) {
  const posted: Array<{ number: number; text: string }> = [];
  const asked: number[] = [];
  const synced: Array<{ number: number; add: string[]; remove: string[] }> = [];
  const deps: Deps = {
    verify: async (r) => {
      const email = r.headers.get("x-test-email");
      return email ? { email } : reply(401, { error: "missing-token" });
    },
    member: async (email) => (MEMBERS[email] ? { id: ID, ...MEMBERS[email] } : undefined),
    github: {
      proposal: async (n) => { asked.push(n); return n === 7 ? info("lpo") : n === 8 ? info("other", { labels: [] }) : null; },
      comment: async (number, text) => { posted.push({ number, text }); return { url: "https://github.com/o/r/pull/7#issuecomment-99" }; },
      readProposal: async () => null,
      syncLabels: async (number, add, remove) => { synced.push({ number, add, remove }); },
      propose: async () => ({ number: 7, id: "A", labelSynced: true }),
      ...over,
    },
  };
  return { deps, posted, asked, synced };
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
    const s = setup({ proposal: async () => { throw new Error("boom"); } });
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
    expect(r).toMatchObject({ status: 201, json: { ok: true, url: "https://github.com/o/r/pull/7#issuecomment-99" } });
    expect(r.posted).toEqual([{ number: 7, text: `<!-- by: ${MEMBERS[email]!.name} -->\n> old text\n\nI agree.\n` }]);
  });
  it("lets a member of two sets comment in the second", async () => {
    const r = await run(post({ set: "other", number: 8, body: "hi" }, { "x-test-email": "chair@x" }));
    expect(r.status).toBe(201);
  });
  it("still allows a comment on a closed PR", async () => {
    const s = setup({ proposal: async (n) => (n === 7 ? info("lpo", { open: false }) : null) });
    const r = await run(post(good), s);
    expect(r).toMatchObject({ status: 201, json: { ok: true } });
  });
});

const NOW = new Date("2026-11-13T12:00:00Z");
const spost = (body: unknown, h: Record<string, string> = {}, raw?: string): Request =>
  new Request(`${ORIGIN}/api/status`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", "x-test-email": "mem@x", ...h },
    body: raw ?? JSON.stringify(body),
  });
const sgood = { set: "lpo", number: 7, status: "discussing" };

async function srun(req: Request, s = setup()) {
  const res = await handle(req, s.deps, NOW);
  return { status: res.status, json: (await res.json()) as Record<string, unknown>, ...s };
}

describe("POST /api/status: refusals", () => {
  it("refuses to record a decision before exact-wording binding is supported", async () => {
    const s = setup({ proposal: async () => info("lpo", { statuses: [{ id: "outcome", applies_to: ["proposal"], decided: true }] }) });
    const r = await srun(spost({ ...sgood, status: "outcome" }), s);
    expect(r).toMatchObject({ status: 409, json: { error: "decision-not-supported" } });
    expect(r.posted).toHaveLength(0);
    expect(r.synced).toHaveLength(0);
  });
  it("refuses a missing Origin and a GET", async () => {
    const req = new Request(`${ORIGIN}/api/status`, { method: "POST", headers: { "content-type": "application/json", "x-test-email": "mem@x" }, body: JSON.stringify(sgood) });
    expect(await srun(req)).toMatchObject({ status: 403, json: { error: "bad-origin" } });
    expect((await srun(new Request(`${ORIGIN}/api/status`))).status).toBe(405);
  });
  it("refuses a request that is not signed in, not on the list, or has a bad member name", async () => {
    expect(await srun(spost(sgood, { "x-test-email": "" }))).toMatchObject({ status: 401 });
    expect(await srun(spost(sgood, { "x-test-email": "stranger@x" }))).toMatchObject({ status: 403, json: { error: "not-on-list" } });
    expect(await srun(spost(sgood, { "x-test-email": "tag@x" }))).toMatchObject({ status: 500, json: { error: "bad-member-name" } });
  });
  it("refuses a malformed request", async () => {
    for (const bad of [
      { ...sgood, extra: 1 },
      { ...sgood, by: "Someone Else" },
      { ...sgood, without_objection: true },
      { ...sgood, as_amended: true },
      { ...sgood, reconsiders: "2026-11-01" },
      { ...sgood, roll: [] },
      { ...sgood, set: "Not A Set" },
      { ...sgood, number: 0 },
      { ...sgood, status: 5 },
      { ...sgood, date: "2026-02-30" },
      { ...sgood, date: "2026-11-15" },
      { ...sgood, date: "2026-1-5" },
      { ...sgood, date: "not a date" },
      { ...sgood, note: "" },
      { ...sgood, note: "   " },
      { ...sgood, note: "x".repeat(501) },
      { ...sgood, note: "line one\nline two" },
      { ...sgood, note: "look --> here" },
      { ...sgood, note: "<!-- status" },
      { ...sgood, ballot: "" },
      { ...sgood, ballot: "x".repeat(101) },
      { ...sgood, ballot: "a\nb" },
      { ...sgood, tally: { yes: 5, no: 1 } },
      { ...sgood, tally: { yes: 5, no: 1, abstain: 0, extra: 1 } },
      { ...sgood, tally: { yes: 5.5, no: 1, abstain: 0 } },
      { ...sgood, tally: { yes: 1001, no: 1, abstain: 0 } },
      { ...sgood, tally: { yes: -1, no: 1, abstain: 0 } },
      { ...sgood, tally: "5-1-0" },
      { ...sgood, tally: null },
    ]) {
      const r = await srun(spost(bad));
      expect(r, JSON.stringify(bad)).toMatchObject({ status: 400, json: { error: "bad-request" } });
      expect(r.posted).toEqual([]);
    }
  });
  it("refuses a role that may not record a status", async () => {
    for (const email of ["alt@x", "non@x", "admin@x", "odd@x", "ctor@x"]) {
      expect(await srun(spost(sgood, { "x-test-email": email })), email).toMatchObject({ status: 403, json: { error: "forbidden" } });
    }
  });
  it("refuses a proposal that belongs to another set, or none at all", async () => {
    expect(await srun(spost({ ...sgood, number: 8 }))).toMatchObject({ status: 404, json: { error: "not-found" } });
    expect(await srun(spost({ ...sgood, number: 99 }))).toMatchObject({ status: 404, json: { error: "not-found" } });
  });
  it("refuses a status on a closed PR", async () => {
    const s = setup({ proposal: async () => info("lpo", { open: false }) });
    expect(await srun(spost(sgood), s)).toMatchObject({ status: 409, json: { error: "closed" } });
  });
  it("refuses a status on a merged PR", async () => {
    const s = setup({ proposal: async () => info("lpo", { open: false, labels: [] }) });
    expect(await srun(spost(sgood), s)).toMatchObject({ status: 409, json: { error: "closed" } });
  });
  it("refuses an unknown status and an amendment status on a proposal", async () => {
    expect(await srun(spost({ ...sgood, status: "bogus" }))).toMatchObject({ status: 400, json: { error: "bad-status" } });
    expect(await srun(spost({ ...sgood, status: "pending" }))).toMatchObject({ status: 400, json: { error: "bad-status" } });
    expect(await srun(spost({ ...sgood, status: "" }))).toMatchObject({ status: 400, json: { error: "bad-status" } });
  });
  it("refuses a proposal status on an amendment", async () => {
    const s = setup({ proposal: async () => info("lpo", { kind: "amendment" }) });
    expect(await srun(spost(sgood), s)).toMatchObject({ status: 400, json: { error: "bad-status" } });
  });
  it("refuses a reserved status to a member but allows the chair", async () => {
    expect(await srun(spost({ ...sgood, status: "recommended" }))).toMatchObject({ status: 403, json: { error: "reserved" } });
    const r = await srun(spost({ ...sgood, status: "recommended" }, { "x-test-email": "chair@x" }));
    expect(r).toMatchObject({ status: 201, json: { ok: true } });
  });
  it("reports a GitHub failure without its output", async () => {
    const s = setup({ comment: async () => { throw new Error("secret token ghp_x leaked"); } });
    const r = await srun(spost(sgood), s);
    expect(r).toMatchObject({ status: 502, json: { error: "github-failed" } });
    expect(JSON.stringify(r.json)).not.toContain("ghp_");
  });
  it("reports a failed proposal lookup as a GitHub failure", async () => {
    const s = setup({ proposal: async () => { throw new Error("bad statuses"); } });
    expect(await srun(spost(sgood), s)).toMatchObject({ status: 502, json: { error: "github-failed" } });
  });
});

describe("POST /api/status: allowed", () => {
  it("lets a member record an unreserved status, posting the marker and syncing the labels", async () => {
    const r = await srun(spost({ ...sgood, note: "Reconciles 4.0 and 4.2" }));
    expect(r).toMatchObject({ status: 201, json: { ok: true } });
    expect(r.posted).toEqual([
      { number: 7, text: buildStatusComment("discussing", { date: "2026-11-13", by: "Mem Ber", note: "Reconciles 4.0 and 4.2" }) },
    ]);
    expect(r.synced).toEqual([{ number: 7, add: ["status:discussing"], remove: [] }]);
  });
  it("defaults an absent date to today UTC and allows tomorrow but not the day after", async () => {
    const dated = (date: string) => spost({ ...sgood, date });
    expect((await srun(dated("2026-11-14"))).status).toBe(201);
    const r = await srun(spost({ ...sgood, date: "2026-11-01", tally: { yes: 5, no: 1, abstain: 0 }, ballot: "2026-11 #7" }));
    expect(r.status).toBe(201);
    const parsed = parseStatusComment(r.posted[0]!.text);
    expect(parsed).toMatchObject({ status: "discussing", date: "2026-11-01", by: "Mem Ber", tally: { yes: 5, no: 1, abstain: 0 }, ballot: "2026-11 #7" });
  });
  it("records a marker the reader honors as the App", async () => {
    const r = await srun(spost({ ...sgood, status: "recommended", date: "2026-11-12" }, { "x-test-email": "chair@x" }));
    expect(r.status).toBe(201);
    const entry = toStatusEntry(r.posted[0]!.text, { login: "librecanon-app[bot]", id: 1 }, ["librecanon-app[bot]"]);
    expect(entry).toMatchObject({ status: "recommended", date: "2026-11-12", by: { name: "Chair Person", verified: false } });
  });
  it("removes a stale status label when the status changes", async () => {
    const s = setup({ proposal: async () => info("lpo", { labels: ["status:pending", "topic:x"] }) });
    const r = await srun(spost(sgood), s);
    expect(r).toMatchObject({ status: 201, json: { ok: true } });
    expect(r.synced).toEqual([{ number: 7, add: ["status:discussing"], remove: ["status:pending"] }]);
  });
  it("still succeeds when the label step fails, flagging the sync", async () => {
    const s = setup({ syncLabels: async () => { throw new Error("sync labels: 500"); } });
    const r = await srun(spost(sgood), s);
    expect(r).toMatchObject({ status: 201, json: { ok: true, labelSynced: false } });
    expect(r.posted).toHaveLength(1);
  });
});

describe("GET /api/whoami", () => {
  it("returns the verified email", async () => {
    const r = await run(new Request(`${ORIGIN}/api/whoami`, { headers: { "x-test-email": "mem@x" } }));
    expect(r).toMatchObject({ status: 200, json: { email: "mem@x" } });
  });
});

describe("GET /api/session", () => {
  it("returns only the verified member's name and current roles without caching", async () => {
    const response = await handle(new Request(`${ORIGIN}/api/session`, { headers: { "x-test-email": "chair@x" } }), setup().deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ name: "Chair Person", admin: false, roles: { lpo: "chair", other: "member" } });
  });
  it("refuses an unverified caller, nonmember, lookup failure and other methods", async () => {
    const request = (email?: string, method = "GET") => new Request(`${ORIGIN}/api/session`, { method, headers: email ? { "x-test-email": email } : {} });
    expect(await run(request())).toMatchObject({ status: 401, json: { error: "missing-token" } });
    expect(await run(request("unknown@x"))).toMatchObject({ status: 403, json: { error: "not-on-list" } });
    const s = setup();
    s.deps.member = async () => { throw new Error("private details"); };
    expect(await run(request("mem@x"), s)).toMatchObject({ status: 503, json: { error: "members-unavailable" } });
    expect(await run(request("mem@x", "POST"))).toMatchObject({ status: 405, json: { error: "method-not-allowed" } });
  });
});

describe("POST /api/propose", () => {
  const ppost = (body: unknown, h: Record<string, string> = {}): Request =>
    new Request(`${ORIGIN}/api/propose`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", "x-test-email": "mem@x", ...h },
      body: JSON.stringify(body),
    });
  const pgood = {
    set: "lpo", doc: "bylaws", baseSha: "a".repeat(40), text: "Line one.\n",
    title: "Seasoning", sections: [{ heading: "Justification", text: "Why." }],
  };
  async function prun(req: Request, s = setup()) {
    const res = await handle(req, s.deps);
    return { status: res.status, json: (await res.json()) as Record<string, unknown>, ...s };
  }
  function proposing(impl?: (a: ProposeArgs) => Promise<{ number: number; id: string; labelSynced: boolean }>) {
    const proposed: ProposeArgs[] = [];
    const s = setup({
      propose: async (a) => {
        proposed.push(a);
        return impl ? impl(a) : { number: 7, id: "A", labelSynced: true };
      },
    });
    return { ...s, proposed };
  }
  it("refuses a missing Origin and a GET", async () => {
    const req = new Request(`${ORIGIN}/api/propose`, { method: "POST", headers: { "content-type": "application/json", "x-test-email": "mem@x" }, body: JSON.stringify(pgood) });
    expect(await prun(req)).toMatchObject({ status: 403, json: { error: "bad-origin" } });
    expect((await prun(new Request(`${ORIGIN}/api/propose`))).status).toBe(405);
  });
  it("refuses a request that is not signed in, not on the list, or has a bad member name", async () => {
    expect(await prun(ppost(pgood, { "x-test-email": "" }))).toMatchObject({ status: 401 });
    expect(await prun(ppost(pgood, { "x-test-email": "stranger@x" }))).toMatchObject({ status: 403, json: { error: "not-on-list" } });
    expect(await prun(ppost(pgood, { "x-test-email": "tag@x" }))).toMatchObject({ status: 500, json: { error: "bad-member-name" } });
  });
  it("refuses a malformed request", async () => {
    for (const bad of [
      { ...pgood, extra: 1 },
      { ...pgood, by: "Someone Else" },
      { ...pgood, set: "Not A Set" },
      { ...pgood, doc: "" },
      { ...pgood, doc: 5 },
      { ...pgood, baseSha: "abc" },
      { ...pgood, baseSha: "A".repeat(40) },
      { ...pgood, text: "" },
      { ...pgood, text: "a\rb" },
      { ...pgood, text: "<!-- proposal" },
      { ...pgood, title: "" },
      { ...pgood, title: "x".repeat(121) },
      { ...pgood, title: "a\nb" },
      { ...pgood, title: "<!-- x" },
      { ...pgood, title: "x --> y" },
      { ...pgood, sections: [] },
      { ...pgood, sections: [{ heading: "J", text: "t", extra: 1 }] },
      { ...pgood, sections: [{ heading: "", text: "t" }] },
      { ...pgood, sections: [{ heading: "# H", text: "t" }] },
      { ...pgood, sections: [{ heading: "H", text: "" }] },
      { ...pgood, sections: [{ heading: "H", text: "<!-- x" }] },
      { ...pgood, sections: "nope" },
      { ...pgood, parent: 0 },
      { ...pgood, parent: "7" },
      { ...pgood, blanks: [] },
      { ...pgood, blanks: {} },
      { ...pgood, blanks: { "bad name": { label: "L", candidates: ["a"] } } },
      { ...pgood, blanks: { X: { label: "", candidates: ["a"] } } },
      { ...pgood, blanks: { X: { label: "L", candidates: [] } } },
      { ...pgood, blanks: { X: { label: "L", candidates: ["a"], extra: 1 } } },
      { ...pgood, blanks: { X: { label: "L", candidates: ["<!--"] } } },
      { ...pgood, blanks: { X: { label: "a --> b", candidates: ["c"] } } },
    ]) {
      const s = proposing();
      const r = await prun(ppost(bad), s);
      expect(r, JSON.stringify(bad)).toMatchObject({ status: 400, json: { error: "bad-request" } });
      expect(s.proposed).toEqual([]);
    }
  });
  it("accepts a 200 KB document under the propose cap", async () => {
    const s = proposing();
    const r = await prun(ppost({ ...pgood, text: "x".repeat(200_000) }), s);
    expect(r).toMatchObject({ status: 201, json: { ok: true, number: 7, id: "A" } });
    expect(s.proposed).toHaveLength(1);
  });
  it("refuses an oversized body before reading it", async () => {
    const over = proposing();
    expect(await prun(ppost({ ...pgood, text: "x".repeat(1_300_000) }), over)).toMatchObject({ status: 413, json: { error: "too-large" } });
    expect(over.proposed).toEqual([]);
    const big = proposing();
    expect(await prun(ppost({ ...pgood, text: "x".repeat(1_000_001) }), big)).toMatchObject({ status: 400, json: { error: "bad-request" } });
    expect(big.proposed).toEqual([]);
  });
  it("refuses a role that may not propose", async () => {
    for (const email of ["alt@x", "non@x", "admin@x", "odd@x", "ctor@x"]) {
      expect(await prun(ppost(pgood, { "x-test-email": email })), email).toMatchObject({ status: 403, json: { error: "forbidden" } });
    }
  });
  it("passes the caller's name and fingerprint, answering 201 with the number and id", async () => {
    const s = proposing();
    const r = await prun(ppost(pgood), s);
    expect(r).toMatchObject({ status: 201, json: { ok: true, number: 7, id: "A" } });
    expect(s.proposed).toEqual([{ ...pgood, byName: "Mem Ber", byId: ID }]);
  });
  it("flags an unsynced label instead of failing", async () => {
    const s = proposing(async () => ({ number: 9, id: "B", labelSynced: false }));
    const r = await prun(ppost(pgood), s);
    expect(r).toMatchObject({ status: 201, json: { ok: true, number: 9, id: "B", labelSynced: false } });
  });
  it("maps ProposeErrors to their status and code, and anything else to a 502 without detail", async () => {
    for (const [status, code] of [[404, "not-found"], [409, "base-moved"], [400, "bad-blanks"], [400, "bad-doc"], [503, "busy"]] as const) {
      const s = proposing(async () => { throw new ProposeError(status, code); });
      expect(await prun(ppost(pgood), s)).toMatchObject({ status, json: { error: code } });
    }
    const s = proposing(async () => { throw new Error("secret token ghp_x leaked"); });
    const r = await prun(ppost(pgood), s);
    expect(r).toMatchObject({ status: 502, json: { error: "github-failed" } });
    expect(JSON.stringify(r.json)).not.toContain("ghp_");
  });
});

describe("GET /api/proposal/<number>", () => {
  const get = (path: string, h: Record<string, string> = {}): Request =>
    new Request(`${ORIGIN}${path}`, { headers: { "x-test-email": "mem@x", ...h } });
  const read = (set: string) =>
    setup({ readProposal: async () => ({ set, documents: {}, proposal: { id: "7" } }) as never });
  it("refuses POST with 405", async () => {
    const r = await run(new Request(`${ORIGIN}/api/proposal/7`, { method: "POST", headers: { "x-test-email": "mem@x" } }), read("lpo"));
    expect(r).toMatchObject({ status: 405, json: { error: "method-not-allowed" } });
  });
  it.each(["/api/proposal/0", "/api/proposal/abc", "/api/proposal/-1"])("refuses %s with 400", async (path) => {
    const r = await run(get(path), read("lpo"));
    expect(r).toMatchObject({ status: 400, json: { error: "bad-request" } });
  });
  it("refuses unauthenticated callers with 401", async () => {
    const r = await run(new Request(`${ORIGIN}/api/proposal/7`), read("lpo"));
    expect(r).toMatchObject({ status: 401, json: { error: "missing-token" } });
  });
  it("refuses signed-in callers not in members.yml with 403", async () => {
    const r = await run(get("/api/proposal/7", { "x-test-email": "stranger@x" }), read("lpo"));
    expect(r).toMatchObject({ status: 403, json: { error: "not-on-list" } });
  });
  it("fails closed with 503 when the members file cannot be read", async () => {
    const s = read("lpo");
    s.deps.member = async () => { throw new Error("members down"); };
    const r = await run(get("/api/proposal/7"), s);
    expect(r).toMatchObject({ status: 503, json: { error: "members-unavailable" } });
  });
  it.each(["mem@x", "alt@x"])("lets %s read a proposal from any set", async (email) => {
    const r = await run(get("/api/proposal/7", { "x-test-email": email }), read("other"));
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ set: "other", documents: {}, proposal: { id: "7" } });
  });
  it("returns 404 when the number is not a proposal", async () => {
    const r = await run(get("/api/proposal/7"), setup());
    expect(r).toMatchObject({ status: 404, json: { error: "not-found" } });
  });
  it("returns 502 without upstream detail when the read fails", async () => {
    const s = setup({ readProposal: async () => { throw new Error("secret upstream text"); } });
    const r = await run(get("/api/proposal/7"), s);
    expect(r).toMatchObject({ status: 502, json: { error: "github-failed" } });
    expect(JSON.stringify(r.json)).not.toContain("secret");
  });
});
