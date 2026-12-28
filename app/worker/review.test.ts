// Machine review (SPEC §9; §20): POST /api/review, GET /api/review and POST /api/admin/review-test against a real local D1,
// with the model endpoint stubbed through `outbound`. Advisory only: no review edits text, files anything or moves data_version.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "../core/hash";
import { fingerprint } from "../core/members";
import { MAX_PROMPT_CHARS, MAX_REPLY_BYTES } from "../core/review";
import { handleRead } from "./read";
import { addComment, addMember, addProposal, addSet, addStatusEvent, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { KEY, NOW, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";
import type { D1, D1Statement } from "./d1";
import type { WriteDeps } from "./write";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
const { call, deps, afterRead } = writeKit(() => t.db);

const SECRET = "sk-UNIQUE-review-key-7f3a9c";
const REVIEW = { baseUrl: "https://llm.example.com/v1", key: SECRET };
const PAT = "pat@example.org";
const LEE = "lee@example.org";
const CHAIR = "chair@example.org";
const ALEX = "alex@example.org";
const NOVA = "nova@example.org";
const OTHER = "other@example.org";
const ADMIN = "admin@example.org";
const STRANGER = "stranger@example.org";
const BASE = "# Bylaws\n\nAllow 30 days.\nAllow 30 days.\n";
const A_TEXT = BASE.replace(/30 days\.\n$/, "45 days.\n");
const A1_TEXT = BASE.replace(/30 days\.\n$/, "40 days.\n");
const IDEA = "82468298-f890-4fd7-9b51-52c97dab8aba";
const SUGGESTION = "82468298-f890-4fd7-9b51-52c97dab8abc";

type Outbound = NonNullable<WriteDeps["outbound"]>;
const reply = (content = "No problems found.") =>
  new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
let outbound: ReturnType<typeof vi.fn<Outbound>>;
const on = (over: Partial<WriteDeps> = {}): WriteDeps => deps({ review: REVIEW, outbound, ...over });
const at = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();

beforeEach(async () => {
  await t.reset();
  outbound = vi.fn<Outbound>(async () => reply());
  await addSet(t.db, "birthday-party", {
    statuses: [
      { id: "draft", label: "Draft", default: true, applies_to: ["proposal"] },
      { id: "pending", label: "Pending", default: true, applies_to: ["amendment"] },
    ],
    documents: [{ id: "bylaws", file: "bylaws.md", title: "Bylaws", amendment_rules: [] }],
  });
  await addSet(t.db, "other", {
    statuses: [{ id: "draft", label: "Draft", default: true, applies_to: ["proposal", "amendment"] }],
    documents: [{ id: "rules", file: "rules.md", title: "Rules" }],
  });
  await setDocument(t.db, "other", "rules", "# Rules\n\nRule.\n");
  await setDocument(t.db, "birthday-party", "bylaws", BASE);
  for (const [email, name, roles, admin] of [
    [PAT, "Pat Member", { "birthday-party": "member" }, false],
    [LEE, "Lee Peer", { "birthday-party": "member" }, false],
    [CHAIR, "Chris Chair", { "birthday-party": "chair" }, false],
    [ALEX, "Alex Alternate", { "birthday-party": "alternate" }, false],
    [NOVA, "Nova Nonvoting", { "birthday-party": "nonvoting" }, false],
    [OTHER, "Other Chair", { other: "chair" }, false],
    [ADMIN, "Admin Only", {}, true],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles, admin });
  await addProposal(t.db, {
    id: "A",
    number: 1,
    title: "Longer notice",
    author: "Zed Unique",
    sections: [{ heading: "Justification", text: "Thirty days is too short." }],
    changes: { bylaws: A_TEXT },
  });
  await addProposal(t.db, {
    id: "A.a1",
    number: 2,
    parent: "A",
    title: "Not that long",
    author: "Zed Unique",
    changes: { bylaws: A1_TEXT },
  });
  await addProposal(t.db, {
    id: "W",
    number: 3,
    title: "Withdrawn one",
    state: "withdrawn",
    changes: { bylaws: BASE.replace("Bylaws", "Withdrawn") },
  });
  await addProposal(t.db, {
    id: "F",
    number: 4,
    title: "Folded one",
    state: "folded",
    changes: { bylaws: BASE.replace("Bylaws", "Folded") },
  });
  await addProposal(t.db, {
    id: "C",
    number: 5,
    title: "Closed one",
    state: "cycle-closed",
    changes: { bylaws: BASE.replace("Bylaws", "Closed") },
  });
  await t.db.prepare("UPDATE review_settings SET enabled = 1, confirmed_host = 'llm.example.com', model = 'gpt-test' WHERE id = 1").run();
});

const current = async (number: number, set = "birthday-party"): Promise<number> =>
  (
    await t.db
      .prepare("SELECT current_rev FROM proposals WHERE set_id = ? AND number = ?")
      .bind(set, number)
      .first<{ current_rev: number }>()
  )?.current_rev ?? 1;
const review = async (number: number, as = PAT, d: WriteDeps = on(), set = "birthday-party", expectedRev?: number) =>
  call("/api/review", { set, number, expectedRev: expectedRev ?? (await current(number, set)) }, as, d);
const readReview = (query: string, as = PAT, d: WriteDeps = on()) =>
  handleRead(new Request(`https://example.org/api/review?${query}`, { headers: { "x-email": as } }), d) as Promise<Response>;
const rows = () =>
  t.db
    .prepare("SELECT * FROM reviews ORDER BY set_id, number")
    .all()
    .then((r) => r.results);
const usage = async (email: string) =>
  (
    await t.db
      .prepare("SELECT count FROM review_usage WHERE fingerprint = ?")
      .bind(await fingerprint(email, KEY))
      .first<{ count: number }>()
  )?.count ?? 0;
const sent = (i = 0) => {
  const [url, init] = outbound.mock.calls[i]!;
  return {
    url: String(url),
    init: init!,
    body: JSON.parse(String(init!.body)) as {
      model: string;
      stream: boolean;
      messages: Array<{ role: string; content: string }>;
      max_tokens?: number;
    },
  };
};
const prompt = (i = 0) =>
  sent(i)
    .body.messages.map((m) => m.content)
    .join("\n");
const error = async (res: Response) => (await json(res))["error"];
/** A model call that stays pending until `release` is called. */
const pending = () => {
  let release!: (r: Response) => void;
  const fn = vi.fn<Outbound>(() => new Promise<Response>((resolve) => (release = resolve)));
  return { fn, release: (r = reply()) => release(r) };
};
const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(cond()).toBe(true);
};

describe("when review may not run", () => {
  it("refuses without an endpoint, while off, and when the host was not confirmed, and calls nothing", async () => {
    let res = await review(1, PAT, deps({ outbound }));
    expect([res.status, await error(res)]).toEqual([409, "review-not-configured"]);
    await t.db.prepare("UPDATE review_settings SET enabled = 0").run();
    res = await review(1);
    expect([res.status, await error(res)]).toEqual([409, "review-off"]);
    await t.db.prepare("UPDATE review_settings SET enabled = 1, confirmed_host = 'old.example.com'").run();
    res = await review(1);
    expect([res.status, await error(res)]).toEqual([409, "review-unconfirmed"]);
    expect(outbound).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
    expect(await usage(PAT)).toBe(0);
  });

  it("pauses when the operator moves the endpoint, until an admin confirms the new host", async () => {
    const moved = on({ review: { baseUrl: "https://elsewhere.example.net/v1", key: SECRET } });
    const res = await review(1, PAT, moved);
    expect([res.status, await error(res)]).toEqual([409, "review-unconfirmed"]);
    expect(
      (
        await call(
          "/api/admin/review-settings",
          { enabled: true, confirmThirdParty: true, confirmHost: "elsewhere.example.net", confirmVisibility: "private" },
          ADMIN,
          moved,
        )
      ).status,
    ).toBe(201);
    expect((await review(1, PAT, moved)).status).toBe(201);
    expect(sent().url).toBe("https://elsewhere.example.net/v1/chat/completions");
  });
});

describe("who may run a review", () => {
  it.each([
    ["a member", PAT],
    ["the chair", CHAIR],
  ])("lets %s of the set review one proposal", async (_, as) => {
    const res = await review(1, as);
    expect(res.status).toBe(201);
    expect((await json(res))["review"]).toMatchObject({
      state: "done",
      model: "gpt-test",
      revs: { "1": 1 },
      text: "No problems found.",
      reason: null,
    });
  });
  it.each([
    ["an alternate", ALEX],
    ["a nonvoting member", NOVA],
    ["another set's chair", OTHER],
    ["an admin with no role in the set", ADMIN],
  ])("refuses %s (403), and calls nothing", async (_, as) => {
    const res = await review(1, as);
    expect(res.status).toBe(403);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("takes no whole-set review: a number and the revision seen are required (400)", async () => {
    expect((await call("/api/review", { set: "birthday-party", expectedRev: 1 }, CHAIR)).status).toBe(400);
    expect((await call("/api/review", { set: "birthday-party", number: 1 }, CHAIR)).status).toBe(400);
    expect((await call("/api/review", { set: "birthday-party", number: 1, expected: { "1": 1 } }, CHAIR)).status).toBe(400);
    expect(outbound).not.toHaveBeenCalled();
  });
});

describe("what may be reviewed", () => {
  it.each([
    ["withdrawn", 3],
    ["folded", 4],
    ["cycle-closed", 5],
  ])("refuses a %s proposal (409 closed)", async (_, number) => {
    const res = await review(number, PAT, on(), "birthday-party", 1);
    expect([res.status, await error(res)]).toEqual([409, "closed"]);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("finds no proposal by a number nobody filed (404)", async () => {
    expect((await review(99, PAT, on(), "birthday-party", 1)).status).toBe(404);
  });
  it("refuses an expected revision that is not current (409 stale), and a re-run replaces the earlier review", async () => {
    const res = await review(1, PAT, on(), "birthday-party", 2);
    expect([res.status, await error(res)]).toEqual([409, "stale"]);
    expect((await review(1)).status).toBe(201);
    outbound.mockImplementation(async () => reply("Second look."));
    expect((await review(1, LEE)).status).toBe(201);
    expect((await rows()).map((r) => r["text"])).toEqual(["Second look."]);
  });
});

describe("what is sent", () => {
  it("one non-streaming request to the confirmed endpoint, with the key as a bearer and no redirect followed", async () => {
    expect((await review(1)).status).toBe(201);
    const { url, init, body } = sent();
    expect(url).toBe("https://llm.example.com/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(body).toMatchObject({ model: "gpt-test", stream: false });
    expect(body.messages.map((m) => m.role)).toEqual(["system", "user"]);
  });

  it("holds the proposal's wording and never a name, comment, passage idea, wording suggestion or status note", async () => {
    await addComment(t.db, { proposal: "A", by: "Zed Unique", body: "COMMENT-SECRET" });
    await addStatusEvent(t.db, { proposal: "A", status: "draft", note: "STATUS-NOTE-SECRET" });
    const sha = await sha256Hex(BASE);
    expect(
      (
        await call("/api/passage-ideas", {
          set: "birthday-party",
          ideaId: IDEA,
          anchor: { docId: "bylaws", sha, start: 3, end: 4 },
          title: "UNFILED-TITLE",
          question: "QUESTION-SECRET",
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await call(`/api/passage-ideas/${IDEA}/edit`, {
          set: "birthday-party",
          expectedRev: 1,
          title: "UNFILED-TITLE",
          sections: [],
          changes: [{ doc: "bylaws", baseSha: sha, text: BASE.replace("Bylaws", "UNFILED-DRAFT") }],
        })
      ).status,
    ).toBe(201);
    const range = { docId: "bylaws", sha: await sha256Hex(A_TEXT), start: 3, end: 4 };
    expect(
      (
        await call(
          "/api/wording-suggestions",
          { set: "birthday-party", target: { number: 1 }, suggestionId: SUGGESTION, sourceRev: 1, range, replacement: "SUGGESTION-SECRET" },
          LEE,
        )
      ).status,
    ).toBe(201);
    await setDocument(t.db, "other", "rules", "# Rules\n\nOTHER-SET-RULE.\n");
    await addProposal(t.db, {
      set: "other",
      id: "O",
      number: 9,
      title: "OTHER-SET-TITLE",
      changes: { rules: "# Rules\n\nOTHER-SET-PROPOSAL.\n" },
    });
    expect((await review(1)).status).toBe(201);
    {
      const p = prompt();
      expect(p).toContain("#A: Longer notice");
      expect(p).toContain("+ Allow 45 days.");
      const prints = await Promise.all([PAT, LEE, CHAIR].map((e) => fingerprint(e, KEY)));
      for (const s of [
        "Zed Unique",
        "Pat Member",
        "Lee Peer",
        "Chris Chair",
        "COMMENT-SECRET",
        "STATUS-NOTE-SECRET",
        "QUESTION-SECRET",
        "UNFILED-TITLE",
        "UNFILED-DRAFT",
        "SUGGESTION-SECRET",
        "Withdrawn one",
        "Folded one",
        "Closed one",
        "OTHER-SET-RULE",
        "OTHER-SET-TITLE",
        "OTHER-SET-PROPOSAL",
        ...prints,
      ])
        expect(p).not.toContain(s);
    }
  });

  it("reviews an amendment against its parent's wording, not the adopted text", async () => {
    expect((await review(2)).status).toBe(201);
    const p = prompt();
    expect(p).toContain("#A.a1 (amends #A): Not that long");
    expect(p).toContain("- Allow 45 days.");
    expect(p).toContain("+ Allow 40 days.");
    expect(p).not.toContain("- Allow 30 days.");
  });

  it("refuses a prompt over the cap (413 review-too-large) before calling or spending anything", async () => {
    const huge = `# Bylaws\n\n${"A long sentence that goes on.\n".repeat(Math.ceil(MAX_PROMPT_CHARS / 30))}`;
    await addProposal(t.db, { id: "H", number: 6, title: "Huge", changes: { bylaws: huge } });
    const res = await review(6);
    expect(res.status).toBe(413);
    const body = await json(res);
    expect(body["error"]).toBe("review-too-large");
    expect(body["max"]).toBe(MAX_PROMPT_CHARS);
    expect(body["chars"] as number).toBeGreaterThan(MAX_PROMPT_CHARS);
    expect(outbound).not.toHaveBeenCalled();
    expect(await usage(PAT)).toBe(0);
    expect(await rows()).toEqual([]);
  });
});

describe("one review at a time, and abandoned runs", () => {
  it("refuses a second review of the same thing while one is running (409 review-running)", async () => {
    const p = pending();
    const first = review(1, PAT, on({ outbound: p.fn }));
    await until(() => p.fn.mock.calls.length === 1);
    const second = await review(1, LEE, on({ outbound: p.fn }));
    expect([second.status, await error(second)]).toEqual([409, "review-running"]);
    const running = await json(await readReview("set=birthday-party&number=1"));
    expect(running["review"]).toMatchObject({ state: "running", text: null });
    p.release();
    expect((await first).status).toBe(201);
    expect(p.fn).toHaveBeenCalledTimes(1);
  });

  it("shows a run abandoned past its deadline as failed (timeout), and lets the next run replace it", async () => {
    await t.db
      .prepare(
        "INSERT INTO reviews (set_id, number, state, run_id, model, revs_json, text, started_at, deadline_at, finished_at) VALUES ('birthday-party', 1, 'running', 'gone', 'gpt-test', '{\"1\":1}', NULL, ?, ?, NULL)",
      )
      .bind(at(-200_000), at(-1))
      .run();
    expect((await json(await readReview("set=birthday-party&number=1")))["review"]).toMatchObject({
      state: "failed",
      reason: "timeout",
      text: null,
      finishedAt: at(-1),
    });
    const res = await review(1);
    expect(res.status).toBe(201);
    expect((await json(res))["review"]).toMatchObject({ state: "done" });
  });

  it("keeps the revision it reviewed when the proposal is edited mid-run, and reads as stale", async () => {
    const p = pending();
    const first = review(1, PAT, on({ outbound: p.fn }));
    await until(() => p.fn.mock.calls.length === 1);
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: BASE.replace(/30 days\.\n$/, "50 days.\n") } });
    p.release();
    expect((await first).status).toBe(201);
    const read = await json(await readReview("set=birthday-party&number=1"));
    expect(read["review"]).toMatchObject({ state: "done", revs: { "1": 1 } });
    expect(read["stale"]).toBe(true);
  });
});

describe("what changes between the checks and the start", () => {
  // The documents read is the last standalone read before the start batch.
  const DOCS = "SELECT id, title FROM documents";
  it("refuses a member removed from the set mid-request (403), and calls nothing", async () => {
    const racing = afterRead(DOCS, async () =>
      t.db
        .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
        .bind(await fingerprint(PAT, KEY))
        .run(),
    );
    expect((await review(1, PAT, on({ db: racing }))).status).toBe(403);
    expect(outbound).not.toHaveBeenCalled();
    expect(await usage(PAT)).toBe(0);
  });
  it("refuses when an admin turns review off or changes the model mid-request (409)", async () => {
    let racing = afterRead(DOCS, () => t.db.prepare("UPDATE review_settings SET enabled = 0").run());
    let res = await review(1, PAT, on({ db: racing }));
    expect([res.status, await error(res)]).toEqual([409, "review-off"]);
    await t.db.prepare("UPDATE review_settings SET enabled = 1").run();
    racing = afterRead(DOCS, () => t.db.prepare("UPDATE review_settings SET model = 'other-model'").run());
    res = await review(1, PAT, on({ db: racing }));
    expect([res.status, await error(res)]).toEqual([409, "conflict"]); // a changed model is not a paused service
    expect(outbound).not.toHaveBeenCalled();
  });
  it("refuses when the proposal is edited (409 stale) or withdrawn (409 closed) mid-request", async () => {
    let racing = afterRead(DOCS, () => addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: A1_TEXT } }));
    let res = await review(1, PAT, on({ db: racing }));
    expect([res.status, await error(res)]).toEqual([409, "stale"]);
    racing = afterRead(DOCS, () => t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = 'A.a1'").run());
    res = await review(2, PAT, on({ db: racing }));
    expect([res.status, await error(res)]).toEqual([409, "closed"]);
    expect(outbound).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });
});

describe("what changes while the review runs", () => {
  it("refuses wording replaced under the same number and revision mid-request, as a restore can (409 stale)", async () => {
    const racing = afterRead("SELECT id, title FROM documents", () =>
      t.db
        .prepare("UPDATE proposal_revisions SET changes_json = replace(changes_json, '45 days', '99 days') WHERE proposal_id = 'A'")
        .run(),
    );
    const res = await review(1, PAT, on({ db: racing }));
    expect([res.status, await error(res)]).toEqual([409, "stale"]);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("answers someone removed from the set during the call with 403, never the review", async () => {
    const p = pending();
    const first = review(1, PAT, on({ outbound: p.fn }));
    await until(() => p.fn.mock.calls.length === 1);
    await t.db
      .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
      .bind(await fingerprint(PAT, KEY))
      .run();
    p.release(reply("PRIVATE-ADVICE"));
    const res = await first;
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("PRIVATE-ADVICE");
    expect((await json(await readReview("set=birthday-party&number=1", LEE)))["review"]).toMatchObject({
      state: "done",
      text: "PRIVATE-ADVICE",
    }); // the committee still has it
  });
  it("says a run was superseded when its row was replaced meanwhile (409), instead of advice nobody stored", async () => {
    const p = pending();
    const first = review(1, PAT, on({ outbound: p.fn }));
    await until(() => p.fn.mock.calls.length === 1);
    await t.db.prepare("DELETE FROM reviews").run();
    p.release(reply("LOST-ADVICE"));
    const res = await first;
    expect([res.status, await error(res)]).toEqual([409, "conflict"]);
    expect(await rows()).toEqual([]);
  });
  it("reads a timeout while the reply's body is arriving as a timeout", async () => {
    outbound.mockImplementation(
      async () =>
        new Response(
          new ReadableStream({
            pull(c) {
              c.error(new DOMException("slow", "TimeoutError"));
            },
          }),
          { status: 200 },
        ),
    );
    const res = await review(1);
    expect((await json(res))["review"]).toMatchObject({ state: "failed", reason: "timeout" });
  });
});

describe("hourly limits", () => {
  it("holds the instance pool, and a new hour starts it again", async () => {
    await t.db.prepare("UPDATE review_settings SET hourly_limit = 2").run();
    expect((await review(1, PAT)).status).toBe(201);
    expect((await review(1, LEE)).status).toBe(201);
    const res = await review(2, CHAIR);
    expect([res.status, await error(res)]).toEqual([429, "review-instance-limit"]);
    expect(outbound).toHaveBeenCalledTimes(2);
    expect((await review(2, CHAIR, on({ now: () => at(3_600_001) }))).status).toBe(201);
    expect(await t.db.prepare("SELECT window_start, window_count FROM review_settings").first()).toEqual({
      window_start: at(3_600_001),
      window_count: 1,
    });
  });

  it("holds each person's cap without stopping anyone else, and a new hour starts it again", async () => {
    await t.db.prepare("UPDATE review_settings SET person_hourly_limit = 1").run();
    expect((await review(1, PAT)).status).toBe(201);
    const res = await review(2, PAT);
    expect([res.status, await error(res)]).toEqual([429, "review-person-limit"]);
    expect((await review(2, LEE)).status).toBe(201);
    expect((await review(2, PAT, on({ now: () => at(3_600_001) }))).status).toBe(201);
    expect(await usage(PAT)).toBe(1);
  });
});

describe("the endpoint's answer", () => {
  const big = () =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array(MAX_REPLY_BYTES + 1).fill(32));
          c.close();
        },
      }),
      { status: 200 },
    );
  it.each<[string, () => Promise<Response>, string]>([
    [
      "a network error",
      async () => {
        throw new TypeError("fetch failed");
      },
      "unreachable",
    ],
    [
      "a timeout",
      async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
      "timeout",
    ],
    [
      "an abort",
      async () => {
        throw new DOMException("aborted", "AbortError");
      },
      "timeout",
    ],
    ["401", async () => new Response("no", { status: 401 }), "refused-key"],
    ["403", async () => new Response("no", { status: 403 }), "refused-key"],
    ["404", async () => new Response("no", { status: 404 }), "not-found"],
    ["429", async () => new Response("slow down", { status: 429 }), "rate-limited"],
    ["a 302 redirect", async () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }), "endpoint-error"],
    ["500", async () => new Response("boom", { status: 500 }), "endpoint-error"],
    ["200 with an empty object", async () => new Response("{}", { status: 200 }), "bad-reply"],
    ["200 that is not JSON", async () => new Response("<html>", { status: 200 }), "bad-reply"],
    ["200 over the byte cap", async () => big(), "bad-reply"],
  ])("stores %s as a failed review (%s)", async (_, answer, reason) => {
    outbound.mockImplementation(answer);
    const res = await review(1);
    expect(res.status).toBe(201);
    expect((await json(res))["review"]).toMatchObject({ state: "failed", reason, text: null });
    expect((await rows())[0]).toMatchObject({ state: "failed", text: reason });
    expect((await json(await readReview("set=birthday-party&number=1")))["review"]).toMatchObject({ state: "failed", reason });
  });

  it("never lets the key out when the endpoint echoes it, and does not read the refusal's body", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let cancelled = false;
    outbound.mockImplementation(
      async () =>
        new Response(
          new ReadableStream({
            pull(c) {
              c.enqueue(new TextEncoder().encode(`bad key ${SECRET}`));
            },
            cancel() {
              cancelled = true;
            },
          }),
          { status: 401, headers: { "x-echo": SECRET } },
        ),
    );
    const res = await review(1);
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    expect(cancelled).toBe(true);
    expect(JSON.stringify(await rows())).not.toContain(SECRET);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(SECRET);
    // A success that echoes the key keeps it out of D1 and the answer too.
    outbound.mockImplementation(async () => reply(`Your key is ${SECRET}.`));
    const ok = await review(1);
    expect(await ok.text()).not.toContain(SECRET);
    expect(JSON.stringify(await rows())).not.toContain(SECRET);
    expect(JSON.stringify(await rows())).toContain("[key removed]");
    expect(await (await readReview("set=birthday-party&number=1")).text()).not.toContain(SECRET);
    errors.mockRestore();
  });
});

describe("GET /api/review", () => {
  it.each(["private", "redacted", "public"])(
    "answers every role in the set and an admin, privately, on a %s instance, without spending the write limit",
    async (visibility) => {
      await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
      expect((await review(1)).status).toBe(201);
      const limit = vi.fn(async () => true);
      for (const as of [CHAIR, PAT, ALEX, NOVA, ADMIN]) {
        const res = await readReview("set=birthday-party&number=1", as, on({ limit }));
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        expect(await json(res)).toMatchObject({ enabled: true, stale: false, review: { state: "done", text: "No problems found." } });
      }
      expect(limit).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["someone not on the list", STRANGER],
    ["another set's chair", OTHER],
  ])("refuses %s (403)", async (_, as) => {
    expect((await readReview("set=birthday-party&number=1", as)).status).toBe(403);
  });
  it("answers no review yet, and says when review is off", async () => {
    expect(await json(await readReview("set=birthday-party&number=1"))).toEqual({
      enabled: true,
      runnable: true,
      review: null,
      stale: false,
    });
    await t.db.prepare("UPDATE review_settings SET enabled = 0").run();
    expect((await json(await readReview("set=birthday-party&number=1")))["enabled"]).toBe(false);
  });
  it("says a new review cannot start while the endpoint is gone or the host is unconfirmed", async () => {
    expect((await json(await readReview("set=birthday-party&number=1", PAT, deps())))["runnable"]).toBe(false);
    await t.db.prepare("UPDATE review_settings SET confirmed_host = 'old.example.com'").run();
    expect(await json(await readReview("set=birthday-party&number=1"))).toMatchObject({ enabled: true, runnable: false });
  });
  it("marks a review stale when its proposal is withdrawn", async () => {
    expect((await review(2)).status).toBe(201);
    expect((await json(await readReview("set=birthday-party&number=2")))["stale"]).toBe(false);
    await t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = 'A.a1'").run();
    expect((await json(await readReview("set=birthday-party&number=2")))["stale"]).toBe(true);
  });
  it.each([
    ["no set", ""],
    ["no number (no whole-set review)", "set=birthday-party"],
    ["a doubled field", "set=birthday-party&number=1&number=1"],
    ["a bad set", "set=BIRTHDAY-PARTY&number=1"],
    ["a bad number", "set=birthday-party&number=0"],
    ["an extra field", "set=birthday-party&number=1&x=1"],
  ])("refuses %s (400)", async (_, q) => {
    expect((await readReview(q, CHAIR)).status).toBe(400);
  });
  it("finds no proposal or set that does not exist (404)", async () => {
    expect((await readReview("set=birthday-party&number=99", CHAIR)).status).toBe(404);
    expect((await readReview("set=nope&number=1", ADMIN)).status).toBe(404);
  });
});

describe("reviews are never published", () => {
  it("leave no trace in the snapshot or data_version", async () => {
    outbound.mockImplementation(async () => reply("REVIEW-TEXT-MARKER"));
    const before = (await t.db.prepare("SELECT data_version FROM instance_settings").first())!["data_version"];
    expect((await review(1)).status).toBe(201);
    expect((await t.db.prepare("SELECT data_version FROM instance_settings").first())!["data_version"]).toBe(before);
    expect(JSON.stringify(await assembleSnapshot(t.db, { now: () => NOW }))).not.toContain("REVIEW-TEXT-MARKER");
    const snap = await handleRead(new Request("https://example.org/api/snapshot", { headers: { "x-email": CHAIR } }), on());
    expect(await snap!.text()).not.toContain("REVIEW-TEXT-MARKER");
  });
});

describe("POST /api/admin/review-test", () => {
  it("is for admins only", async () => {
    expect((await call("/api/admin/review-test", { model: "m" }, CHAIR, on())).status).toBe(403);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("tries a model before review is on, with one tiny request, and writes no review", async () => {
    await t.db.prepare("UPDATE review_settings SET enabled = 0, model = NULL, confirmed_host = NULL").run();
    const res = await call("/api/admin/review-test", { model: "try-me" }, ADMIN, on());
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, connected: true, model: "try-me" });
    // Nothing but what every chat-completions service takes: a token limit goes by different names, and some refuse the other one.
    expect(sent().body).toEqual({ model: "try-me", stream: false, messages: [{ role: "user", content: "Reply with OK." }] });
    expect(await rows()).toEqual([]);
  });
  it("falls back to the saved model, and reports a refusal with its status and nothing else", async () => {
    outbound.mockImplementation(async () => new Response(`denied ${SECRET}`, { status: 401 }));
    const res = await call("/api/admin/review-test", {}, ADMIN, on());
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: true, connected: false, reason: "refused-key", status: 401 });
    expect(text).not.toContain(SECRET);
    expect(sent().body.model).toBe("gpt-test");
  });
  it("needs an endpoint (409) and a model (400)", async () => {
    expect((await call("/api/admin/review-test", { model: "m" }, ADMIN, deps({ outbound }))).status).toBe(409);
    await t.db.prepare("UPDATE review_settings SET enabled = 0, model = NULL").run();
    expect((await call("/api/admin/review-test", {}, ADMIN, on())).status).toBe(400);
    expect((await call("/api/admin/review-test", { model: "a\nb" }, ADMIN, on())).status).toBe(400);
  });
});

describe("automatic mode (each filed draft save)", () => {
  let work: Promise<unknown>[];
  const auto = (over: Partial<WriteDeps> = {}) => on({ background: (p) => void work.push(p), ...over });
  const settle = () => Promise.all(work);
  const draft = async (text: string) => ({
    set: "birthday-party",
    title: "Shorter",
    sections: [{ heading: "Justification", text: "Because." }],
    changes: [{ doc: "bylaws", baseSha: await sha256Hex(BASE), text }],
  });
  const proposeAs = async (as: string, d: WriteDeps, text = A1_TEXT) => call("/api/propose", await draft(text), as, d);
  const editAs = async (number: number, expectedRev: number, text: string, as: string, d: WriteDeps) =>
    call(`/api/proposal/${number}/edit`, { ...(await draft(text)), expectedRev }, as, d);
  beforeEach(async () => {
    work = [];
    await t.db.prepare("UPDATE review_settings SET mode = 'auto'").run();
  });

  it("reviews a new proposal and an edit after the save, recording the saved revision and charging the saver", async () => {
    const res = await proposeAs(PAT, auto());
    expect(res.status).toBe(201);
    const number = (await json(res))["number"] as number;
    await settle();
    expect(await rows()).toEqual([expect.objectContaining({ number, state: "done", revs_json: JSON.stringify({ [String(number)]: 1 }) })]);
    expect(await usage(PAT)).toBe(1);
    expect((await editAs(number, 1, BASE.replace(/30 days\.\n$/, "20 days.\n"), PAT, auto())).status).toBe(201);
    await settle();
    expect((await rows())[0]).toMatchObject({ revs_json: JSON.stringify({ [String(number)]: 2 }) });
    expect(await usage(PAT)).toBe(2);
    expect(outbound).toHaveBeenCalledTimes(2);
  });

  it("does not review a report that asks for no change", async () => {
    await t.db.prepare("UPDATE proposals SET lock_state = 'decided' WHERE id = 'A' AND set_id = 'birthday-party'").run();
    const report = { set: "birthday-party", title: "Report", sections: [], changes: [], minorityFor: "A" };
    expect((await call("/api/propose", report, PAT, auto())).status).toBe(201);
    await settle();
    expect(outbound).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });

  it("reviews an idea when it is filed, and never while it is unfiled", async () => {
    const sha = await sha256Hex(BASE);
    expect(
      (
        await call(
          "/api/passage-ideas",
          {
            set: "birthday-party",
            ideaId: IDEA,
            anchor: { docId: "bylaws", sha, start: 3, end: 4 },
            title: "Timing",
            question: "Shorter?",
          },
          PAT,
          auto(),
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await call(
          `/api/passage-ideas/${IDEA}/edit`,
          {
            set: "birthday-party",
            expectedRev: 1,
            title: "Timing",
            sections: [],
            changes: [{ doc: "bylaws", baseSha: sha, text: A1_TEXT }],
          },
          PAT,
          auto(),
        )
      ).status,
    ).toBe(201);
    await settle();
    expect(outbound).not.toHaveBeenCalled();
    const filed = await call(
      `/api/passage-ideas/${IDEA}/file`,
      { set: "birthday-party", expectedRev: 2, expectedVisibility: "private" },
      PAT,
      auto(),
    );
    expect(filed.status).toBe(201);
    const number = (await json(filed))["number"] as number;
    await settle();
    expect(await rows()).toEqual([expect.objectContaining({ number, state: "done", revs_json: JSON.stringify({ [String(number)]: 3 }) })]);
  });

  it("reviews a filed draft when its author accepts a wording suggestion, and not on a dismissal", async () => {
    const number = (await json(await proposeAs(PAT, on())))["number"] as number;
    const range = { docId: "bylaws", sha: await sha256Hex(A1_TEXT), start: 3, end: 4 };
    const suggest = (id: string) =>
      call(
        "/api/wording-suggestions",
        { set: "birthday-party", target: { number }, suggestionId: id, sourceRev: 1, range, replacement: "Allow 35 days." },
        LEE,
      );
    expect((await suggest(SUGGESTION)).status).toBe(201);
    const other = "82468298-f890-4fd7-9b51-52c97dab8abd";
    expect((await suggest(other)).status).toBe(201);
    expect(
      (await call(`/api/wording-suggestions/${other}/review`, { set: "birthday-party", expectedRev: 1, action: "dismiss" }, PAT, auto()))
        .status,
    ).toBe(201);
    await settle();
    expect(outbound).not.toHaveBeenCalled();
    expect(
      (
        await call(
          `/api/wording-suggestions/${SUGGESTION}/review`,
          { set: "birthday-party", expectedRev: 1, action: "accept" },
          PAT,
          auto(),
        )
      ).status,
    ).toBe(201);
    await settle();
    expect(await rows()).toEqual([expect.objectContaining({ number, revs_json: JSON.stringify({ [String(number)]: 2 }) })]);
    expect(await usage(PAT)).toBe(1);
  });

  it("does not review an unfiled idea when its author accepts a suggestion on it", async () => {
    const sha = await sha256Hex(BASE);
    expect(
      (
        await call(
          "/api/passage-ideas",
          {
            set: "birthday-party",
            ideaId: IDEA,
            anchor: { docId: "bylaws", sha, start: 3, end: 4 },
            title: "Timing",
            question: "Shorter?",
          },
          PAT,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await call(
          `/api/passage-ideas/${IDEA}/edit`,
          {
            set: "birthday-party",
            expectedRev: 1,
            title: "Timing",
            sections: [],
            changes: [{ doc: "bylaws", baseSha: sha, text: A1_TEXT }],
          },
          PAT,
        )
      ).status,
    ).toBe(201);
    const range = { docId: "bylaws", sha: await sha256Hex(A1_TEXT), start: 3, end: 4 };
    expect(
      (
        await call(
          "/api/wording-suggestions",
          { set: "birthday-party", target: { ideaId: IDEA }, suggestionId: SUGGESTION, sourceRev: 2, range, replacement: "Allow 35 days." },
          LEE,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await call(
          `/api/wording-suggestions/${SUGGESTION}/review`,
          { set: "birthday-party", expectedRev: 2, action: "accept" },
          PAT,
          auto(),
        )
      ).status,
    ).toBe(201);
    await settle();
    expect(outbound).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });

  it.each<[string, string | null, Partial<WriteDeps>]>([
    ["button mode", "UPDATE review_settings SET mode = 'button'", {}],
    ["review off", "UPDATE review_settings SET enabled = 0", {}],
    ["no background", null, { background: undefined }],
    ["no endpoint", null, { review: undefined }],
  ])("does nothing in %s", async (_, sql, over) => {
    if (sql) await t.db.prepare(sql).run();
    expect((await proposeAs(PAT, auto(over))).status).toBe(201);
    await settle();
    expect(outbound).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });

  it("never holds up a save on a hung endpoint", async () => {
    const hung = vi.fn<Outbound>(() => new Promise<Response>(() => {}));
    const res = await Promise.race([
      proposeAs(PAT, auto({ outbound: hung })),
      new Promise<"slow">((r) => setTimeout(() => r("slow"), 2_000)),
    ]);
    expect(res).not.toBe("slow");
    expect((res as Response).status).toBe(201);
    await until(() => hung.mock.calls.length === 1);
    expect(await Promise.race([settle().then(() => "settled"), new Promise((r) => setTimeout(() => r("pending"), 50))])).toBe("pending");
  });

  it("ends quietly when a review is already running or a limit is reached", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const number = (await json(await proposeAs(PAT, on())))["number"] as number;
    await t.db
      .prepare(
        "INSERT INTO reviews (set_id, number, state, run_id, model, revs_json, text, started_at, deadline_at, finished_at) VALUES ('birthday-party', ?, 'running', 'busy', 'gpt-test', '{}', NULL, ?, ?, NULL)",
      )
      .bind(number, NOW, at(600_000))
      .run();
    expect((await editAs(number, 1, BASE.replace(/30 days\.\n$/, "21 days.\n"), PAT, auto())).status).toBe(201);
    await settle();
    await t.db.prepare("DELETE FROM reviews").run();
    await t.db.prepare("UPDATE review_settings SET person_hourly_limit = 1").run();
    await t.db
      .prepare("INSERT INTO review_usage (fingerprint, window_start, count) VALUES (?, ?, 1)")
      .bind(await fingerprint(PAT, KEY), NOW)
      .run();
    expect((await editAs(number, 2, BASE.replace(/30 days\.\n$/, "22 days.\n"), PAT, auto())).status).toBe(201);
    await settle();
    await t.db
      .prepare("UPDATE review_settings SET person_hourly_limit = 5, hourly_limit = 1, window_start = ?, window_count = 1")
      .bind(NOW)
      .run();
    expect((await editAs(number, 3, BASE.replace(/30 days\.\n$/, "23 days.\n"), PAT, auto())).status).toBe(201);
    await settle();
    expect(outbound).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
  it("does not review an edit that leaves the wording as it was (title or sections only)", async () => {
    const number = (await json(await proposeAs(PAT, on())))["number"] as number;
    const b = { ...(await draft(A1_TEXT)), title: "A new title only", expectedRev: 1 };
    expect((await call(`/api/proposal/${number}/edit`, b, PAT, auto())).status).toBe(201);
    await settle();
    expect(outbound).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });

  it("keeps the last finished review when an automatic run fails", async () => {
    const number = (await json(await proposeAs(PAT, on())))["number"] as number;
    await t.db.prepare("UPDATE review_settings SET mode = 'button'").run();
    outbound.mockImplementation(async () => reply("A good review."));
    expect((await review(number, PAT)).status).toBe(201);
    await t.db.prepare("UPDATE review_settings SET mode = 'auto'").run();
    outbound.mockImplementation(async () => {
      throw new DOMException("slow", "TimeoutError");
    });
    expect((await editAs(number, 1, BASE.replace(/30 days\.\n$/, "24 days.\n"), PAT, auto())).status).toBe(201);
    await settle();
    expect(outbound).toHaveBeenCalledTimes(2);
    expect(await rows()).toEqual([
      expect.objectContaining({ state: "done", text: "A good review.", revs_json: JSON.stringify({ [String(number)]: 1 }) }),
    ]);
    expect((await json(await readReview(`set=birthday-party&number=${number}`)))["stale"]).toBe(true);
  });

  it("reviews only the latest save when a second save lands before the first run starts, charging the later saver once", async () => {
    const number = (await json(await proposeAs(PAT, on())))["number"] as number;
    let second: Promise<Response> | undefined;
    const racing = afterRead("SELECT enabled, confirmed_host, model, instructions, mode", async () => {
      second = editAs(number, 2, BASE.replace(/30 days\.\n$/, "28 days.\n"), PAT, auto());
      await second;
    });
    expect((await editAs(number, 1, BASE.replace(/30 days\.\n$/, "27 days.\n"), PAT, auto({ db: racing }))).status).toBe(201);
    await settle();
    expect((await second!).status).toBe(201);
    await settle();
    expect(outbound).toHaveBeenCalledTimes(1);
    expect(await rows()).toEqual([expect.objectContaining({ revs_json: JSON.stringify({ [String(number)]: 3 }) })]);
    expect(prompt()).toContain("28 days");
    expect(await usage(PAT)).toBe(1);
  });

  it.each([
    ["locked", "UPDATE proposals SET lock_state = 'considering'"],
    ["switched to button mode", "UPDATE review_settings SET mode = 'button'"],
  ])("does not call the service when the draft is %s after the background run found it eligible", async (_, sql) => {
    const number = (await json(await proposeAs(PAT, on())))["number"] as number;
    const racing = afterRead("SELECT p.state, p.lock_state, r.reason", () => t.db.prepare(sql).run());
    expect((await editAs(number, 1, BASE.replace(/30 days\.\n$/, "29 days.\n"), PAT, auto({ db: racing }))).status).toBe(201);
    await settle();
    expect(outbound).not.toHaveBeenCalled();
    expect(await usage(PAT)).toBe(0);
  });

  it("shows the last finished review, not a timeout, when an automatic run is abandoned past its deadline", async () => {
    const number = (await json(await proposeAs(PAT, on())))["number"] as number;
    await t.db.prepare("UPDATE review_settings SET mode = 'button'").run();
    outbound.mockImplementation(async () => reply("Kept review."));
    expect((await review(number, PAT)).status).toBe(201);
    await t.db.prepare("UPDATE review_settings SET mode = 'auto'").run();
    const hung = vi.fn<Outbound>(() => new Promise<Response>(() => {}));
    expect((await editAs(number, 1, BASE.replace(/30 days\.\n$/, "31 days.\n"), PAT, auto({ outbound: hung }))).status).toBe(201);
    await until(() => hung.mock.calls.length === 1);
    const later = on({ now: () => at(3_600_000) });
    expect((await json(await readReview(`set=birthday-party&number=${number}`, PAT, later)))["review"]).toMatchObject({
      state: "done",
      text: "Kept review.",
    });
    expect((await review(number, PAT, later)).status).toBe(201); // and the next run may start
  });

  it("does not review a draft locked between the save and the background run", async () => {
    const number = (await json(await proposeAs(PAT, on())))["number"] as number;
    const lock = () => t.db.prepare("UPDATE proposals SET lock_state = 'considering' WHERE number = ?").bind(number).run();
    const racing = afterRead("SELECT enabled, confirmed_host, model, instructions, mode", lock);
    expect((await editAs(number, 1, BASE.replace(/30 days\.\n$/, "26 days.\n"), PAT, auto({ db: racing }))).status).toBe(201);
    await settle();
    expect(outbound).not.toHaveBeenCalled();
  });
});

describe("D1 queries (Workers Free allows 50 per request, a batch counting as one)", () => {
  /** Counts every query and batch a request makes against D1. */
  const counting = () => {
    let n = 0;
    const raw = new WeakMap<object, D1Statement>();
    const wrap = (st: D1Statement): D1Statement => {
      const w: D1Statement = {
        bind: (...v) => wrap(st.bind(...v)),
        first: () => (n++, st.first()) as never,
        all: () => (n++, st.all()) as never,
        run: () => (n++, st.run()),
      };
      raw.set(w, st);
      return w;
    };
    const db: D1 = { prepare: (sql) => wrap(t.db.prepare(sql)), batch: (list) => (n++, t.db.batch(list.map((x) => raw.get(x) ?? x))) };
    return { db, count: () => n };
  };
  it.each([
    ["a proposal", 1],
    ["an amendment (its base is the parent's wording)", 2],
  ])("reviews %s in a handful of queries", async (_, number) => {
    const c = counting();
    expect((await review(number, PAT, on({ db: c.db }))).status).toBe(201);
    expect(c.count()).toBeLessThanOrEqual(number === 1 ? 8 : 11);
  });
});
