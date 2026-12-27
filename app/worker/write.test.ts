// The write pipeline and POST /api/comment (SPEC §7, §10): every refusal happens before any write, and a write is one transaction.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import type { D1, D1Statement } from "./d1";
import { addMember, addProposal, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";
import { handleWrite, type WriteDeps } from "./write";
import { parseDraft } from "./propose";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());

const KEY = "test-fingerprint-key";
const ME = "member@example.org";
const NOW = "2026-11-17T09:00:00Z";
const ORIGIN = "https://example.org";

const deps = (over: Partial<WriteDeps> = {}): WriteDeps => ({
  db: t.db,
  verify: async (request) => {
    const email = request.headers.get("x-email");
    return email ? { email } : new Response(JSON.stringify({ error: "missing-token" }), { status: 401 });
  },
  fingerprint: (email) => fingerprint(email, KEY),
  now: () => NOW,
  ...over,
});

type Init = { email?: string | null; origin?: string | null; method?: string; headers?: Record<string, string>; raw?: BodyInit };
const post = (path: string, body: unknown, init: Init = {}) => {
  const headers: Record<string, string> = { "content-type": "application/json", ...init.headers };
  if (init.origin !== null) headers["origin"] = init.origin ?? ORIGIN;
  if (init.email !== null) headers["x-email"] = init.email ?? ME;
  return new Request(`${ORIGIN}${path}`, { method: init.method ?? "POST", headers, body: init.raw ?? JSON.stringify(body) });
};
const comment = (body: Record<string, unknown> = {}, init: Init = {}) =>
  post("/api/comment", { set: "birthday-party", number: 1, body: "Looks right.", ...body }, init);
const send = (request: Request, d: WriteDeps = deps()) => handleWrite(request, d);

const BASE = "# Bylaws\n\nOne.\n";
const seed = async (roles: Record<string, string> = { "birthday-party": "member" }, name = "Pat Member") => {
  await addSet(t.db);
  await setDocument(t.db, "birthday-party", "bylaws", BASE);
  await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: "# Bylaws\n\nTwo.\n" } });
  await addMember(t.db, { fingerprint: await fingerprint(ME, KEY), name, roles });
};
const count = async (table: string) => (await t.db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;
const body = async (res: Response | null) => JSON.parse(await res!.text()) as Record<string, unknown>;

describe("routing and the checks before any work", () => {
  it("ignores paths it does not serve", async () => {
    expect(await send(post("/api/nothing", {}))).toBeNull();
    expect(await send(post("/api/comment/extra", {}))).toBeNull();
  });
  it("answers anything but POST with 405", async () => {
    await seed();
    for (const method of ["GET", "PUT", "DELETE"]) {
      const res = await send(new Request(`${ORIGIN}/api/comment`, { method, headers: { origin: ORIGIN, "x-email": ME } }));
      expect(res?.status, method).toBe(405);
      expect(res?.headers.get("allow")).toBe("POST");
    }
  });
  it.each([[null], ["https://evil.example"], ["null"], ["https://example.org.evil.example"], ["http://example.org"]])(
    "refuses origin %s before it checks who is asking",
    async (origin) => {
      await seed();
      let verified = false;
      const res = await send(comment({}, { origin }), deps({ verify: async () => ((verified = true), { email: ME }) }));
      expect(res?.status).toBe(403);
      expect(await body(res)).toEqual({ error: "bad-origin" });
      expect(verified).toBe(false);
      expect(await count("comments")).toBe(0);
    },
  );
  it("refuses someone who is not signed in, privately", async () => {
    await seed();
    const res = (await send(comment({}, { email: null })))!;
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await count("comments")).toBe(0);
  });
  it("refuses someone signed in who is not on the member list, and a member who has been removed", async () => {
    await seed();
    expect((await send(comment({}, { email: "stranger@example.org" })))?.status).toBe(403);
    expect((await send(comment()))?.status).toBe(201);
    await t.db.prepare("DELETE FROM members").run();
    expect((await send(comment()))?.status).toBe(403);
    expect(await count("comments")).toBe(1);
  });
  it("refuses with 500 when the fingerprint key is missing, and 503 when D1 is down, without any SQL", async () => {
    await seed();
    expect((await send(comment(), deps({ fingerprint: () => Promise.reject(new Error("no key")) })))?.status).toBe(500);
    const broken: D1 = {
      prepare: () => {
        throw new Error("secret-sql");
      },
      batch: () => Promise.reject(new Error("secret-sql")),
    };
    const res = (await send(comment(), deps({ db: broken })))!;
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("secret-sql");
  });
  it("refuses a member whose recorded name is not safe to render, and writes nothing", async () => {
    await seed({ "birthday-party": "member" }, "<b>Pat</b>");
    const res = await send(comment());
    expect(res?.status).toBe(500);
    expect(await body(res)).toEqual({ error: "bad-member-name" });
    expect(await count("comments")).toBe(0);
  });
  it("applies the per-person limit, keyed by fingerprint and never by email", async () => {
    await seed();
    const keys: string[] = [];
    const limited = deps({ limit: async (key) => (keys.push(key), false) });
    const res = (await send(comment(), limited))!;
    expect(res.status).toBe(429);
    expect(await body(res)).toEqual({ error: "rate-limited" });
    expect(keys).toEqual([await fingerprint(ME, KEY)]);
    expect(await count("comments")).toBe(0);
    expect((await send(comment(), deps({ limit: async () => true })))?.status).toBe(201);
  });
});

describe("hidden characters", () => {
  it("are refused in a comment body", async () => {
    await seed();
    expect((await send(comment({ body: "Looks \u202Eright." })))?.status).toBe(400);
  });
});

describe("quotes and list items opened on one line (SPEC §20)", () => {
  it.each(["> ", ">", "- ", "1. ", "> - "])("are refused in a comment past 32 (%j), and accepted at 32", async (marker) => {
    await seed();
    // "> - " opens two at once, so it takes half as many.
    const nested = (n: number) => "Intro.\n" + (marker === "> - " ? marker.repeat(n >> 1) + "> ".repeat(n % 2) : marker.repeat(n));
    expect((await send(comment({ body: nested(33) + "deep" })))?.status).toBe(400);
    expect((await send(comment({ quote: nested(33) + "deep" })))?.status).toBe(400);
    expect(await count("comments")).toBe(0);
    expect((await send(comment({ body: nested(32) + "deep" })))?.status).toBe(201);
  });
  it.each(["> ", "- "])("are refused in a proposal's section and in its change text (%j)", (marker) => {
    const draft = (section: string, change: string) =>
      parseDraft({
        title: "T",
        sections: [{ heading: "Rationale", text: section }],
        changes: [{ doc: "bylaws", baseSha: "0".repeat(64), text: change }],
      });
    const nested = (n: number) => marker.repeat(n) + "deep";
    expect(draft(nested(32), `# Bylaws\n\n${nested(32)}\n`)).toBeDefined();
    expect(draft(nested(33), "# Bylaws\n")).toBeUndefined();
    expect(draft("Why.", `# Bylaws\n\n${nested(33)}\n`)).toBeUndefined();
  });
});

describe("the request body", () => {
  it("must be JSON", async () => {
    await seed();
    expect((await send(comment({}, { headers: { "content-type": "text/plain" } })))?.status).toBe(415);
  });
  it("is read as bytes against a cap, so a spoofed or missing content-length cannot get a large body buffered", async () => {
    await seed();
    const big = JSON.stringify({ set: "birthday-party", number: 1, body: "x".repeat(150_000) });
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(big));
        c.close();
      },
    });
    const request = new Request(`${ORIGIN}/api/comment`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, "x-email": ME, "content-length": "10" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect((await send(request))?.status).toBe(413);
    expect(await count("comments")).toBe(0);
  });
  it("counts bytes, not characters", async () => {
    await seed();
    expect((await send(comment({ body: "é".repeat(60_000) })))?.status).toBe(413);
  });
  it("must be valid UTF-8 JSON holding an object with only the listed fields", async () => {
    await seed();
    const bad: Array<[string, BodyInit]> = [
      ["not json", "{nope"],
      ["array", "[]"],
      ["null", "null"],
      ["bad utf-8", new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d])],
      ["empty", ""],
    ];
    for (const [label, raw] of bad) expect((await send(comment({}, { raw })))?.status, label).toBe(400);
    expect((await send(comment({ extra: 1 })))?.status).toBe(400);
    expect((await send(comment({}, { raw: '{"set":"birthday-party","number":1,"body":"x","__proto__":{"admin":true}}' })))?.status).toBe(
      400,
    );
    expect(await count("comments")).toBe(0);
  });
});

describe("POST /api/comment", () => {
  it.each([
    [{ set: "BIRTHDAY-PARTY" }],
    [{ set: 5 }],
    [{ number: 0 }],
    [{ number: 1.5 }],
    [{ number: "1" }],
    [{ body: "" }],
    [{ body: "   " }],
    [{ body: 5 }],
    [{ body: "x".repeat(20_001) }],
    [{ quote: "" }],
    [{ quote: "x".repeat(5_001) }],
    [{ body: "a\u0000b" }],
  ])("refuses the bad request %j", async (over) => {
    await seed();
    expect((await send(comment(over)))?.status).toBe(400);
    expect(await count("comments")).toBe(0);
  });

  it("lets every role comment, and refuses someone with no role in the set", async () => {
    for (const role of ["alternate", "nonvoting", "member", "chair"]) {
      await t.reset();
      await seed({ "birthday-party": role });
      expect((await send(comment()))?.status, role).toBe(201);
    }
    await t.reset();
    await seed({});
    expect((await send(comment()))?.status).toBe(403);
    await t.reset();
    await addSet(t.db, "other");
    await seed({ other: "chair" });
    expect((await send(comment()))?.status).toBe(403);
    expect(await count("comments")).toBe(0);
  });

  it("answers 404 when the proposal is not in the set named, the same as for a proposal that does not exist", async () => {
    await addSet(t.db, "other");
    await seed({ "birthday-party": "member", other: "member" });
    expect((await send(comment({ set: "other" })))?.status).toBe(404);
    expect((await send(comment({ number: 99 })))?.status).toBe(404);
    expect(await count("comments")).toBe(0);
  });

  it("stores the comment verbatim under the attested name, bumps data_version, and shows it in the snapshot", async () => {
    await seed();
    const quote = "The seat\nis B.\n\n> already quoted";
    const text = '> a blockquote line\n\nAnd more, with <angle brackets> & "quotes".';
    const res = (await send(comment({ body: text, quote })))!;
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await body(res)).toEqual({ ok: true, id: 1, dataVersion: 2 });
    expect(await t.db.prepare("SELECT author_fingerprint, author_name, quote, body, created_at FROM comments").first()).toEqual({
      author_fingerprint: await fingerprint(ME, KEY),
      author_name: "Pat Member",
      quote,
      body: text,
      created_at: NOW,
    });
    expect(await version()).toBe(2);
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!.comments).toEqual([
      { id: expect.any(Number), by: "Pat Member", createdAt: NOW, quote, body: text },
    ]);
  });

  it("takes the name from the roster, never from the request", async () => {
    await seed();
    expect((await send(comment({ by: "Someone Else" })))?.status).toBe(400);
    await send(comment());
    expect((await t.db.prepare("SELECT author_name FROM comments").first<{ author_name: string }>())!.author_name).toBe("Pat Member");
  });

  it("is refused, with nothing written, when the proposal vanishes between the check and the write", async () => {
    await seed();
    const wrap = (st: D1Statement): D1Statement => ({
      bind: (...v) => wrap(st.bind(...v)),
      first: async () => {
        const r = await st.first();
        await t.db.batch([t.db.prepare("DELETE FROM proposal_revisions"), t.db.prepare("DELETE FROM proposals")]);
        return r as never;
      },
      all: () => st.all(),
      run: () => st.run(),
    });
    const racing: D1 = {
      prepare: (sql) => (sql.includes("FROM proposals WHERE number") ? wrap(t.db.prepare(sql)) : t.db.prepare(sql)),
      batch: (s) => t.db.batch(s),
    };
    const res = (await send(comment(), deps({ db: racing })))!;
    expect([404, 409]).toContain(res.status);
    expect(await count("comments")).toBe(0);
    expect(await version()).toBe(1);
  });

  it("replies to a public comment on the same proposal only, and the snapshot carries replyTo", async () => {
    await seed();
    await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: "# Bylaws\n\nThree.\n" } });
    const first = (await body(await send(comment())))["id"] as number;
    expect((await send(comment({ replyTo: 0 })))?.status).toBe(400);
    expect((await send(comment({ replyTo: "1" })))?.status).toBe(400);
    expect((await send(comment({ replyTo: 99 })))?.status).toBe(404);
    expect((await send(comment({ number: 2, replyTo: first })))?.status).toBe(404);
    expect((await send(comment({ replyTo: first, body: "Agreed." })))?.status).toBe(201);
    expect(await count("comments")).toBe(2);
    const shown = (await assembleSnapshot(t.db)).sets[0]!.proposals[0]!.comments;
    expect(shown[1]).toEqual({ id: expect.any(Number), by: "Pat Member", createdAt: NOW, body: "Agreed.", replyTo: first });
  });

  it("refuses a reply to a withdrawn comment (404)", async () => {
    await seed();
    const first = (await body(await send(comment())))["id"] as number;
    expect((await send(post("/api/comment/withdraw", { set: "birthday-party", id: first })))?.status).toBe(201);
    expect((await send(comment({ replyTo: first, body: "Agreed." })))?.status).toBe(404);
    expect(await count("comments")).toBe(1);
  });

  it("answers a resend of the same comment with the one already stored, writing nothing (#147)", async () => {
    await seed();
    const first = await body(await send(comment()));
    const again = (await send(comment()))!;
    expect(again.status).toBe(201);
    expect(await body(again)).toEqual(first);
    expect(await count("comments")).toBe(1);
    expect(await version()).toBe(2);
  });

  it("stores the same text again when its quote or reply differs, or after the first was withdrawn", async () => {
    await seed();
    const first = (await body(await send(comment())))["id"] as number;
    await send(comment({ quote: "The seat" }));
    await send(comment({ replyTo: first }));
    expect(await count("comments")).toBe(3);
    await send(post("/api/comment/withdraw", { set: "birthday-party", id: first }));
    expect((await send(comment()))?.status).toBe(201);
    expect(await count("comments")).toBe(4);
  });

  it("stores the same text again once the resend window has passed, and answers a resend with the oldest recent one", async () => {
    await seed();
    const at = (ms: number) => deps({ now: () => new Date(Date.parse(NOW) + ms).toISOString() });
    const first = (await body(await send(comment())))["id"];
    expect((await body((await send(comment(), at(10 * 60_000 + 1)))!))["id"]).not.toBe(first); // ten minutes on: a new comment
    expect(await count("comments")).toBe(2);
    expect((await body((await send(comment(), at(5 * 60_000)))!))["id"]).toBe(first); // both are recent: the first one answers
    expect(await count("comments")).toBe(2);
  });

  it("stores one comment when the same text lands from another tab between the check and the write", async () => {
    await seed();
    let raced = false;
    const wrap = (st: D1Statement): D1Statement => ({
      bind: (...v) => wrap(st.bind(...v)),
      first: async () => {
        const r = await st.first();
        if (!raced) {
          raced = true;
          await send(comment());
        }
        return r as never;
      },
      all: () => st.all(),
      run: () => st.run(),
    });
    const racing: D1 = {
      prepare: (sql) => (sql.startsWith("SELECT id FROM comments WHERE author_fingerprint") ? wrap(t.db.prepare(sql)) : t.db.prepare(sql)),
      batch: (s) => t.db.batch(s),
    };
    const res = (await send(comment(), deps({ db: racing })))!;
    expect(raced).toBe(true);
    expect(res.status).toBe(201);
    expect((await body(res))["id"]).toBe(1);
    expect(await count("comments")).toBe(1);
  });
});

describe("POST /api/comment/withdraw", () => {
  const withdraw = (over: Record<string, unknown> = {}, init: Init = {}) =>
    post("/api/comment/withdraw", { set: "birthday-party", id: 1, ...over }, init);
  const OTHER = "other@example.org";

  it("lets the author alone withdraw, once, keeping the text in the record", async () => {
    await seed({ "birthday-party": "alternate" });
    await addMember(t.db, { fingerprint: await fingerprint(OTHER, KEY), name: "Chair Person", roles: { "birthday-party": "chair" } });
    expect((await send(comment()))?.status).toBe(201);
    expect((await send(withdraw({}, { email: OTHER })))?.status).toBe(404); // not even the chair
    expect((await send(withdraw({ id: 0 })))?.status).toBe(400);
    expect((await send(withdraw({ body: "edit" })))?.status).toBe(400); // no edit
    const res = (await send(withdraw()))!;
    expect(res.status).toBe(201);
    expect(await body(res)).toEqual({ ok: true, id: 1, dataVersion: 3 });
    expect((await send(withdraw()))?.status).toBe(404);
    expect(await t.db.prepare("SELECT body, withdrawn_at FROM comments").first()).toEqual({ body: "Looks right.", withdrawn_at: NOW });
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!.comments).toEqual([
      { id: 1, by: "Pat Member", createdAt: NOW, body: "Looks right.", withdrawnAt: NOW },
    ]);
  });

  it("refuses an author who no longer holds a role in the set, and a private reply", async () => {
    await seed();
    expect((await send(comment()))?.status).toBe(201);
    await t.db.prepare("DELETE FROM member_roles").run();
    expect((await send(withdraw()))?.status).toBe(403);
    await t.reset();
    await seed();
    await t.db
      .prepare(
        "INSERT INTO comments (set_id, proposal_id, author_fingerprint, author_name, body, committee_only, reply_id, created_at) VALUES ('birthday-party', 'A', ?, 'Pat Member', 'x', 1, 'r1', ?)",
      )
      .bind(await fingerprint(ME, KEY), NOW)
      .run();
    expect((await send(withdraw()))?.status).toBe(404);
  });
});

describe("the browser's signed-in identity", () => {
  const owner = async (email: string) =>
    [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("activity:" + (await fingerprint(email, KEY)))))]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  const post = async (claimed: string | null, as = ME) => {
    await addMember(t.db, { fingerprint: await fingerprint(ME, KEY), name: "Me", roles: { mini: "member" } }).catch(() => undefined);
    return handleWrite(
      new Request(`${ORIGIN}/api/comment`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          "x-email": as,
          ...(claimed !== null && { "x-librecanon-owner": claimed }),
        },
        body: JSON.stringify({}),
      }),
      deps(),
    ) as Promise<Response>;
  };
  it("refuses a write the browser started as someone else (409 identity-changed), before anything is read", async () => {
    const res = await post(await owner("other@example.org"));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("identity-changed");
  });
  it("lets the person the browser named through to the route's own checks", async () => {
    expect((await post(await owner(ME.toUpperCase()))).status).not.toBe(409);
    expect((await post(null)).status).not.toBe(409);
  });
});
