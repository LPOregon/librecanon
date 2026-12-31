import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { autoTitle } from "../core/autoTitle";
import { sha256Hex as setSha } from "../core/hash";
import { buildInterimRecord } from "../core/interim";
import { acceptable, type PassageRecord } from "../core/passageIdeas";
import type { Snapshot } from "../core/snapshot";
import { readStoredZip } from "../test/read-zip";
import { fingerprint } from "../core/members";
import { fileIdea } from "./passageIdeas";
import { handleRead, type EdgeCache } from "./read";
import { addEdition, addMember, addProposal, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";
import { KEY, ORIGIN, writeKit, json } from "./testkit";
import { memberOf } from "./writeKit";

let t: TestDb;
let sha: string;
const { call, deps, afterRead, archive: exportArchive, restore } = writeKit(() => t.db);
const BASE = "# Bylaws\n\nAllow 30 days.\nAllow 30 days.\n";
const IDEA = "82468298-f890-4fd7-9b51-52c97dab8aba";
const REPLY = "82468298-f890-4fd7-9b51-52c97dab8abb";
const FIRST = "82468298-f890-4fd7-9b51-52c97dab8abc";
const SECOND = "82468298-f890-4fd7-9b51-52c97dab8abd";
const route = "/api/passage-ideas";
const pat = "pat@example.org";
const lee = "lee@example.org";
const alex = "alex@example.org";
const nina = "nina@example.org";
const anchor = () => ({ docId: "bylaws", sha, start: 3, end: 4 });
const capture = (over: Record<string, unknown> = {}) =>
  call(route, { set: "birthday-party", ideaId: IDEA, anchor: anchor(), title: "Timing", question: "Should the deadline change?", ...over });
const get = async (selector: string, as?: string, readDeps = deps()) =>
  (await handleRead(
    new Request(`${ORIGIN}${route}?set=birthday-party&${selector}`, {
      headers: { ...(as && { "x-email": as }), "if-none-match": 'W/"anything"' },
    }),
    {
      ...readDeps,
      verify: async (r) => (r.headers.has("x-email") ? { email: r.headers.get("x-email")! } : new Response(null, { status: 401 })),
    },
  ))!;
const detail = async () => json(await get(`idea=${IDEA}`, pat));
const draft = (text: string) => ({
  title: "Timing",
  sections: [],
  changes: [{ doc: "bylaws", baseSha: sha, text }],
});
const edit = (expectedRev: number, text: string) => call(`${route}/${IDEA}/edit`, { set: "birthday-party", expectedRev, ...draft(text) });
const file = (expectedRev: number, expectedVisibility = "private") =>
  call(`${route}/${IDEA}/file`, { set: "birthday-party", expectedRev, expectedVisibility });

beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(async () => {
  await t.reset();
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
  sha = await setDocument(t.db, "birthday-party", "bylaws", BASE);
  for (const [email, name, roles, admin] of [
    [pat, "Pat Member", { "birthday-party": "member" }, true],
    [lee, "Lee Peer", { "birthday-party": "member" }, false],
    [alex, "Alex Alternate", { "birthday-party": "alternate" }, false],
    [nina, "Nina Nonvoting", { "birthday-party": "nonvoting" }, false],
    ["outsider@example.org", "Other Chair", { other: "chair" }, false],
    ["admin@example.org", "Admin Only", {}, true],
  ] as const) {
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles, admin });
  }
});

it("captures a question without wording on the second identical line", async () => {
  expect((await capture()).status).toBe(201);
  expect((await capture()).status).toBe(201);
  expect(await detail()).toMatchObject({
    idea: { ideaId: IDEA, anchor: anchor(), excerpt: "Allow 30 days.", author: "Pat Member", revision: 1, draft: { changes: [] } },
  });
  expect((await t.db.prepare("SELECT COUNT(*) AS count FROM proposals").first())?.["count"]).toBe(1);
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toEqual([]);
  expect((await capture({ anchor: { ...anchor(), sha: "0".repeat(64) } })).status).toBe(409);
  expect((await capture({ anchor: { ...anchor(), end: 999 } })).status).toBe(400);
  await setDocument(t.db, "birthday-party", "bylaws", BASE.replace("30 days.", "31 days."));
  expect(await json(await get("doc=bylaws", pat))).toMatchObject({ ideas: [{ ideaId: IDEA, earlierExcerpt: "Allow 30 days." }] });
});

it("keeps the words selected as the question's quote, and a resend must carry the same quote", async () => {
  expect((await capture({ quote: "" })).status).toBe(400);
  expect((await capture({ quote: "x".repeat(5_001) })).status).toBe(400);
  expect((await capture({ quote: "60 days" })).status).toBe(400); // not words of the anchored passage
  expect((await capture({ quote: "30 days" })).status).toBe(201);
  expect((await capture({ quote: "30 days" })).status).toBe(201);
  expect((await capture()).status).toBe(409);
  expect(await detail()).toMatchObject({ idea: { excerpt: "Allow 30 days.", quote: "30 days" } });
});

const worded = (text: string) => ({ sections: [], changes: [{ doc: "bylaws", baseSha: sha, text }] });
const with45 = () => BASE.replace(/30 days\.(?=\n$)/, "Allow 45 days.");

it("captures wording without a question", async () => {
  const saved = await capture({ question: undefined, draft: worded(with45()) });
  expect(saved.status, await saved.clone().text()).toBe(201);
  expect(await detail()).toMatchObject({
    idea: { ideaId: IDEA, revision: 1, draft: { changes: [{ docId: "bylaws", baseSha: sha, text: with45() }] } },
  });
  expect((await t.db.prepare("SELECT COUNT(*) AS count FROM proposals").first())?.["count"]).toBe(1);
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toEqual([]);
});

it("exports and restores a wording-only capture, whose question is empty", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const restored = await restore(await exportArchive(pat));
  expect(restored.status, await restored.clone().text()).toBe(201);
  const bare = structuredClone(await exportArchive(pat));
  for (const r of bare["proposalRevisions"] as Record<string, unknown>[]) r["changes_json"] = "[]";
  expect(await json(await restore(bare))).toMatchObject({ error: "invalid-archive" });
}, 20_000);

// Every ordinary write must leave a committee whose backup restores (#185).
const restores = async () => {
  const restored = await restore(await exportArchive(pat));
  expect(restored.status, await restored.clone().text()).toBe(201);
};

it.each([
  ["writes an automatic title again when the wording is edited", true],
  ["leaves a typed title alone when the wording is edited", false],
])("%s", async (_, automatic) => {
  const titleOf = (text: string) => autoTitle([{ structure: undefined, base: BASE, text }]);
  const next = with45().replace("45", "50");
  const title = automatic ? titleOf(with45()) : "Timing";
  expect((await capture({ question: undefined, title, draft: worded(with45()) })).status).toBe(201);
  const res = await call(`${route}/${IDEA}/edit`, { set: "birthday-party", expectedRev: 1, ...draft(next), title });
  expect(res.status, await res.clone().text()).toBe(201);
  expect(titleOf(next)).not.toBe(titleOf(with45()));
  expect(await detail()).toMatchObject({ idea: { title: automatic ? titleOf(next) : "Timing" } });
});

it("refuses an edit that would leave an idea with neither question nor wording", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const emptied = () =>
    call(`${route}/${IDEA}/edit`, { set: "birthday-party", expectedRev: 1, title: "Timing", sections: [], changes: [] });
  const refused = await emptied();
  expect([refused.status, await json(refused)]).toEqual([409, { error: "needs-wording" }]);
  // What the editor sends when the adopted wording is typed back: the document, unchanged.
  const typedBack = await edit(1, BASE);
  expect([typedBack.status, await json(typedBack)]).toEqual([409, { error: "needs-wording" }]);
  expect(await detail()).toMatchObject({ idea: { revision: 1 } });
  // Blank lines at the end are no wording either.
  const blankLines = await edit(1, `${BASE}\n`);
  expect([blankLines.status, await json(blankLines)]).toEqual([409, { error: "needs-wording" }]);
  await restores();
}, 20_000);

it("lets an idea with a question lose its wording", async () => {
  expect((await capture({ draft: worded(with45()) })).status).toBe(201);
  const emptied = await call(`${route}/${IDEA}/edit`, {
    set: "birthday-party",
    expectedRev: 1,
    title: "Timing",
    sections: [],
    changes: [],
  });
  expect(emptied.status, await emptied.clone().text()).toBe(201);
  await restores();
}, 20_000);

it("refuses to accept a suggestion that would empty an idea with no question", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(with45()) };
  const suggested = await call(
    "/api/wording-suggestions",
    { set: "birthday-party", target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 1, range, replacement: "Allow 30 days." },
    lee,
  );
  expect(suggested.status, await suggested.clone().text()).toBe(201);
  const refused = await call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 1, action: "accept" });
  expect([refused.status, await json(refused)]).toEqual([409, { error: "needs-wording" }]);
  expect(await detail()).toMatchObject({ idea: { revision: 1 }, suggestions: [{ disposition: "open" }] });
  await restores();
}, 20_000);

it("refuses a suggestion on an unfiled idea's wording once the adopted text has moved, in the idea's own words", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(with45()) };
  await setDocument(t.db, "birthday-party", "bylaws", `${BASE}\nAdded since.\n`);
  const res = await call(
    "/api/wording-suggestions",
    { set: "birthday-party", target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 1, range, replacement: "Allow 50 days." },
    alex,
  );
  expect([res.status, await json(res)]).toEqual([409, { error: "idea-behind" }]);
});

it("restores a suggestion withdrawn by someone since renamed", async () => {
  expect((await capture()).status).toBe(201);
  const suggested = await call(
    "/api/wording-suggestions",
    { set: "birthday-party", target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 1, range: anchor(), replacement: "Allow 50 days." },
    alex,
  );
  expect(suggested.status).toBe(201);
  const { id } = (await t.db.prepare("SELECT id FROM members WHERE name = 'Alex Alternate'").first<{ id: number }>())!;
  const renamed = await call("/api/members", { action: "rename", id, name: "Alex Newname" });
  expect(renamed.status, await renamed.clone().text()).toBeLessThan(300);
  expect((await call(`/api/wording-suggestions/${FIRST}/withdraw`, { set: "birthday-party" }, alex)).status).toBe(201);
  expect(await detail()).toMatchObject({
    suggestions: [{ author: "Alex Alternate", reviewedBy: "Alex Newname", disposition: "withdrawn" }],
  });
  await restores();
}, 20_000);

it("refuses half of a surrogate pair in a question, a reply and a suggestion, and keeps a whole emoji", async () => {
  expect((await capture({ question: "Why \uD83D?" })).status).toBe(400);
  expect((await capture({ title: "Why \uDE00" })).status).toBe(400);
  expect((await capture({ question: "Why \u{1F600}?" })).status).toBe(201);
  expect((await call(`${route}/${IDEA}/reply`, { set: "birthday-party", replyId: REPLY, body: "So \uD83D." })).status).toBe(400);
  const suggested = await call("/api/wording-suggestions", {
    set: "birthday-party",
    target: { ideaId: IDEA },
    suggestionId: FIRST,
    sourceRev: 1,
    range: anchor(),
    replacement: "Allow \uDE00 days.",
  });
  expect(suggested.status).toBe(400);
  await restores();
}, 20_000);

it("refuses a capture with neither question nor wording, and one whose wording has a stale base", async () => {
  expect((await capture({ question: undefined })).status).toBe(400);
  expect((await capture({ question: undefined, draft: { sections: [], changes: [] } })).status).toBe(400);
  expect(
    (await capture({ question: undefined, draft: { sections: [], changes: [{ doc: "bylaws", baseSha: "0".repeat(64), text: with45() }] } }))
      .status,
  ).toBe(409);
  expect((await t.db.prepare("SELECT COUNT(*) AS count FROM proposals").first())?.["count"]).toBe(0);
});

// SPEC §20 pin: an unfiled idea's wording reaches the per-document list only for a current set role.
it("lists an unfiled idea's wording for this document to a set role and to no one else", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const listed = await get("doc=bylaws", alex);
  expect(listed.headers.get("cache-control")).toBe("private, no-store");
  expect(await json(listed)).toMatchObject({
    ideas: [{ ideaId: IDEA, filed: null, changes: [{ docId: "bylaws", baseSha: sha, text: with45() }] }],
  });
  expect((await get("doc=rules", alex)).status).toBe(200);
  for (const outsider of ["missing@example.org", "outsider@example.org", "admin@example.org"]) {
    const refused = await get("doc=bylaws", outsider);
    expect(refused.status).toBe(403);
    expect(await refused.text()).not.toContain("Allow 45 days.");
  }
  expect((await get("doc=bylaws")).status).toBe(401);
  expect((await edit(1, with45())).status).toBe(201);
  expect((await file(2)).status).toBe(201);
  expect(((await json(await get("doc=bylaws", alex))) as { ideas: Record<string, unknown>[] }).ideas[0]).not.toHaveProperty("changes");
});

it("does not list an idea's wording after the member loses the set role mid-read", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const revoked = await fingerprint(alex, KEY);
  const readDeps = deps({
    db: {
      prepare: (statement) => t.db.prepare(statement),
      batch: async (batch) => {
        await t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ? AND set_id = 'birthday-party'").bind(revoked).run();
        return t.db.batch(batch);
      },
    },
  });
  const refused = await get("doc=bylaws", alex, readDeps);
  expect(refused.status).toBe(403);
  expect(await refused.text()).not.toContain("Allow 45 days.");
});

it.each(["private", "public", "redacted"])("requires a current same-set role in %s", async (visibility) => {
  expect((await capture()).status).toBe(201);
  await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
  const selector = `idea=${IDEA}`;
  expect((await get(selector)).status).toBe(401);
  for (const outsider of ["missing@example.org", "outsider@example.org", "admin@example.org"]) {
    expect((await get(selector, outsider)).status).toBe(403);
  }
  const authorized = await get(selector, alex);
  expect(authorized.status).toBe(200);
  expect(authorized.headers.get("cache-control")).toBe("private, no-store");
  expect(authorized.headers.has("etag")).toBe(false);
  expect(await authorized.text()).not.toContain("fingerprint");
});

it("files the same item and its exact saved wording once", async () => {
  expect((await capture()).status).toBe(201);
  expect((await file(1)).status).toBe(409);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  const before = await t.db.prepare("SELECT rowid AS row, number FROM proposals").first();
  expect(before?.["number"]).toBeNull();
  expect((await file(2, "redacted")).status).toBe(409);
  const filed = await file(2);
  expect(filed.status, await filed.clone().text()).toBe(201);
  expect(await json(filed)).toMatchObject({ ideaId: IDEA, id: "A", number: 1, revision: 3 });
  expect(await json(await file(2))).toMatchObject({ ideaId: IDEA, id: "A", number: 1, revision: 3 });
  expect(await t.db.prepare("SELECT rowid AS row, number FROM proposals").first()).toEqual({ row: before?.["row"], number: 1 });
  expect(await detail()).toMatchObject({
    idea: { ideaId: IDEA, filed: { id: "A", number: 1 }, revisions: [{ revision: 1 }, { revision: 2 }, { revision: 3 }] },
  });
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toMatchObject([
    { id: "A", revision: 3, author: "Pat Member", edits: { bylaws: [[3, 4, ["Allow 45 days."]]] } },
  ]);
});

const ideaNo = (n: number) => `82468298-f890-4fd7-9b51-${String(n).padStart(12, "0")}`;
const resolve = (ideaId: string, resolved: boolean, as?: string, d = deps()) =>
  call(`${route}/${ideaId}/resolve`, { set: "birthday-party", resolved }, as, d);

it("refuses a person's 21st open idea on a document, answers a resent one, and counts a reopened one", async () => {
  for (let n = 1; n <= 20; n++) expect((await capture({ ideaId: ideaNo(n) })).status).toBe(201);
  const over = await capture({ ideaId: ideaNo(21) });
  expect([over.status, await json(over)]).toEqual([409, { error: "too-many-ideas" }]);
  expect((await capture({ ideaId: ideaNo(20) })).status).toBe(201);
  expect((await call(route, { set: "birthday-party", ideaId: ideaNo(30), anchor: anchor(), title: "T", question: "Q?" }, lee)).status).toBe(
    201,
  );
  expect((await resolve(ideaNo(1), true)).status).toBe(201);
  expect((await capture({ ideaId: ideaNo(21) })).status).toBe(201);
  const reopened = await resolve(ideaNo(1), false);
  expect([reopened.status, await json(reopened)]).toEqual([409, { error: "too-many-ideas" }]);
});

describe("the last place under the idea limit", () => {
  // The check alone: the batch's guard has the same condition, and a wrapped statement cannot join a batch.
  const ROOM = "SELECT CASE WHEN (SELECT COUNT(*) FROM passage_ideas";
  const between = (action: () => Promise<unknown>) =>
    deps({ db: afterRead((sql) => sql.startsWith(ROOM) && sql.endsWith("ELSE 0 END AS ok"), action) });
  const open = () =>
    t.db
      .prepare("SELECT COUNT(*) AS n FROM passage_ideas WHERE resolved_at IS NULL")
      .first<{ n: number }>()
      .then((r) => r!.n);
  beforeEach(async () => {
    for (let n = 1; n <= 19; n++) expect((await capture({ ideaId: ideaNo(n) })).status).toBe(201);
  });

  it("goes to one of two new ideas", async () => {
    const lost = await call(
      route,
      { set: "birthday-party", ideaId: ideaNo(21), anchor: anchor(), title: "Timing", question: "Q?" },
      pat,
      between(() => capture({ ideaId: ideaNo(20) })),
    );
    expect([lost.status, await json(lost)]).toEqual([409, { error: "too-many-ideas" }]);
    expect(await open()).toBe(20);
  });

  it("goes to a new idea before a reopened one", async () => {
    expect((await resolve(ideaNo(1), true)).status).toBe(201);
    expect((await capture({ ideaId: ideaNo(20) })).status).toBe(201);
    const lost = await resolve(
      ideaNo(1),
      false,
      pat,
      between(() => capture({ ideaId: ideaNo(21) })),
    );
    expect([lost.status, await json(lost)]).toEqual([409, { error: "too-many-ideas" }]);
    expect(await open()).toBe(20);
  });

  it("answers a reopening sent twice as done, both times", async () => {
    expect((await resolve(ideaNo(1), true)).status).toBe(201);
    expect((await capture({ ideaId: ideaNo(20) })).status).toBe(201);
    const twice = await resolve(
      ideaNo(1),
      false,
      pat,
      between(() => resolve(ideaNo(1), false)),
    );
    expect([twice.status, await json(twice)]).toMatchObject([201, { ideaId: ideaNo(1), resolved: false }]);
    expect(await open()).toBe(20);
  });
});

it("lists a resolved idea as worded without sending its wording", async () => {
  expect((await capture({ draft: worded(with45()) })).status).toBe(201);
  const listed = async () => ((await json(await get("doc=bylaws", pat))) as { ideas: Record<string, unknown>[] }).ideas[0]!;
  expect(await listed()).toHaveProperty("changes");
  expect(await listed()).not.toHaveProperty("worded");
  expect((await resolve(IDEA, true)).status).toBe(201);
  expect(await listed()).toMatchObject({ worded: true });
  expect(await listed()).not.toHaveProperty("changes");
});

it("lists a question's newest open wording suggestion for its card, and drops it once dismissed", async () => {
  expect((await capture()).status).toBe(201);
  const suggest = (suggestionId: string, replacement: string) =>
    call(
      "/api/wording-suggestions",
      { set: "birthday-party", target: { ideaId: IDEA }, suggestionId, sourceRev: 1, range: anchor(), replacement },
      alex,
    );
  expect((await suggest(FIRST, "Allow 50 days.")).status).toBe(201);
  expect((await suggest(SECOND, "Allow 60 days.")).status).toBe(201);
  const listed = async () => ((await json(await get("doc=bylaws", alex))) as { ideas: Record<string, unknown>[] }).ideas[0];
  expect(await listed()).toMatchObject({ suggestion: { range: anchor(), replacement: "Allow 60 days." } });
  for (const id of [SECOND, FIRST])
    expect((await call(`/api/wording-suggestions/${id}/review`, { set: "birthday-party", expectedRev: 1, action: "dismiss" })).status).toBe(
      201,
    );
  expect(await listed()).not.toHaveProperty("suggestion");
});

it.each(["resolved", "filed"])("lists no suggested wording for a %s idea", async (state) => {
  expect((await capture()).status).toBe(201);
  const body = { set: "birthday-party", target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 1, range: anchor() };
  expect((await call("/api/wording-suggestions", { ...body, replacement: "Allow 50 days." }, alex)).status).toBe(201);
  const listed = async () => ((await json(await get("doc=bylaws", pat))) as { ideas: Record<string, unknown>[] }).ideas[0];
  expect(await listed()).toHaveProperty("suggestion");
  if (state === "resolved") expect((await resolve(IDEA, true)).status).toBe(201);
  else {
    expect((await edit(1, with45())).status).toBe(201);
    expect((await file(2)).status).toBe(201);
    const later = { target: { number: 1 }, suggestionId: SECOND, sourceRev: 3, range: { ...anchor(), sha: await setSha(with45()) } };
    const res = await call("/api/wording-suggestions", { ...body, ...later, replacement: "Allow 60 days." }, alex);
    expect(res.status, await res.clone().text()).toBe(201);
  }
  expect(await listed()).not.toHaveProperty("suggestion");
});

it("refuses an idea's wording over the line limit", async () => {
  expect((await capture()).status).toBe(201);
  const over = await edit(1, BASE + "Line.\n".repeat(300));
  expect([over.status, await json(over)]).toEqual([413, { error: "too-many-lines" }]);
  const long = BASE + "Line.\n".repeat(300);
  const captured = await capture({ ideaId: ideaNo(1), draft: worded(long) });
  expect([captured.status, await json(captured)]).toEqual([413, { error: "too-many-lines" }]);
  // Stored before the adopted text was shortened, say.
  expect((await edit(1, with45())).status).toBe(201);
  await t.db.prepare("UPDATE proposal_revisions SET changes_json = json_set(changes_json, '$[0].text', ?) WHERE rev = 2").bind(long).run();
  const filed = await file(2);
  expect([filed.status, await json(filed)]).toEqual([413, { error: "too-many-lines" }]);
});

it("refuses an idea's wording more than 100,000 bytes longer than the adopted text", async () => {
  // Two-byte letters, so the limit is bytes and not characters.
  const at = `${BASE}${"é".repeat(49_999)}x\n`;
  const over = `${BASE}${"é".repeat(50_000)}\n`;
  const captured = await capture({ draft: worded(over) });
  expect([captured.status, await json(captured)]).toEqual([413, { error: "too-large" }]);
  expect((await capture({ draft: worded(at) })).status).toBe(201);
  const edited = await edit(1, over);
  expect([edited.status, await json(edited)]).toEqual([413, { error: "too-large" }]);
  const range = { ...anchor(), sha: await setSha(at) };
  const suggested = await call(
    "/api/wording-suggestions",
    { set: "birthday-party", target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 1, range, replacement: "Allow 30 days or so." },
    lee,
  );
  expect(suggested.status, await suggested.clone().text()).toBe(201);
  const accepted = await call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 1, action: "accept" });
  expect([accepted.status, await json(accepted)]).toEqual([413, { error: "too-large" }]);
});

it("says that an amendment under consideration holds up accepting", async () => {
  expect((await capture({ draft: worded(with45()) })).status).toBe(201);
  expect((await file(1)).status).toBe(201);
  const changes = [{ doc: "bylaws", baseSha: await setSha(with45()), text: with45().replace("45", "50") }];
  const amended = await call("/api/propose", { set: "birthday-party", parent: 1, title: "Fifty", sections: [], changes }, lee);
  expect(amended.status, await amended.clone().text()).toBe(201);
  expect(await detail()).not.toHaveProperty("amendmentPending");
  await t.db.prepare("UPDATE proposals SET lock_state = 'considering' WHERE parent_id IS NOT NULL").run();
  expect(await detail()).toMatchObject({ amendmentPending: true });
});

it("lets the author alone withdraw an open suggestion, once, keeping its text and marking it withdrawn", async () => {
  expect((await capture()).status).toBe(201);
  const suggest = (suggestionId: string) =>
    call(
      "/api/wording-suggestions",
      { set: "birthday-party", target: { ideaId: IDEA }, suggestionId, sourceRev: 1, range: anchor(), replacement: "Allow 50 days." },
      alex,
    );
  const withdraw = (id: string, as: string, over: Record<string, unknown> = {}) =>
    call(`/api/wording-suggestions/${id}/withdraw`, { set: "birthday-party", ...over }, as);
  expect((await suggest(FIRST)).status).toBe(201);
  expect((await suggest(SECOND)).status).toBe(201);
  expect((await withdraw(FIRST, pat)).status).toBe(404); // not even the idea's author
  expect((await withdraw(FIRST, alex, { replacement: "edit" })).status).toBe(400); // no edit
  expect((await withdraw("not-a-uuid", alex)).status).toBe(400);
  expect((await withdraw(FIRST, alex)).status).toBe(201);
  expect((await withdraw(FIRST, alex)).status).toBe(404);
  expect(
    (await call(`/api/wording-suggestions/${SECOND}/review`, { set: "birthday-party", expectedRev: 1, action: "dismiss" })).status,
  ).toBe(201);
  expect((await withdraw(SECOND, alex)).status).toBe(409); // already reviewed
  const asAlex = (await json(await get(`idea=${IDEA}`, alex))) as { suggestions: Record<string, unknown>[] };
  expect(asAlex.suggestions[0]).toMatchObject({
    replacement: "Allow 50 days.",
    disposition: "withdrawn",
    reviewedBy: "Alex Alternate",
    mine: true,
  });
  expect(asAlex.suggestions[1]).toMatchObject({ disposition: "dismissed", mine: true });
  const asPat = (await detail()) as { suggestions: Record<string, unknown>[] };
  expect(asPat.suggestions[0]).not.toHaveProperty("mine");
  const prints = (await t.db.prepare("SELECT author_fingerprint AS f FROM passage_suggestions").all<{ f: string }>()).results;
  for (const { f } of prints) expect(JSON.stringify([asPat, asAlex])).not.toContain(f); // no fingerprint leaves the Worker
});

it("keeps a suggestion on the wording when only alternatives were related since, in the detail, the list and its review", async () => {
  expect((await capture()).status).toBe(201);
  const sent = await call(
    "/api/wording-suggestions",
    { set: "birthday-party", target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 1, range: anchor(), replacement: "Allow 50 days." },
    alex,
  );
  expect(sent.status).toBe(201);
  // A `relate` revision copies the wording with other alternatives (SPEC §5).
  await t.db.batch([
    t.db.prepare(
      "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, created_at) SELECT set_id, proposal_id, 2, editor_name, 'relate', title, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, created_at FROM proposal_revisions WHERE rev = 1",
    ),
    t.db.prepare("UPDATE proposals SET current_rev = 2"),
  ]);
  expect(await detail()).toMatchObject({ revision: 2, wordingFrom: 1, suggestions: [{ suggestionId: FIRST, sourceRev: 1 }] });
  const list = (await json(await get("doc=bylaws", alex))) as { ideas: Record<string, unknown>[] };
  expect(list.ideas[0]).toMatchObject({ suggestion: { replacement: "Allow 50 days." } });
  const accepted = await call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 2, action: "accept" });
  expect(accepted.status, await accepted.clone().text()).toBe(201);
});

it("says a suggestion written straight on the adopted text no longer stands on it once that text has changed", async () => {
  expect((await capture()).status).toBe(201); // a question: it has no wording of its own, so its page shows the adopted text
  const body = { target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 1, range: anchor(), replacement: "Allow 50 days." };
  expect((await call("/api/wording-suggestions", { set: "birthday-party", ...body }, alex)).status).toBe(201);
  const read = async () => {
    const record = (await detail()) as unknown as PassageRecord;
    return { record, suggestion: record.suggestions[0]! };
  };
  const before = await read();
  expect(before.suggestion).not.toHaveProperty("moved");
  expect(acceptable(before.record, before.suggestion)).toBe(true);
  const changed = BASE.replace("30 days.", "31 days.");
  await setDocument(t.db, "birthday-party", "bylaws", changed);
  const { record, suggestion } = await read();
  expect(suggestion).toMatchObject({ moved: true });
  expect(acceptable(record, suggestion)).toBe(false);
  const accept = (more = {}) =>
    call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 1, action: "accept", ...more });
  expect((await accept()).status).toBe(409);
  // Placed on the text as it now reads, it is taken.
  expect((await accept({ reviewedRange: { ...anchor(), sha: await setSha(changed) } })).status).toBe(201);
});

it("says so of an amendment, whose parent changed a document it does not, and never of a document the target changes itself", async () => {
  const RULES = "# Rules\n\nAlpha.\nBeta.\n";
  await setDocument(t.db, "birthday-party", "rules", RULES);
  const file = async (body: Record<string, unknown>) => {
    const res = await call("/api/propose", { set: "birthday-party", sections: [], ...body }, pat);
    expect(res.status, await res.clone().text()).toBe(201);
    return (await json(res)) as { id: string; number: number };
  };
  const text = BASE.replace("30 days.", "31 days.");
  const parent = await file({ title: "Parent", changes: [{ doc: "bylaws", baseSha: await setSha(BASE), text }] });
  const child = await file({
    title: "Child",
    parent: parent.number,
    changes: [{ doc: "rules", baseSha: await setSha(RULES), text: RULES.replace("Alpha", "Omega") }],
  });
  const suggest = (suggestionId: string, docId: string, sha: string, start: number) =>
    call(
      "/api/wording-suggestions",
      {
        set: "birthday-party",
        target: { number: child.number },
        suggestionId,
        sourceRev: 1,
        range: { docId, sha, start, end: start + 1 },
        replacement: "Gamma.",
      },
      alex,
    );
  const line = text.split("\n").findIndex((l) => l.includes("31 days."));
  expect((await suggest(FIRST, "bylaws", await setSha(text), line)).status).toBe(201);
  expect((await suggest(SECOND, "rules", await setSha(RULES.replace("Alpha", "Omega")), 3)).status).toBe(201);
  const moved = async () => {
    const record = (await json(await get(`number=${child.number}`, pat))) as unknown as PassageRecord;
    return Object.fromEntries(record.suggestions.map((s) => [s.range.docId, s.moved ?? false]));
  };
  expect(await moved()).toEqual({ bylaws: false, rules: false });
  const edited = await call(
    `/api/proposal/${parent.number}/edit`,
    {
      set: "birthday-party",
      expectedRev: 1,
      title: "Parent",
      sections: [],
      alternatives: [],
      changes: [{ doc: "bylaws", baseSha: await setSha(BASE), text: BASE.replace("30 days.", "32 days.") }],
    },
    pat,
  );
  expect(edited.status, await edited.clone().text()).toBe(201);
  expect(await moved()).toEqual({ bylaws: true, rules: false });
});

it("keeps and re-reviews two suggestions against one revision", async () => {
  expect((await capture()).status).toBe(201);
  const edited = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, edited)).status).toBe(201);
  const stamp = { ...anchor(), sha: await setSha(edited) };
  const suggest = (suggestionId: string, replacement: string, as: string) =>
    call(
      "/api/wording-suggestions",
      {
        set: "birthday-party",
        target: { ideaId: IDEA },
        suggestionId,
        sourceRev: 2,
        range: stamp,
        replacement,
      },
      as,
    );
  const review = (suggestionId: string, expectedRev: number, reviewedRange?: typeof stamp, as = pat) =>
    call(
      `/api/wording-suggestions/${suggestionId}/review`,
      { set: "birthday-party", expectedRev, action: "accept", ...(reviewedRange && { reviewedRange }) },
      as,
    );
  expect((await suggest(FIRST, "Allow 50 days.", lee)).status).toBe(201);
  expect((await suggest(SECOND, "Allow 60 days.", alex)).status).toBe(201);
  expect((await review(FIRST, 2, undefined, lee)).status).toBe(403);
  expect((await review(FIRST, 2)).status).toBe(201);
  expect((await review(SECOND, 3)).status).toBe(409);
  const reviewedRange = { ...stamp, sha: await setSha(edited.replace("45 days.", "50 days.")) };
  expect(await detail()).toMatchObject({
    suggestions: [
      { suggestionId: FIRST, sourceRev: 2, author: "Lee Peer", appliedRev: 3 },
      { suggestionId: SECOND, sourceRev: 2, author: "Alex Alternate", excerpt: "Allow 45 days.", disposition: "open" },
    ],
  });
  expect((await edit(3, edited.replace("45 days.", "55 days."))).status).toBe(201);
  expect((await review(SECOND, 3, reviewedRange)).status).toBe(409);
  expect((await review(SECOND, 4, { ...stamp, sha: await setSha(edited.replace("45 days.", "55 days.")) })).status).toBe(201);
  expect((await call(`${route}/${IDEA}/reply`, { set: "birthday-party", replyId: REPLY, body: "Internal reply." }, alex)).status).toBe(201);
  expect((await call(`${route}/${IDEA}/resolve`, { set: "birthday-party", resolved: true })).status).toBe(201);
  expect(await detail()).toMatchObject({ idea: { resolvedBy: "Pat Member" } });
  // Taken back or settled: nobody files it until it is reopened.
  const refused = await file(5);
  expect([refused.status, await json(refused)]).toEqual([409, { error: "idea-resolved" }]);
  expect((await call(`${route}/${IDEA}/resolve`, { set: "birthday-party", resolved: false })).status).toBe(201);
  expect((await file(5)).status).toBe(201);
  const snapshot = JSON.stringify(await assembleSnapshot(t.db));
  for (const privateText of ["Internal reply.", "Alex Alternate", "Should the deadline change?", IDEA]) {
    expect(snapshot).not.toContain(privateText);
  }
  expect(await detail()).toMatchObject({ replies: [{ replyId: REPLY, author: "Alex Alternate" }] });
});

it("rolls back when the adopted base moves after capture checks", async () => {
  const d = deps({
    db: afterRead("SELECT text FROM documents", () => setDocument(t.db, "birthday-party", "bylaws", BASE.replace("30 days.", "31 days."))),
  });
  const res = await call(
    route,
    { set: "birthday-party", ideaId: IDEA, anchor: anchor(), title: "Timing", question: "Discuss it?" },
    pat,
    d,
  );
  expect(res.status).toBe(409);
  expect(await t.db.prepare("SELECT COUNT(*) AS count FROM proposals").first()).toEqual({ count: 0 });
});

it("round-trips a private idea and rejects a malformed anchor", async () => {
  expect((await capture()).status).toBe(201);
  const replacement = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, replacement)).status).toBe(201);
  expect((await call(`${route}/${IDEA}/reply`, { set: "birthday-party", replyId: REPLY, body: "Internal reply." }, alex)).status).toBe(201);
  const before = await detail();
  const archive = await exportArchive(pat);
  expect(archive["passageIdeas"]).toMatchObject([{ idea_id: IDEA }]);
  const restored = await restore(archive);
  expect(restored.status, await restored.clone().text()).toBe(201);
  expect(await detail()).toEqual({ ...before, dataVersion: Number(before["dataVersion"]) + 1 });

  const invalid = structuredClone(archive);
  (invalid["passageIdeas"] as Record<string, unknown>[])[0]!["end_line"] = 999;
  expect(await json(await restore(invalid))).toMatchObject({ error: "invalid-archive" });
  expect((await detail())["dataVersion"]).toBe(Number(before["dataVersion"]) + 1);
});

it("serializes filing with ordinary ID allocation and prevents direct decisions on an idea", async () => {
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  expect((await call("/api/status", { set: "birthday-party", number: 1, event: "status", status: "draft" })).status).toBe(404);
  const concurrent = await Promise.all([
    file(2),
    call("/api/propose", { set: "birthday-party", ...draft(BASE.replace("30 days.", "55 days.")) }, lee),
  ]);
  expect(concurrent.map((response) => response.status)).toEqual([201, 201]);
  const formal = await Promise.all(concurrent.map(json));
  expect(formal.map((result) => result["number"]).sort()).toEqual([1, 2]);
  expect(formal.map((result) => result["id"]).sort()).toEqual(["A", "B"]);
});

it("files nothing when the idea is taken back while the filing is under way", async () => {
  expect((await capture()).status).toBe(201);
  expect((await edit(1, BASE.replace("30 days.", "45 days."))).status).toBe(201);
  const filed = async () => (await t.db.prepare("SELECT count(*) AS n FROM proposals").first<{ n: number }>())!.n;
  const before = await filed();
  const racing = deps({
    db: afterRead("SELECT id FROM proposals WHERE set_id = ?", () =>
      t.db
        .prepare("UPDATE passage_ideas SET resolved_at = '2026-12-25T00:00:00Z', resolved_by = 'Pat Member' WHERE idea_id = ?")
        .bind(IDEA)
        .run(),
    ),
  });
  const refused = await call(
    `${route}/${IDEA}/file`,
    { set: "birthday-party", expectedRev: 2, expectedVisibility: "private" },
    pat,
    racing,
  );
  expect([refused.status, await json(refused)]).toEqual([409, { error: "idea-resolved" }]);
  expect(await filed()).toBe(before);
});

it("rolls back filing when the author loses their role or the batch fails after numbering", async () => {
  expect((await capture()).status).toBe(201);
  expect((await edit(1, BASE.replace("30 days.", "45 days."))).status).toBe(201);
  const fileArgs = { set: "birthday-party", expectedRev: 2, expectedVisibility: "private" };
  const print = await fingerprint(pat, KEY);
  const demoted = deps({
    db: afterRead("SELECT id FROM proposals WHERE set_id = ?", async () => {
      await t.db
        .prepare("UPDATE member_roles SET role = 'alternate' WHERE set_id = 'birthday-party' AND fingerprint = ?")
        .bind(print)
        .run();
    }),
  });
  expect((await call(`${route}/${IDEA}/file`, fileArgs, pat, demoted)).status).toBe(403);
  await t.db.prepare("UPDATE member_roles SET role = 'member' WHERE set_id = 'birthday-party' AND fingerprint = ?").bind(print).run();
  let batches = 0;
  const broken = deps({
    db: {
      prepare: (statement) => t.db.prepare(statement),
      batch: (batch) =>
        t.db.batch(++batches === 3 ? [...batch, t.db.prepare("UPDATE instance_settings SET visibility = 'invalid'")] : batch),
    },
  });
  expect((await call(`${route}/${IDEA}/file`, fileArgs, pat, broken)).status).toBe(503);
  expect(await detail()).toMatchObject({ idea: { revision: 2, filed: null } });
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toEqual([]);
});

const chairAddr = "chair@example.org";
const withChair = async () =>
  addMember(t.db, { fingerprint: await fingerprint(chairAddr, KEY), name: "Chris Chair", roles: { "birthday-party": "chair" } });
const fileWith = (extra: Record<string, unknown>, as = pat, d = deps()) =>
  call(`${route}/${IDEA}/file`, { set: "birthday-party", expectedRev: 1, expectedVisibility: "private", ...extra }, as, d);

it("lets the set's chair file a member's idea; the author stays the proposer and the chair is the revision editor", async () => {
  await withChair();
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  expect((await fileWith({}, chairAddr)).status).toBe(201);
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toMatchObject([{ id: "A", author: "Pat Member" }]);
  const editor = await t.db
    .prepare("SELECT editor_name FROM proposal_revisions WHERE set_id = 'birthday-party' AND proposal_id = 'A' ORDER BY rev DESC LIMIT 1")
    .first();
  expect(editor).toEqual({ editor_name: "Chris Chair" });
});

it("makes the chair the proposer when filing an alternate's idea, since an alternate cannot edit a proposal", async () => {
  await withChair();
  expect(
    (await call(route, { set: "birthday-party", anchor: anchor(), title: "Timing", ideaId: IDEA, draft: worded(with45()) }, alex)).status,
  ).toBe(201);
  expect(
    (await call(`${route}/${IDEA}/file`, { set: "birthday-party", expectedRev: 1, expectedVisibility: "private" }, chairAddr)).status,
  ).toBe(201);
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toMatchObject([{ id: "A", author: "Chris Chair" }]);
});

// SPEC §10: people who read and comment (alternate, non-voting) may put a question or a suggested wording on a passage, as at a meeting.
// Developing the wording, filing and amending stay with members and the chair.
it("lets an alternate and a non-voting member capture a question and a wording suggestion on a passage", async () => {
  const body = { set: "birthday-party", anchor: anchor(), title: "Timing" };
  for (const [who, n] of [
    [alex, 0],
    [nina, 1],
  ] as const) {
    const ideaId = n === 0 ? IDEA : REPLY;
    expect((await call(route, { ...body, ideaId, question: "Why thirty?" }, who)).status).toBe(201);
    const wording = REPLY.replace(/b$/, n === 0 ? "e" : "f");
    expect((await call(route, { ...body, ideaId: wording, draft: worded(with45()) }, who)).status).toBe(201);
  }
  expect((await call(route, { ...body, ideaId: FIRST, question: "Why thirty?" }, "outsider@example.org")).status).toBe(403);
});

it("keeps developing, filing and editing a passage idea with its author or chair when the author only comments", async () => {
  await withChair();
  expect(
    (await call(route, { set: "birthday-party", ideaId: IDEA, anchor: anchor(), title: "Timing", question: "Why thirty?" }, nina)).status,
  ).toBe(201);
  const seen = (await json(await get(`idea=${IDEA}`, nina))) as { canEdit: boolean; canFile: boolean; canResolve: boolean };
  expect(seen).toMatchObject({ canEdit: false, canFile: false, canResolve: true });
  expect((await call(`${route}/${IDEA}/edit`, { set: "birthday-party", expectedRev: 1, ...draft(with45()) }, nina)).status).toBe(403);
  expect((await fileWith({}, nina)).status).toBe(403);
  expect((await call(`${route}/${IDEA}/reply`, { set: "birthday-party", replyId: REPLY, body: "Thanks." }, nina)).status).toBe(201);
  expect((await t.db.prepare("SELECT COUNT(*) AS count FROM proposals WHERE number IS NOT NULL").first())?.["count"]).toBe(0);
});

it("refuses filing by a member who is not the author, a chair of another set, and an alternate", async () => {
  await withChair();
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  for (const who of [lee, alex, "outsider@example.org"]) expect((await fileWith({}, who)).status).toBe(403);
  expect((await t.db.prepare("SELECT COUNT(*) AS count FROM proposals WHERE number IS NOT NULL").first())?.["count"]).toBe(0);
});

const filedOrigin = async () => ({
  revision: (
    await t.db
      .prepare("SELECT origin_text FROM proposal_revisions WHERE set_id = 'birthday-party' AND proposal_id = 'A' AND reason = 'file'")
      .first()
  )?.["origin_text"],
  snapshot: (await assembleSnapshot(t.db)).sets[0]?.proposals[0]?.origin,
});

it.each(["private", "public", "redacted"])(
  "credits the suggester on a proposal filed in another name, unless the instance is %s",
  async (visibility) => {
    await withChair();
    await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
    expect(
      (await call(route, { set: "birthday-party", anchor: anchor(), title: "Timing", ideaId: IDEA, draft: worded(with45()) }, nina)).status,
    ).toBe(201);
    expect((await fileWith({ expectedVisibility: visibility }, chairAddr)).status).toBe(201);
    const origin = visibility === "redacted" ? undefined : "Suggested by Nina Nonvoting";
    expect(await filedOrigin()).toEqual({ revision: origin ?? null, snapshot: origin });
  },
);

it.each([
  ["their own idea", pat],
  ["a member's idea, which stays that member's", chairAddr],
])("writes no origin when the author or the chair files %s", async (_, filer) => {
  await withChair();
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  expect((await fileWith({}, filer)).status).toBe(201);
  expect(await filedOrigin()).toEqual({ revision: null, snapshot: undefined });
});

it("writes the given title and sections into the filed revision atomically, and refuses a stale revision", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const sections = [{ heading: "Justification", text: "Fixes a typo." }];
  expect((await fileWith({ title: "Change to 4.1", sections, expectedRev: 9 })).status).toBe(409);
  expect((await fileWith({ title: "", sections })).status).toBe(400);
  expect((await fileWith({ title: "Change to 4.1", sections: [{ heading: "#x", text: "y" }] })).status).toBe(400);
  expect((await t.db.prepare("SELECT COUNT(*) AS count FROM proposals WHERE number IS NOT NULL").first())?.["count"]).toBe(0);
  expect((await fileWith({ title: "Change to 4.1", sections })).status).toBe(201);
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toMatchObject([
    { id: "A", title: "Change to 4.1", body: [{ heading: "Justification", text: "Fixes a typo." }] },
  ]);
});

it("refuses and rolls back a chair filing when the chair loses the role mid-file", async () => {
  await withChair();
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const print = await fingerprint(chairAddr, KEY);
  const demoted = deps({
    db: afterRead("SELECT id FROM proposals WHERE set_id = ?", async () => {
      await t.db
        .prepare("UPDATE member_roles SET role = 'alternate' WHERE set_id = 'birthday-party' AND fingerprint = ?")
        .bind(print)
        .run();
    }),
  });
  expect((await fileWith({}, chairAddr, demoted)).status).toBe(403);
  expect((await t.db.prepare("SELECT COUNT(*) AS count FROM proposals WHERE number IS NOT NULL").first())?.["count"]).toBe(0);
});

it("gives suggestion activity markers only to a current role in the set", async () => {
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  expect((await file(2)).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(saved) };
  expect(
    (
      await call(
        "/api/wording-suggestions",
        { set: "birthday-party", target: { number: 1 }, suggestionId: FIRST, sourceRev: 3, range, replacement: "Allow 50 days." },
        lee,
      )
    ).status,
  ).toBe(201);
  const activity = async (query: string, as?: string) =>
    (await handleRead(new Request(`${ORIGIN}/api/passage-ideas/activity?${query}`, { headers: as ? { "x-email": as } : {} }), {
      ...deps(),
      verify: async (r) => (r.headers.has("x-email") ? { email: r.headers.get("x-email")! } : new Response(null, { status: 401 })),
    }))!;
  const items = async (response: Response) => (await json(response))["items"];
  const row = { number: 1, suggestionId: FIRST, open: true, disposition: "open" };
  // Pat reviews #1, Lee suggested it, Alex and the chair do neither: only the reviewer is told who, only the suggester that it is theirs.
  await withChair();
  for (const [reader, expected] of [
    [pat, { ...row, author: "Lee Peer" }],
    // Where their own waiting one is, so their page can name the place.
    [lee, { ...row, mine: true, range }],
    [alex, row],
    [chairAddr, row],
  ] as const) {
    const allowed = await activity("set=birthday-party&numbers=1,2", reader);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("cache-control")).toBe("private, no-store");
    expect(await items(allowed)).toEqual([expected]);
  }
  // Committee reads are not redacted (SPEC §20), as on the record read.
  await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
  expect(await items(await activity("set=birthday-party&numbers=1", pat))).toEqual([{ ...row, author: "Lee Peer" }]);
  // With no signed-in author, as on an import, the chair reviews it.
  await t.db.prepare("UPDATE proposals SET proposer_fingerprint = NULL WHERE set_id = 'birthday-party' AND id = 'A'").run();
  expect(await items(await activity("set=birthday-party&numbers=1", chairAddr))).toEqual([{ ...row, author: "Lee Peer" }]);
  expect(await items(await activity("set=birthday-party&numbers=1", pat))).toEqual([row]);
  // Once reviewed (accepted, dismissed or withdrawn all set `reviewed_at`) it is listed but no longer open; so is one offered as an amendment.
  await t.db
    .prepare(
      "UPDATE passage_suggestions SET reviewed_at = 'now', reviewed_by = 'Pat Member' WHERE set_id = 'birthday-party' AND suggestion_id = ?",
    )
    .bind(FIRST)
    .run();
  expect(await items(await activity("set=birthday-party&numbers=1", pat))).toEqual([{ ...row, open: false, disposition: "dismissed" }]);
  // The suggester's own declined one also says what it suggested, so their page can tell it has been typed in since.
  expect(await items(await activity("set=birthday-party&numbers=1", lee))).toEqual([
    {
      ...row,
      open: false,
      disposition: "dismissed",
      mine: true,
      words: { range, excerpt: "Allow 45 days.", replacement: "Allow 50 days." },
    },
  ]);
  // The chair, who reviews it here, is told who and none of the words.
  expect(await items(await activity("set=birthday-party&numbers=1", chairAddr))).toEqual([
    { ...row, open: false, disposition: "dismissed", author: "Lee Peer" },
  ]);
  // Declined, then put to the committee: the decline stays and `offered` says it is taken up.
  await t.db.prepare("UPDATE passage_suggestions SET offered_id = 'A' WHERE suggestion_id = ?").bind(FIRST).run();
  expect(await items(await activity("set=birthday-party&numbers=1", lee))).toEqual([
    { ...row, open: false, disposition: "dismissed", offered: true, mine: true },
  ]);
  for (const [query, reader, status] of [
    ["set=birthday-party&numbers=1", undefined, 401],
    ["set=birthday-party&numbers=1", "outsider@example.org", 403],
    ["set=birthday-party&numbers=1", "admin@example.org", 403],
    ["set=other&numbers=1", lee, 403],
    [`set=birthday-party&numbers=${Array.from({ length: 51 }, (_, i) => i + 1).join(",")}`, lee, 400],
    ["set=birthday-party&numbers=1&extra=1", lee, 400],
  ] as const) {
    const refused = await activity(query, reader);
    expect(refused.status, `${query} ${reader}`).toBe(status);
    expect(refused.headers.get("cache-control"), `${query} ${reader}`).toBe("private, no-store");
    expect(await refused.text()).not.toContain(FIRST);
  }
});

describe("what the activity read says of the proposals themselves", () => {
  const readAs = async (as: string, numbers = "1,2,3,4,5,6", set = "birthday-party", d = deps()) =>
    (await handleRead(
      new Request(`${ORIGIN}/api/passage-ideas/activity?set=${set}&numbers=${numbers}`, { headers: { "x-email": as } }),
      d,
    ))!;

  beforeEach(async () => {
    await withChair();
    const print = (email: string | null) => (email === null ? null : fingerprint(email, KEY));
    // Written by a member, by the chair, by nobody the list holds, by a person removed from it, and by one who may no longer propose.
    for (const [i, author] of [pat, chairAddr, null, "gone@example.org", alex, null].entries()) {
      await addProposal(t.db, { id: `P${i + 1}`, number: i + 1, status: "draft", changes: { bylaws: BASE } });
      await t.db
        .prepare("UPDATE proposals SET proposer_fingerprint = ?, state = ? WHERE id = ?")
        .bind(await print(author), i === 5 ? "withdrawn" : "open", `P${i + 1}`)
        .run();
    }
    // One name for all of them: only the fingerprint tells whose a comment is.
    for (const [id, proposal, author, committeeOnly] of [
      [11, "P1", lee, 0],
      [12, "P1", pat, 0],
      [13, "P2", lee, 0],
      [14, "P2", null, 0],
      [15, "P3", chairAddr, 0],
      [16, "P3", lee, 1],
    ] as const)
      await t.db
        .prepare(
          "INSERT INTO comments (id, set_id, proposal_id, author_fingerprint, author_name, body, committee_only, reply_id, created_at) VALUES (?, 'birthday-party', ?, ?, 'Someone', 'Words', ?, ?, '2027-01-01T00:00:00Z')",
        )
        .bind(id, proposal, await print(author), committeeOnly, committeeOnly ? REPLY : null)
        .run();
  });

  it.each(["private", "redacted", "public"])("gives each reader only what is theirs on a %s site", async (visibility) => {
    await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
    for (const [as, ownComments] of [
      [pat, [12]],
      [lee, [11, 13]],
      [alex, []],
      [nina, []],
    ] as const)
      expect(await json(await readAs(as)), as).toEqual({ items: [], ownComments, reportTextDeclined: [] });
    expect(await json(await readAs(chairAddr))).toEqual({
      items: [],
      ownComments: [15],
      authorless: [3, 4, 5],
      reportText: [],
      reportTextDeclined: [],
    });
    // The chair of another set, and an admin with no role in this one.
    for (const as of ["outsider@example.org", "admin@example.org", "stranger@example.org"]) {
      const refused = await readAs(as);
      expect([refused.status, await json(refused)], as).toEqual([403, { error: "forbidden" }]);
    }
  });

  it("answers only for the proposals asked about, in the set asked about", async () => {
    expect(await json(await readAs(lee, "2"))).toEqual({ items: [], ownComments: [13], reportTextDeclined: [] });
    expect(await json(await readAs(chairAddr, "1,4"))).toEqual({
      items: [],
      ownComments: [],
      authorless: [4],
      reportText: [],
      reportTextDeclined: [],
    });
    expect(await json(await readAs("outsider@example.org", "1,2,3", "other"))).toEqual({
      items: [],
      ownComments: [],
      authorless: [],
      reportText: [],
      reportTextDeclined: [],
    });
  });

  it("follows the role as it is at the read, an admin's too", async () => {
    await t.db.prepare("UPDATE member_roles SET role = 'member' WHERE role = 'chair' AND set_id = 'birthday-party'").run();
    expect(await json(await readAs(chairAddr))).toEqual({ items: [], ownComments: [15], reportTextDeclined: [] });
    expect(await json(await readAs(pat))).not.toHaveProperty("authorless");
  });

  it("asks the database once, however many proposals are named", async () => {
    const db = deps().db;
    const asked: number[] = [];
    const counted = {
      ...db,
      prepare: db.prepare.bind(db),
      batch: (list: Parameters<typeof db.batch>[0]) => (asked.push(list.length), db.batch(list)),
    };
    for (const numbers of ["1", "1,2,3,4,5,6"]) await readAs(chairAddr, numbers, "birthday-party", deps({ db: counted as typeof db }));
    expect(asked).toEqual([5, 5]);
  });
});

it("offers a suggestion as an amendment without editing the pending proposal", async () => {
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days or 45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  expect((await file(2)).status).toBe(201);
  await t.db.batch([
    t.db.prepare(
      "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, created_at) VALUES ('birthday-party', 'A', 'draft', 'consider', 3, 'Pat Member', 'now')",
    ),
    t.db.prepare(
      "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) SELECT set_id, proposal_id, 4, editor_name, 'fold', title, sections_json, blanks_json, alternatives_json, replace(changes_json, '45 days.', '55 days.'), created_at FROM proposal_revisions WHERE set_id = 'birthday-party' AND proposal_id = 'A' AND rev = 3",
    ),
    t.db.prepare("UPDATE proposals SET current_rev = 4, lock_state = 'considering' WHERE set_id = 'birthday-party' AND id = 'A'"),
  ]);
  // A fold wrote revision 4 while the vote is open: that is the wording being voted on (SPEC §5).
  const folded = saved.replace("45 days.", "55 days.");
  expect(await detail()).toMatchObject({ revision: 4, lock: "considering" });
  const range = { ...anchor(), sha: await setSha(folded), startColumn: 17, endColumn: 24 };
  const suggested = await call(
    "/api/wording-suggestions",
    {
      set: "birthday-party",
      target: { number: 1 },
      suggestionId: FIRST,
      sourceRev: 4,
      range,
      replacement: "50 days",
    },
    lee,
  );
  expect(suggested.status).toBe(201);
  const args = {
    set: "birthday-party",
    parent: 1,
    title: "Change timing",
    sections: [],
    condition: "If notice is mailed",
    changes: [{ doc: "bylaws", baseSha: range.sha, text: folded.replace("55 days.", "50 days.") }],
    suggestionOffer: { suggestionId: FIRST, expectedRev: 4, range },
  };
  const changedRange = await call(
    "/api/wording-suggestions",
    {
      set: "birthday-party",
      target: { number: 1 },
      suggestionId: FIRST,
      sourceRev: 4,
      range: { ...range, startColumn: 6, endColumn: 13 },
      replacement: "50 days",
    },
    lee,
  );
  expect(changedRange.status).toBe(409);
  const beforeFiling = await call(
    "/api/propose",
    {
      ...args,
      changes: [{ ...args.changes[0], text: folded.replace("Allow 45 days", "Allow 50 days") }],
    },
    lee,
  );
  expect(beforeFiling.status).toBe(409);
  const offered = await call("/api/propose", args, lee);
  expect(offered.status, await offered.clone().text()).toBe(201);
  expect(await json(offered)).toMatchObject({ id: "A.a1", number: 2, revision: 1 });
  expect(await json(await call("/api/propose", args, lee))).toMatchObject({ id: "A.a1", number: 2, revision: 1 });
  expect(await detail()).toMatchObject({
    revision: 4,
    lock: "considering",
    suggestions: [{ suggestionId: FIRST, author: "Lee Peer", sourceRev: 4, offeredId: "A.a1" }],
  });
});

it("follows agreed wording: the pending wording is the agreed revision, an offer made on the old one is stale, and no suggestion detail reaches a snapshot", async () => {
  const chair = "chair@example.org";
  await addMember(t.db, { fingerprint: await fingerprint(chair, KEY), name: "Chris Chair", roles: { "birthday-party": "chair" } });
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  expect((await file(2)).status).toBe(201);
  expect((await call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 3 }, chair)).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(saved) };
  const suggest = (id: string, replacement: string, as: string) =>
    call(
      "/api/wording-suggestions",
      { set: "birthday-party", target: { number: 1 }, suggestionId: id, sourceRev: 3, range, replacement },
      as,
    );
  expect((await suggest(FIRST, "Allow 50 days.", lee)).status).toBe(201);
  expect((await suggest(SECOND, "Allow 60 days.", alex)).status).toBe(201);
  const agreed = saved.replace("45 days.", "50 days.");
  const recorded = await call(
    "/api/proposal/1/agree",
    {
      set: "birthday-party",
      expectedRev: 3,
      suggestionId: FIRST,
      note: "Agreed",
      changes: [{ doc: "bylaws", baseSha: sha, text: agreed }],
    },
    chair,
  );
  expect(recorded.status, await recorded.clone().text()).toBe(201);
  // The wording under consideration is now revision 4; the suggestion used is recorded, and the other, made on revision 3, stays open.
  expect(await json(await get("number=1", chair))).toMatchObject({
    revision: 4,
    lock: "considering",
    suggestions: [
      { suggestionId: FIRST, disposition: "recorded", reviewedBy: "Chris Chair", appliedRev: 4 },
      { suggestionId: SECOND, disposition: "open", sourceRev: 3 },
    ],
  });
  // A review in flight against the old wording is stale, not applied to the new.
  const offer = await call(
    "/api/propose",
    {
      set: "birthday-party",
      parent: 1,
      title: "Change timing",
      sections: [],
      changes: [{ doc: "bylaws", baseSha: range.sha, text: saved.replace("45 days.", "60 days.") }],
      suggestionOffer: { suggestionId: SECOND, expectedRev: 3, range },
    },
    lee,
  );
  expect(offer.status).toBe(409);
  expect(await json(offer)).toEqual({ error: "stale-suggestion" });
  // Nothing about the suggestions reaches a snapshot, in any visibility or for any reader.
  const statuses: Array<[string, string, number]> = [];
  for (const visibility of ["public", "redacted"]) {
    expect((await call("/api/admin/settings", { visibility, confirmOpen: true })).status).toBe(201);
    for (const reader of [undefined, lee, alex, chair]) {
      const res = (await handleRead(new Request(`${ORIGIN}/api/snapshot`, { headers: reader ? { "x-email": reader } : {} }), {
        ...deps(),
        verify: async (r) => (r.headers.has("x-email") ? { email: r.headers.get("x-email")! } : new Response(null, { status: 401 })),
      }))!;
      statuses.push([visibility, reader ?? "anonymous", res.status]);
      if (res.status !== 200) continue;
      const body = await res.text();
      for (const secret of [FIRST, SECOND, "Lee Peer", "Alex Alternate", "Allow 60 days."])
        expect(body, `${visibility} ${reader} ${secret}`).not.toContain(secret);
      expect(body).toContain("Agreed");
    }
  }
  // The loop above proved something: every reader's read was answered.
  expect(statuses.filter(([, who, code]) => who === chair && code === 200)).toHaveLength(2);
  expect(statuses.filter(([, who, code]) => who === "anonymous" && code === 200).length).toBeGreaterThan(0);
});

it("keeps private history out of cached snapshots, interim exports and frozen editions", async () => {
  await addEdition(t.db, {});
  const cached = new Map<string, Response>();
  const cache: EdgeCache = {
    match: async (key) => cached.get(key)?.clone(),
    put: async (key, response) => {
      cached.set(key, response.clone());
    },
  };
  const readShared = async (path: string) => (await handleRead(new Request(`${ORIGIN}${path}`), { ...deps(), cache }))!;
  const snapshots: Snapshot[] = [];
  for (const visibility of ["public", "redacted"]) {
    const settings = await call("/api/admin/settings", { visibility, confirmOpen: true });
    expect(settings.status).toBe(201);
    const original = await (await readShared("/api/editions/birthday-party/draft-1")).text();
    if (visibility === "public") {
      expect((await capture()).status).toBe(201);
      expect((await edit(1, BASE.replace(/30 days\.(?=\n$)/, "Preparatory sentinel."))).status).toBe(201);
      expect((await call(`${route}/${IDEA}/reply`, { set: "birthday-party", replyId: REPLY, body: "Internal reply." }, alex)).status).toBe(
        201,
      );
      expect((await edit(2, BASE.replace(/30 days\.(?=\n$)/, "Allow 45 days."))).status).toBe(201);
      expect((await file(3, visibility)).status).toBe(201);
    }
    expect(await (await readShared("/api/editions/birthday-party/draft-1")).text()).toBe(original);
    const cold = await (await readShared("/api/snapshot")).text();
    expect(await (await readShared("/api/snapshot")).text()).toBe(cold);
    expect(cold.includes("Pat Member")).toBe(visibility === "public");
    const snapshot = JSON.parse(cold) as Snapshot;
    const interim = readStoredZip(await buildInterimRecord(snapshot, "birthday-party", ORIGIN));
    for (const sentinel of ["Preparatory sentinel.", "Internal reply.", "Should the deadline change?", IDEA, "Alex Alternate"]) {
      expect(cold).not.toContain(sentinel);
      expect(Object.values(interim).join(" ")).not.toContain(sentinel);
      expect(original).not.toContain(sentinel);
    }
    snapshots.push(snapshot);
  }
  expect(snapshots.map((s) => s.sets[0]?.proposals.length)).toEqual([1, 1]);
});

it("keeps wording captured in one step out of snapshots, interim exports and frozen editions", async () => {
  await addEdition(t.db, {});
  const cached = new Map<string, Response>();
  const cache: EdgeCache = {
    match: async (key) => cached.get(key)?.clone(),
    put: async (key, response) => {
      cached.set(key, response.clone());
    },
  };
  const sentinel = "Captured sentinel.";
  for (const visibility of ["public", "redacted"]) {
    expect((await call("/api/admin/settings", { visibility, confirmOpen: true })).status).toBe(201);
    if (visibility === "public")
      expect((await capture({ question: undefined, draft: worded(BASE.replace(/30 days\.(?=\n$)/, sentinel)) })).status).toBe(201);
    const shared = (path: string) => handleRead(new Request(`${ORIGIN}${path}`), { ...deps(), cache }).then((r) => r!.text());
    const cold = await shared("/api/snapshot");
    expect(await shared("/api/snapshot")).toBe(cold); // the second read is served from the cache, and carries nothing either
    const interim = readStoredZip(await buildInterimRecord(JSON.parse(cold) as Snapshot, "birthday-party", ORIGIN));
    for (const seen of [cold, await shared("/api/editions/birthday-party/draft-1"), Object.values(interim).join(" ")]) {
      expect(seen).not.toContain(sentinel);
      expect(seen).not.toContain(IDEA);
    }
  }
});

it("refuses to file wording that only changes the trailing newline", async () => {
  expect((await capture()).status).toBe(201);
  expect((await edit(1, BASE.trimEnd())).status).toBe(201);
  expect(await json(await file(2))).toEqual({ error: "needs-wording" });
});

it("does not disclose the idea after the member loses the set role", async () => {
  expect((await capture()).status).toBe(201);
  const revoked = await fingerprint(alex, KEY);
  const readDeps = deps({
    db: {
      prepare: (statement) => t.db.prepare(statement),
      batch: async (batch) => {
        await t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ? AND set_id = 'birthday-party'").bind(revoked).run();
        return t.db.batch(batch);
      },
    },
  });
  expect((await get(`idea=${IDEA}`, alex, readDeps)).status).toBe(403);
  expect((await get(`idea=${IDEA}`, pat)).status).toBe(200);
});

it("refuses archived editions containing private fields copied into a frozen proposal", async () => {
  await addEdition(t.db, {});
  const archive = await exportArchive(pat);
  const editions = archive["editions"] as Record<string, unknown>[];
  const frozen = JSON.parse(String(editions[0]!["snapshot_json"]));
  frozen.proposals = [
    {
      id: "A",
      number: 1,
      author: "Pat Member",
      title: "Formal title",
      cycle: "2027",
      revision: 1,
      status: "draft",
      statusHistory: [],
      considerationHistory: [],
      body: [],
      edits: {},
      blanks: {},
      question: "Private thread text.",
    },
  ];
  editions[0]!["snapshot_json"] = JSON.stringify(frozen);
  expect(await json(await restore(archive))).toMatchObject({ error: "invalid-archive" });
});

it("guards the reviewed base even when accepting removes the draft's only change", async () => {
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(saved) };
  expect(
    (
      await call(
        "/api/wording-suggestions",
        {
          set: "birthday-party",
          target: { ideaId: IDEA },
          suggestionId: FIRST,
          sourceRev: 2,
          range,
          replacement: "Allow 30 days.",
        },
        lee,
      )
    ).status,
  ).toBe(201);
  let batches = 0;
  const d = deps({
    db: {
      prepare: (statement) => t.db.prepare(statement),
      batch: async (batch) => {
        if (++batches === 3) await setDocument(t.db, "birthday-party", "bylaws", BASE.replace(/30 days\.(?=\n$)/, "31 days."));
        return t.db.batch(batch);
      },
    },
  });
  expect(
    (await call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 2, action: "accept" }, pat, d)).status,
  ).toBe(409);
  expect(await detail()).toMatchObject({ revision: 2, suggestions: [{ disposition: "open" }] });
});

// TP-02, ruling R1: the cycle closing does not hide the committee's earlier work from the next committee. Reads follow the current role only.
it("after a new term an incoming member reads the old cycle's unfiled idea, and an outgoing member whose role was removed cannot", async () => {
  expect((await capture()).status).toBe(201);
  const v = (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;
  expect(
    (
      await call(
        "/api/admin/new-term",
        { set: "birthday-party", expectedDataVersion: v, expected: { cycle: "2027" }, cycle: "2029", rows: [] },
        pat,
      )
    ).status,
  ).toBe(201);
  await t.db
    .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
    .bind(await fingerprint(lee, KEY))
    .run();
  const sam = "sam@example.org";
  await addMember(t.db, { fingerprint: await fingerprint(sam, KEY), name: "Sam Successor", roles: { "birthday-party": "member" } });
  const incoming = await get(`idea=${IDEA}`, sam);
  expect(incoming.status).toBe(200);
  expect(await json(incoming)).toMatchObject({ idea: { ideaId: IDEA, author: "Pat Member" } });
  expect((await get(`idea=${IDEA}`, lee)).status).toBe(403);
});

// An imported proposal has no author, so its suggestions would otherwise have no one to review them.
it("lets the set's chair, and no one else, review suggestions on a proposal with no author", async () => {
  const chair = "chair@example.org";
  await addMember(t.db, { fingerprint: await fingerprint(chair, KEY), name: "Chris Chair", roles: { "birthday-party": "chair" } });
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  await addProposal(t.db, { id: "4.2", number: 9, status: "draft", changes: { bylaws: saved } });
  const range = { ...anchor(), sha: await setSha(saved) };
  for (const [suggestionId, replacement] of [
    [FIRST, "Allow 50 days."],
    [SECOND, "Allow 60 days."],
  ]) {
    expect(
      (
        await call(
          "/api/wording-suggestions",
          { set: "birthday-party", target: { number: 9 }, suggestionId, sourceRev: 1, range, replacement },
          lee,
        )
      ).status,
    ).toBe(201);
  }
  const review = (suggestionId: string, action: string, expectedRev: number, as: string, d?: ReturnType<typeof deps>) =>
    call(`/api/wording-suggestions/${suggestionId}/review`, { set: "birthday-party", expectedRev, action }, as, d);
  for (const other of [lee, pat, alex, "outsider@example.org", "admin@example.org"]) {
    expect((await review(FIRST, "accept", 1, other)).status, other).toBe(403);
    expect((await review(SECOND, "dismiss", 1, other)).status, other).toBe(403);
  }
  expect(await json(await get("number=9", chair))).toMatchObject({ canEdit: true });
  expect(await json(await get("number=9", lee))).toMatchObject({ canEdit: false });
  // A chair demoted between the check and the commit writes nothing.
  const chairPrint = await fingerprint(chair, KEY);
  const role = (to: string) => t.db.prepare("UPDATE member_roles SET role = ? WHERE fingerprint = ?").bind(to, chairPrint).run();
  expect(
    (await review(SECOND, "dismiss", 1, chair, deps({ db: afterRead("SELECT * FROM passage_suggestions", () => role("member")) }))).status,
  ).toBe(403);
  await role("chair");
  expect(await json(await get("number=9", chair))).toMatchObject({ suggestions: [{ disposition: "open" }, { disposition: "open" }] });
  const accepted = await review(FIRST, "accept", 1, chair);
  expect(accepted.status, await accepted.clone().text()).toBe(201);
  expect((await review(SECOND, "dismiss", 2, chair)).status).toBe(201);
  expect(await json(await get("number=9", chair))).toMatchObject({
    revision: 2,
    suggestions: [
      { suggestionId: FIRST, disposition: "accepted", reviewedBy: "Chris Chair", appliedRev: 2 },
      { suggestionId: SECOND, disposition: "dismissed", reviewedBy: "Chris Chair" },
    ],
  });
  // The backup holds a chair-accepted revision on an authorless proposal, and the staged restore takes it.
  const restored = await restore(await exportArchive(pat));
  expect(restored.status, await restored.clone().text()).toBe(201);
});

it("leaves an authored proposal's suggestions to its author, not the chair", async () => {
  const chair = "chair@example.org";
  await addMember(t.db, { fingerprint: await fingerprint(chair, KEY), name: "Chris Chair", roles: { "birthday-party": "chair" } });
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  expect((await file(2)).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(saved) };
  expect(
    (
      await call(
        "/api/wording-suggestions",
        { set: "birthday-party", target: { number: 1 }, suggestionId: FIRST, sourceRev: 3, range, replacement: "Allow 50 days." },
        lee,
      )
    ).status,
  ).toBe(201);
  for (const action of ["accept", "dismiss"]) {
    expect(
      (await call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 3, action }, chair)).status,
      action,
    ).toBe(403);
  }
  expect(await json(await get("number=1", chair))).toMatchObject({ canEdit: false });
  expect(await json(await get("number=1", pat))).toMatchObject({ canEdit: true });
});

it("a resent capture is the same request only with the same wording; unknown draft keys and base-equal wording are refused", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  expect((await capture({ question: undefined, draft: worded(BASE.replace("30 days.", "Allow 60 days.")) })).status).toBe(409);
  expect((await capture({ ideaId: FIRST, question: undefined, draft: { ...worded(with45()), alternatives: ["1"] } })).status).toBe(400);
  expect((await capture({ ideaId: FIRST, question: undefined, draft: worded(BASE) })).status).toBe(409);
});

it("a chair and the author filing the same idea: the loser is told already-filed, not that theirs landed", async () => {
  await withChair();
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const sections = [{ heading: "Justification", text: "Fixes a typo." }];
  expect((await fileWith({ title: "By the author", sections }, pat)).status).toBe(201);
  expect(await json(await fileWith({ title: "By the chair", sections }, chairAddr))).toEqual({ error: "already-filed" });
  expect((await fileWith({ title: "By the author", sections }, pat)).status).toBe(201);
});

it("a resend after a lost reply succeeds only for the filer, with the same fields, even after later edits or a same-named chair", async () => {
  await withChair();
  await t.db.prepare("UPDATE members SET name = 'Pat Member' WHERE name = 'Chris Chair'").run();
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const sections = [{ heading: "Justification", text: "Fixes a typo." }];
  expect((await fileWith({ title: "By the author", sections }, pat)).status).toBe(201);
  expect((await fileWith({ title: "By the author", sections }, chairAddr)).status).toBe(409);
  expect((await fileWith({ title: "Another title", sections }, pat)).status).toBe(409);
  expect((await fileWith({ title: "By the author", sections }, pat)).status).toBe(201);
});

it("a resent capture with different wording is refused after the idea was edited", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  expect((await edit(1, BASE.replace("30 days.", "Allow 50 days."))).status).toBe(201);
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  expect((await capture({ question: undefined, draft: worded(BASE.replace("30 days.", "Allow 60 days.")) })).status).toBe(409);
});

it("offers filing (canFile) to the author and the chair, to no other member who can read it, and no longer once filed", async () => {
  await withChair();
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const can = async (as: string) => ((await json(await get(`idea=${IDEA}`, as))) as { canFile: boolean }).canFile;
  expect([await can(pat), await can(chairAddr)]).toEqual([true, true]);
  expect(await can(lee)).toBe(false);
  expect((await fileWith({}, pat)).status).toBe(201);
  expect(await can(pat)).toBe(false);
});

const chair = "cass@example.org";
const reply = (replyId: string, body: string, as: string, at?: string) =>
  call(`${route}/${IDEA}/reply`, { set: "birthday-party", replyId, body }, as, deps(at ? { now: () => at } : {}));
const addChair = async () =>
  addMember(t.db, { fingerprint: await fingerprint(chair, KEY), name: "Cass Chair", roles: { "birthday-party": "chair" }, admin: false });
const listedIdea = async (as: string) => ((await json(await get("doc=bylaws", as))) as { ideas: Record<string, unknown>[] }).ideas[0]!;

it("marks a comment that names the reader for that reader only, never its author", async () => {
  expect((await capture({ question: "@Alex Alternate see this, says @Pat Member" })).status).toBe(201);
  expect(await listedIdea(alex)).toHaveProperty("mentionedAt", expect.any(String));
  expect(await listedIdea(pat)).not.toHaveProperty("mentionedAt");
  expect(await listedIdea(lee)).not.toHaveProperty("mentionedAt");
});

it("marks a reply naming @chair for the chair only, with the newest matching comment's time and no body text", async () => {
  await addChair();
  expect((await capture()).status).toBe(201);
  expect(await listedIdea(chair)).not.toHaveProperty("mentionedAt");
  expect((await reply(REPLY, "@chair early secret", alex, "2030-01-01T00:00:00.000Z")).status).toBe(201);
  expect((await reply(FIRST, "@chair later secret", lee, "2030-01-02T00:00:00.000Z")).status).toBe(201);
  expect((await reply(SECOND, "nothing for anyone", alex, "2030-01-03T00:00:00.000Z")).status).toBe(201);
  const text = await (await get("doc=bylaws", chair)).text();
  expect(JSON.parse(text).ideas[0].mentionedAt).toBe("2030-01-02T00:00:00.000Z");
  expect(text).not.toContain("secret");
  expect(text).not.toContain("deadline");
  expect(text).not.toContain(await fingerprint(lee, KEY));
  for (const other of [pat, alex, lee]) expect(await listedIdea(other)).not.toHaveProperty("mentionedAt");
});

it("stops marking a comment once the reader has replied after it, until they are named again", async () => {
  expect((await capture({ question: "@Alex Alternate see this" })).status).toBe(201);
  expect((await reply(REPLY, "Seen, thanks.", alex, "2030-01-01T00:00:00.000Z")).status).toBe(201);
  expect(await listedIdea(alex)).not.toHaveProperty("mentionedAt");
  expect((await reply(FIRST, "@Alex Alternate and this?", lee, "2030-01-02T00:00:00.000Z")).status).toBe(201);
  expect(await listedIdea(alex)).toMatchObject({ mentionedAt: "2030-01-02T00:00:00.000Z", mentionedBy: "Lee Peer" });
  expect((await reply(SECOND, "Yes.", alex, "2030-01-03T00:00:00.000Z")).status).toBe(201);
  expect(await listedIdea(alex)).not.toHaveProperty("mentionedAt");
});

it("still refuses a person with no role who is named", async () => {
  expect((await capture({ question: "@Admin Only see this" })).status).toBe(201);
  const refused = await get("doc=bylaws", "admin@example.org");
  expect(refused.status).toBe(403);
  expect(await refused.text()).not.toContain("mentionedAt");
});

it("lists the words selected on the comment", async () => {
  expect((await capture({ quote: "30 days" })).status).toBe(201);
  expect(await listedIdea(alex)).toMatchObject({ quote: "30 days" });
});

it("reads the set's roster, so a nested name marks only the longer one, and says who named the reader", async () => {
  for (const [email, name] of [
    ["ann@example.org", "Ann"],
    ["annlee@example.org", "Ann Lee"],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles: { "birthday-party": "member" }, admin: false });
  expect((await capture({ question: "@Ann Lee see this" })).status).toBe(201);
  expect(await listedIdea("annlee@example.org")).toMatchObject({ mentionedBy: "Pat Member" });
  expect(await listedIdea("ann@example.org")).not.toHaveProperty("mentionedAt");
  expect(await listedIdea("ann@example.org")).not.toHaveProperty("mentionedBy");
  await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
  expect((await reply(REPLY, "@Ann too", alex, "2030-01-01T00:00:00.000Z")).status).toBe(201);
  expect(await listedIdea("ann@example.org")).toMatchObject({ mentionedAt: "2030-01-01T00:00:00.000Z", mentionedBy: "Alex Alternate" });
});

it("says on the list, to the writer only, that someone else filed their idea, whether or not they vote", async () => {
  for (const [who, ideaId] of [
    [lee, FIRST],
    [nina, SECOND],
    [pat, IDEA],
  ] as const) {
    const body = { set: "birthday-party", ideaId, anchor: anchor(), title: "Timing", draft: worded(with45()) };
    expect((await call(route, body, who)).status).toBe(201);
  }
  const forYou = async (as: string) =>
    ((await json(await get("doc=bylaws", as))).ideas as { ideaId: string; filedForYou?: true }[])
      .filter((i) => i.filedForYou)
      .map((i) => i.ideaId)
      .sort();
  expect(await forYou(lee)).toEqual([]);
  await t.db
    .prepare("UPDATE member_roles SET role = 'chair' WHERE set_id = 'birthday-party' AND fingerprint = ?")
    .bind(await fingerprint(pat, KEY))
    .run();
  for (const ideaId of [FIRST, SECOND, IDEA])
    expect(
      (await call(`${route}/${ideaId}/file`, { set: "birthday-party", expectedRev: 1, expectedVisibility: "private" }, pat)).status,
    ).toBe(201);
  // Pat filed all three: their own is no news, and nobody else's flag shows.
  expect(await forYou(lee)).toEqual([FIRST]);
  expect(await forYou(nina)).toEqual([SECOND]);
  expect(await forYou(pat)).toEqual([]);
});

it("marks an unfiled idea on the list as the reader's own, to its writer only", async () => {
  const body = { set: "birthday-party", ideaId: FIRST, anchor: anchor(), title: "Timing", draft: worded(with45()) };
  expect((await call(route, body, lee)).status).toBe(201);
  const mine = async (as: string) =>
    ((await json(await get("doc=bylaws", as))).ideas as { ideaId: string; mine?: true }[]).filter((i) => i.mine).map((i) => i.ideaId);
  expect(await mine(lee)).toEqual([FIRST]);
  expect(await mine(pat)).toEqual([]);
});

describe("wording written on an earlier text", () => {
  const moved = `${BASE}\nAdded since.\n`;
  const clashing = BASE.replace(/30 days\.(?=\n$)/, "60 days.");
  const fileOn = async (placedOn: Record<string, unknown> | undefined, as = pat) =>
    fileIdea(
      {
        deps: deps(),
        db: t.db,
        now: "2026-11-18T00:00:00Z",
        member: (await memberOf(t.db, await fingerprint(as, KEY)))!,
        body: { set: "birthday-party", expectedRev: 1, expectedVisibility: "private", ...(placedOn && { placedOn }) },
      },
      [IDEA],
    );
  beforeEach(async () => {
    expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  });

  it("is read with that text, in the list and on its own page, by people with a role only", async () => {
    expect(await json(await get("doc=bylaws", pat))).not.toHaveProperty("earlierTexts");
    expect(await detail()).not.toHaveProperty("earlierTexts");
    await setDocument(t.db, "birthday-party", "bylaws", moved);
    expect(await json(await get("doc=bylaws", pat))).toMatchObject({ earlierTexts: { [sha]: BASE } });
    expect(await detail()).toMatchObject({ earlierTexts: { [sha]: BASE } });
    const outsider = await get("doc=bylaws", "outsider@example.org");
    expect([outsider.status, await json(outsider)]).toEqual([403, { error: "forbidden" }]);
  });

  it("is filed as it reads placed on the text the form showed", async () => {
    const now = await setDocument(t.db, "birthday-party", "bylaws", moved);
    const res = await fileOn({ bylaws: now });
    expect(res.status, await res.clone().text()).toBe(201);
    const p = (await assembleSnapshot(t.db)).sets[0]!.proposals[0]!;
    expect(p.behind).toBeUndefined();
    const row = await t.db.prepare("SELECT changes_json FROM proposal_revisions WHERE rev = 2").first<{ changes_json: string }>();
    expect(JSON.parse(row!.changes_json)).toEqual([{ docId: "bylaws", baseSha: now, text: `${with45()}\nAdded since.\n` }]);
  });

  it("is refused when the text moved again after the form was drawn, when no text is named, and when it no longer fits", async () => {
    const seen = await setDocument(t.db, "birthday-party", "bylaws", moved);
    const refusal = async (res: Response) => [res.status, (await json(res))["error"]];
    expect(await refusal(await fileOn(undefined))).toEqual([409, "stale-base"]);
    expect(await refusal(await fileOn({ bylaws: "new" }))).toEqual([400, "bad-request"]);
    const now = await setDocument(t.db, "birthday-party", "bylaws", clashing);
    expect(await refusal(await fileOn({ bylaws: seen }))).toEqual([409, "stale-base"]);
    expect(await refusal(await fileOn({ bylaws: now }))).toEqual([409, "stale-base"]);
    const has = await setDocument(t.db, "birthday-party", "bylaws", with45());
    expect(await refusal(await fileOn({ bylaws: has }))).toEqual([409, "needs-wording"]);
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals).toEqual([]);
  });
});

it("dates an idea by when it was written, in the list and on its own page, whatever was edited since", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  expect((await edit(1, with45().replace("45", "50"))).status).toBe(201);
  await t.db.prepare("UPDATE proposals SET created_at = '2026-01-02T00:00:00Z'").run();
  await t.db.prepare("UPDATE proposal_revisions SET created_at = '2026-01-02T00:00:00Z' WHERE rev = 1").run();
  expect(await json(await get("doc=bylaws", pat))).toMatchObject({ ideas: [{ at: "2026-01-02T00:00:00Z" }] });
  expect(await detail()).toMatchObject({ idea: { at: "2026-01-02T00:00:00Z" } });
});

it("keeps the writer's name on the suggestion after somebody else files it", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  await t.db
    .prepare("UPDATE member_roles SET role = 'alternate' WHERE set_id = 'birthday-party' AND fingerprint = ?")
    .bind(await fingerprint(pat, KEY))
    .run();
  await t.db
    .prepare("UPDATE member_roles SET role = 'chair' WHERE set_id = 'birthday-party' AND fingerprint = ?")
    .bind(await fingerprint(lee, KEY))
    .run();
  const read = async (as: string) => (await json(await get(`idea=${IDEA}`, as))) as unknown as PassageRecord;
  // The chair files under their own name, and is told so before filing; the writer is not.
  expect(await read(lee)).toMatchObject({ filedUnderFiler: true });
  expect(await read(pat)).not.toHaveProperty("filedUnderFiler");
  expect((await call(`${route}/${IDEA}/file`, { set: "birthday-party", expectedRev: 1, expectedVisibility: "private" }, lee)).status).toBe(
    201,
  );
  for (const as of [pat, lee, nina]) {
    expect((await read(as)).idea!.author).toBe("Pat Member");
    expect((await json(await get("doc=bylaws", as))).ideas).toMatchObject([{ author: "Pat Member" }]);
  }
});

it("says of an accepted suggestion that the wording changed again after, and in which revision", async () => {
  expect((await capture({ question: undefined, draft: worded(with45()) })).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(with45()) };
  const target = { set: "birthday-party", target: { ideaId: IDEA } };
  const sent = await call(
    "/api/wording-suggestions",
    { ...target, suggestionId: FIRST, sourceRev: 1, range, replacement: "Allow 50 days." },
    alex,
  );
  expect(sent.status, await sent.clone().text()).toBe(201);
  const suggestion = async () => ((await detail()) as unknown as PassageRecord).suggestions[0]!;
  expect((await edit(1, with45().replace("45", "50"))).status).toBe(201);
  await t.db
    .prepare("UPDATE passage_suggestions SET applied_rev = 2, reviewed_at = ?, reviewed_by = 'Pat Member'")
    .bind("2026-11-18")
    .run();
  expect(await suggestion()).not.toHaveProperty("rewordedRev");
  // Another line of the same proposal: the accepted words still stand.
  const elsewhere = with45().replace("45", "50").replace("# Bylaws", "# The Bylaws");
  expect((await edit(2, elsewhere)).status).toBe(201);
  expect(await suggestion()).not.toHaveProperty("rewordedRev");
  expect((await edit(3, elsewhere.replace("50", "500"))).status).toBe(201);
  expect((await suggestion()).rewordedRev).toBe(4);
  // The earliest revision without them is the one named.
  expect((await edit(4, elsewhere.replace("50", "55"))).status).toBe(201);
  expect((await suggestion()).rewordedRev).toBe(4);
});

it.each(["edit", "rebase"])(
  "follows accepted words on their own line: a %s that drops them elsewhere takes nothing out",
  async (reason) => {
    const text = `${with45()}At most 50 attend.\n`;
    expect((await capture({ question: undefined, draft: worded(text) })).status).toBe(201);
    const range = { ...anchor(), sha: await setSha(text), startColumn: 12, endColumn: 14 };
    const sent = await call(
      "/api/wording-suggestions",
      { set: "birthday-party", target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 1, range, replacement: "50" },
      alex,
    );
    expect(sent.status, await sent.clone().text()).toBe(201);
    const suggestion = async () => ((await detail()) as unknown as PassageRecord).suggestions[0]!;
    const accepted = text.replace("45", "50");
    expect((await edit(1, accepted)).status).toBe(201);
    await t.db
      .prepare("UPDATE passage_suggestions SET applied_rev = 2, reviewed_at = ?, reviewed_by = 'Pat Member'")
      .bind("2026-11-18")
      .run();
    const without = accepted.replace("At most 50", "At most 60").replace("50 days.", "50 days, in writing.");
    expect((await edit(2, without)).status).toBe(201);
    await t.db.prepare("UPDATE proposal_revisions SET reason = ? WHERE rev = 3").bind(reason).run();
    expect(await suggestion()).not.toHaveProperty("rewordedRev");
    const elsewhere = without.replace("# Bylaws", "# The Bylaws");
    expect((await edit(3, elsewhere)).status).toBe(201);
    expect(await suggestion()).not.toHaveProperty("rewordedRev");
    expect((await edit(4, elsewhere.replace("50", "55"))).status).toBe(201);
    expect((await suggestion()).rewordedRev).toBe(5);
  },
);

it("answers the light read with where the open comments are and nothing they say, to the same readers", async () => {
  expect((await capture()).status).toBe(201);
  expect((await capture({ ideaId: FIRST, question: "Settled?" })).status).toBe(201);
  expect((await capture({ ideaId: SECOND, question: undefined, draft: worded(with45()) })).status).toBe(201);
  expect((await call(`${route}/${FIRST}/resolve`, { set: "birthday-party", resolved: true })).status).toBe(201);
  const open = { anchor: anchor(), resolvedAt: null, filed: null };
  for (const as of [pat, alex, nina]) expect((await json(await get("doc=bylaws&brief=1", as))).ideas).toStrictEqual([open]);
  // Once the text has moved, each comes with the passage it was made on, as on the list.
  await setDocument(t.db, "birthday-party", "bylaws", `${BASE}\nAdded since.\n`);
  const moved = await json(await get("doc=bylaws&brief=1", pat));
  expect(moved).toStrictEqual({ dataVersion: expect.any(Number), ideas: [{ ...open, earlierExcerpt: "Allow 30 days." }] });
  for (const [as, status] of [
    ["outsider@example.org", 403],
    ["admin@example.org", 403],
    [undefined, 401],
  ] as const)
    expect((await get("doc=bylaws&brief=1", as)).status).toBe(status);
  for (const query of ["doc=bylaws&brief=0", `idea=${IDEA}&brief=1`, "number=1&brief=1", "brief=1&other=1", "doc=bylaws&other=1"])
    expect((await get(query, pat)).status, query).toBe(400);
});

it("tells the set's chair alone which decisions have report text waiting", async () => {
  await withChair();
  await addProposal(t.db, { id: "B", number: 5, changes: { bylaws: with45() } });
  await t.db
    .prepare("UPDATE sets SET config_json = json_set(config_json, '$.template', json(?)) WHERE id = 'birthday-party'")
    .bind(JSON.stringify([{ heading: "Why", role: "rationale" }]))
    .run();
  const decided = await t.db
    .prepare(
      "INSERT INTO status_events (set_id, proposal_id, status_id, bound_rev, recorder_name, recorded_date, created_at) VALUES ('birthday-party', 'B', 'recommended', 1, 'Chris Chair', '2026-12-01', '2026-12-01') RETURNING id",
    )
    .first<{ id: number }>();
  const submit = async (heading: string, previous: number | null, accepted: boolean) =>
    (await t.db
      .prepare(
        "INSERT INTO report_rationales (set_id, proposal_id, decision_id, bound_rev, heading, text, submitter_name, submitted_at, previous_accepted_id, acceptor_name, accepted_at) VALUES ('birthday-party', 'B', ?1, 1, ?2, 'Because.', 'Lee Peer', '2026-12-02', ?3, ?4, ?5) RETURNING id",
      )
      .bind(decided!.id, heading, previous, accepted ? "Chris Chair" : null, accepted ? "2026-12-03" : null)
      .first<{ id: number }>())!.id;
  const activity = async (as: string) =>
    json(
      await handleRead(new Request(`${ORIGIN}/api/passage-ideas/activity?set=birthday-party&numbers=5`, { headers: { "x-email": as } }), {
        ...deps(),
        verify: async (r) => ({ email: r.headers.get("x-email")! }),
      }).then((r) => r!),
    );
  const waiting = async () => (await activity(chairAddr))["reportText"];
  expect(await waiting()).toEqual([]);
  await submit("Why", null, false);
  await submit("Why", null, false);
  expect(await waiting()).toEqual([{ proposal: "B", decision: decided!.id }]);
  // A member, an adviser and a non-voting member are told nothing of it; nor is an admin, who has no role here.
  for (const reader of [pat, lee, alex, nina]) expect(await activity(reader)).not.toHaveProperty("reportText");
  expect(await activity("admin@example.org")).toEqual({ error: "forbidden" });
  // One accepted: what was written before it is out of date, not waiting.
  const accepted = await submit("Why", null, true);
  expect(await waiting()).toEqual([]);
  // Nor is text for a heading the template no longer has.
  await submit("Cost", null, false);
  expect(await waiting()).toEqual([]);
  await submit("Why", accepted, false);
  expect(await waiting()).toEqual([{ proposal: "B", decision: decided!.id }]);
  await t.db.prepare("DELETE FROM report_rationales WHERE accepted_at IS NULL").run();
  expect(await waiting()).toEqual([]);
});

/** An accepted "50" over the "45" at `startColumn` of line 3 ("Allow Allow 45 days."), as revision 2 of an idea whose text is `text`. */
async function accepted50(text: string, startColumn = 12) {
  expect((await capture({ question: undefined, draft: worded(text) })).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(text), startColumn, endColumn: startColumn + 2 };
  const sent = await call(
    "/api/wording-suggestions",
    { set: "birthday-party", target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 1, range, replacement: "50" },
    alex,
  );
  expect(sent.status, await sent.clone().text()).toBe(201);
  const after = text.replace("45", "50");
  expect((await edit(1, after)).status).toBe(201);
  await t.db
    .prepare("UPDATE passage_suggestions SET applied_rev = 2, reviewed_at = ?, reviewed_by = 'Pat Member'")
    .bind("2026-11-18")
    .run();
  return after;
}
const rewordedRev = async () => ((await detail()) as unknown as PassageRecord).suggestions[0]!.rewordedRev;

it.each([
  ["on the next line", "At most 30 attend.\n"],
  ["far below", "One.\nTwo.\nThree.\nAt most 30 attend.\n"],
])("says the words were taken out when an edit takes them off their line and writes them again %s", async (_, rest) => {
  const after = await accepted50(`${with45()}${rest}`);
  expect((await edit(2, after.replace("50 days", "60 days").replace("At most 30", "At most 50"))).status).toBe(201);
  expect(await rewordedRev()).toBe(3);
});

it("follows words that move when their line is gone", async () => {
  const after = await accepted50(`${with45()}One.\nTwo.\nThree.\n`);
  const moved = `${after.replace("Allow Allow 50 days.\n", "")}We allow 50 days.\n`;
  expect((await edit(2, moved)).status).toBe(201);
  expect(await rewordedRev()).toBeUndefined();
  expect((await edit(3, moved.replace("50", "55"))).status).toBe(201);
  expect(await rewordedRev()).toBe(4);
});

it("follows the words to another new line of the block that rewrote them, where that line is the old one said again", async () => {
  const after = await accepted50(`${BASE.replace(/Allow 30 days\.(?=\n$)/, "quorum is 45 of all.")}Elsewhere 50 days.\n`, 10);
  const rewritten = after
    .replace("quorum is 50 of all.", "A new first sentence.")
    .replace("Elsewhere 50 days.", "The quorum is 50 of everyone.");
  expect((await edit(2, rewritten)).status).toBe(201);
  expect(await rewordedRev()).toBeUndefined();
  expect((await edit(3, rewritten.replace("50", "55"))).status).toBe(201);
  expect(await rewordedRev()).toBe(4);
});

/** Enough lines that an edit of every other one of them is not diffed. */
const items = Array.from({ length: 600 }, (_, i) => `Item ${i}.`).join("\n");
const everyOther = (text: string) =>
  text
    .split("\n")
    .map((line, i) => (i % 2 && line.startsWith("Item") ? `${line} Also.` : line))
    .join("\n");

it.each([
  ["taken out", "60 days", 3],
  ["kept on their line", "50 days, always", undefined],
])("tells words %s by one edit that changes every other line of a long text", async (_, now, rev) => {
  sha = await setDocument(t.db, "birthday-party", "bylaws", `${BASE}${items}\n`);
  const after = await accepted50(`${with45()}${items}\n`);
  expect((await edit(2, everyOther(after).replace("50 days", now))).status).toBe(201);
  expect(await rewordedRev()).toBe(rev);
});
