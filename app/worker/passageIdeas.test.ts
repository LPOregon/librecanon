import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { sha256Hex as setSha } from "../src/core/hash";
import { buildInterimRecord } from "../src/core/interim";
import type { Snapshot } from "../src/core/snapshot";
import { readStoredZip } from "../test/read-zip";
import { BACKUP_FIELDS, BACKUP_TABLES, type ArchiveItem } from "../src/core/backupFile";
import { fingerprint } from "../src/core/members";
import { handleRead, type EdgeCache } from "./read";
import { addEdition, addMember, addProposal, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";
import { KEY, ORIGIN, writeKit, json } from "./testkit";

let t: TestDb;
let sha: string;
const { call, deps, afterRead } = writeKit(() => t.db);
const BASE = "# Bylaws\n\nAllow 30 days.\nAllow 30 days.\n";
const IDEA = "82468298-f890-4fd7-9b51-52c97dab8aba";
const REPLY = "82468298-f890-4fd7-9b51-52c97dab8abb";
const FIRST = "82468298-f890-4fd7-9b51-52c97dab8abc";
const SECOND = "82468298-f890-4fd7-9b51-52c97dab8abd";
const route = "/api/passage-ideas";
const pat = "pat@example.org";
const lee = "lee@example.org";
const alex = "alex@example.org";
const anchor = () => ({ docId: "bylaws", sha, start: 3, end: 4 });
const capture = (over: Record<string, unknown> = {}) =>
  call(route, { set: "birthday-party", ideaId: IDEA, anchor: anchor(), title: "Timing", question: "Should the deadline change?", ...over });
const get = async (selector: string, as?: string, readDeps = deps()) =>
  (await handleRead(new Request(`${ORIGIN}${route}?set=birthday-party&${selector}`, {
    headers: { ...(as && { "x-email": as }), "if-none-match": 'W/"anything"' },
  }), { ...readDeps, verify: async (r) => r.headers.has("x-email") ? { email: r.headers.get("x-email")! } : new Response(null, { status: 401 }) }))!;
const detail = async () => json(await get(`idea=${IDEA}`, pat));
const draft = (text: string) => ({
  title: "Timing",
  sections: [],
  changes: [{ doc: "bylaws", baseSha: sha, text }],
});
const edit = (expectedRev: number, text: string) => call(`${route}/${IDEA}/edit`, { set: "birthday-party", expectedRev, ...draft(text) });
const file = (expectedRev: number, expectedVisibility = "private") => call(`${route}/${IDEA}/file`, { set: "birthday-party", expectedRev, expectedVisibility });

beforeAll(async () => { t = await openTestDb(); });
afterAll(() => t.dispose());
beforeEach(async () => {
  await t.reset();
  await addSet(t.db, "birthday-party", {
    statuses: [{ id: "draft", label: "Draft", default: true, applies_to: ["proposal"] }, { id: "pending", label: "Pending", default: true, applies_to: ["amendment"] }],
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
    ["outsider@example.org", "Other Chair", { other: "chair" }, false],
    ["admin@example.org", "Admin Only", {}, true],
  ] as const) {
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles, admin });
  }
});

it("captures a question without wording on the second identical line", async () => {
  expect((await capture()).status).toBe(201);
  expect((await capture()).status).toBe(201);
  expect(await detail()).toMatchObject({ idea: { ideaId: IDEA, anchor: anchor(), excerpt: "Allow 30 days.", author: "Pat Member", revision: 1, draft: { changes: [] } } });
  expect((await t.db.prepare("SELECT COUNT(*) AS count FROM proposals").first())?.["count"]).toBe(1);
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toEqual([]);
  expect((await capture({ anchor: { ...anchor(), sha: "0".repeat(64) } })).status).toBe(409);
  expect((await capture({ anchor: { ...anchor(), end: 999 } })).status).toBe(400);
  await setDocument(t.db, "birthday-party", "bylaws", BASE.replace("30 days.", "31 days."));
  expect(await json(await get("doc=bylaws", pat))).toMatchObject({ ideas: [{ ideaId: IDEA, earlierExcerpt: "Allow 30 days." }] });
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
  expect(await detail()).toMatchObject({ idea: { ideaId: IDEA, filed: { id: "A", number: 1 }, revisions: [{ revision: 1 }, { revision: 2 }, { revision: 3 }] } });
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toMatchObject([{ id: "A", revision: 3, author: "Pat Member", edits: { bylaws: [[3, 4, ["Allow 45 days."]]] } }]);
});

it("keeps and re-reviews two suggestions against one revision", async () => {
  expect((await capture()).status).toBe(201);
  const edited = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, edited)).status).toBe(201);
  const stamp = { ...anchor(), sha: await setSha(edited) };
  const suggest = (suggestionId: string, replacement: string, as: string) => call("/api/wording-suggestions", {
    set: "birthday-party", target: { ideaId: IDEA }, suggestionId, sourceRev: 2, range: stamp, replacement,
  }, as);
  const review = (suggestionId: string, expectedRev: number, reviewedRange?: typeof stamp, as = pat) =>
    call(`/api/wording-suggestions/${suggestionId}/review`, { set: "birthday-party", expectedRev, action: "accept", ...(reviewedRange && { reviewedRange }) }, as);
  expect((await suggest(FIRST, "Allow 50 days.", lee)).status).toBe(201);
  expect((await suggest(SECOND, "Allow 60 days.", alex)).status).toBe(201);
  expect((await review(FIRST, 2, undefined, lee)).status).toBe(403);
  expect((await review(FIRST, 2)).status).toBe(201);
  expect((await review(SECOND, 3)).status).toBe(409);
  const reviewedRange = { ...stamp, sha: await setSha(edited.replace("45 days.", "50 days.")) };
  expect(await detail()).toMatchObject({ suggestions: [
    { suggestionId: FIRST, sourceRev: 2, author: "Lee Peer", appliedRev: 3 },
    { suggestionId: SECOND, sourceRev: 2, author: "Alex Alternate", excerpt: "Allow 45 days.", disposition: "open" },
  ] });
  expect((await edit(3, edited.replace("45 days.", "55 days."))).status).toBe(201);
  expect((await review(SECOND, 3, reviewedRange)).status).toBe(409);
  expect((await review(SECOND, 4, { ...stamp, sha: await setSha(edited.replace("45 days.", "55 days.")) })).status).toBe(201);
  expect((await call(`${route}/${IDEA}/reply`, { set: "birthday-party", replyId: REPLY, body: "Internal reply." }, alex)).status).toBe(201);
  expect((await call(`${route}/${IDEA}/resolve`, { set: "birthday-party", resolved: true })).status).toBe(201);
  expect((await file(5)).status).toBe(201);
  const snapshot = JSON.stringify(await assembleSnapshot(t.db));
  for (const privateText of ["Internal reply.", "Alex Alternate", "Should the deadline change?", IDEA]) {
    expect(snapshot).not.toContain(privateText);
  }
  expect(await detail()).toMatchObject({ idea: { resolvedBy: "Pat Member" }, replies: [{ replyId: REPLY, author: "Alex Alternate" }] });
});

it("rolls back when the adopted base moves after capture checks", async () => {
  const d = deps({ db: afterRead("SELECT text FROM documents", () => setDocument(t.db, "birthday-party", "bylaws", BASE.replace("30 days.", "31 days."))) });
  const res = await call(route, { set: "birthday-party", ideaId: IDEA, anchor: anchor(), title: "Timing", question: "Discuss it?" }, pat, d);
  expect(res.status).toBe(409);
  expect(await t.db.prepare("SELECT COUNT(*) AS count FROM proposals").first()).toEqual({ count: 0 });
});


it("round-trips a private idea and rejects a malformed anchor", async () => {
  expect((await capture()).status).toBe(201);
  const replacement = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, replacement)).status).toBe(201);
  expect((await call(`${route}/${IDEA}/reply`, { set: "birthday-party", replyId: REPLY, body: "Internal reply." }, alex)).status).toBe(201);
  const before = await detail();
  const exported = await call("/api/admin/export", {}, pat);
  const archive = await json(exported);
  expect(archive["passageIdeas"]).toMatchObject([{ idea_id: IDEA }]);
  const restored = await call("/api/admin/restore", archive);
  expect(restored.status, await restored.clone().text()).toBe(201);
  expect(await detail()).toEqual({ ...before, dataVersion: Number(before["dataVersion"]) + 1 });

  const invalid = structuredClone(archive);
  (invalid["passageIdeas"] as Record<string, unknown>[])[0]!["end_line"] = 999;
  expect(await json(await call("/api/admin/restore", invalid))).toMatchObject({ error: "invalid-archive" });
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

it("rolls back filing when the author loses their role or the batch fails after numbering", async () => {
  expect((await capture()).status).toBe(201);
  expect((await edit(1, BASE.replace("30 days.", "45 days."))).status).toBe(201);
  const fileArgs = { set: "birthday-party", expectedRev: 2, expectedVisibility: "private" };
  const print = await fingerprint(pat, KEY);
  const demoted = deps({ db: afterRead("SELECT id FROM proposals WHERE set_id = ?", async () => {
    await t.db.prepare("UPDATE member_roles SET role = 'alternate' WHERE set_id = 'birthday-party' AND fingerprint = ?").bind(print).run();
  }) });
  expect((await call(`${route}/${IDEA}/file`, fileArgs, pat, demoted)).status).toBe(403);
  await t.db.prepare("UPDATE member_roles SET role = 'member' WHERE set_id = 'birthday-party' AND fingerprint = ?").bind(print).run();
  let batches = 0;
  const broken = deps({ db: {
    prepare: (statement) => t.db.prepare(statement),
    batch: (batch) => t.db.batch(++batches === 3 ? [...batch, t.db.prepare("UPDATE instance_settings SET visibility = 'invalid'")] : batch),
  } });
  expect((await call(`${route}/${IDEA}/file`, fileArgs, pat, broken)).status).toBe(503);
  expect(await detail()).toMatchObject({ idea: { revision: 2, filed: null } });
  expect((await assembleSnapshot(t.db)).sets[0]?.proposals).toEqual([]);
});

it("gives suggestion activity markers only to a current role in the set (#58)", async () => {
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  expect((await file(2)).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(saved) };
  expect((await call("/api/wording-suggestions", { set: "birthday-party", target: { number: 1 }, suggestionId: FIRST, sourceRev: 3, range, replacement: "Allow 50 days." }, lee)).status).toBe(201);
  const activity = async (query: string, as?: string) => (await handleRead(new Request(`${ORIGIN}/api/passage-ideas/activity?${query}`, { headers: as ? { "x-email": as } : {} }),
    { ...deps(), verify: async (r) => r.headers.has("x-email") ? { email: r.headers.get("x-email")! } : new Response(null, { status: 401 }) }))!;
  for (const reader of [pat, alex]) {
    const allowed = await activity("set=birthday-party&numbers=1,2", reader);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("cache-control")).toBe("private, no-store");
    expect(await json(allowed)).toEqual([{ number: 1, suggestionId: FIRST }]);
  }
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

it("offers a suggestion as an amendment without editing the pending proposal", async () => {
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days or 45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  expect((await file(2)).status).toBe(201);
  await t.db.batch([
    t.db.prepare("INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, created_at) VALUES ('birthday-party', 'A', 'draft', 'consider', 3, 'Pat Member', 'now')"),
    t.db.prepare("INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) SELECT set_id, proposal_id, 4, editor_name, 'fold', title, sections_json, blanks_json, alternatives_json, replace(changes_json, '45 days.', '55 days.'), created_at FROM proposal_revisions WHERE set_id = 'birthday-party' AND proposal_id = 'A' AND rev = 3"),
    t.db.prepare("UPDATE proposals SET current_rev = 4, lock_state = 'considering' WHERE set_id = 'birthday-party' AND id = 'A'"),
  ]);
  expect(await detail()).toMatchObject({ revision: 3, currentRevision: 4, lock: "considering" });
  const range = { ...anchor(), sha: await setSha(saved), startColumn: 17, endColumn: 24 };
  const suggested = await call("/api/wording-suggestions", {
    set: "birthday-party", target: { number: 1 }, suggestionId: FIRST, sourceRev: 3, range, replacement: "50 days",
  }, lee);
  expect(suggested.status).toBe(201);
  const args = {
    set: "birthday-party", parent: 1, title: "Change timing", sections: [], condition: "If notice is mailed",
    changes: [{ doc: "bylaws", baseSha: range.sha, text: saved.replace("45 days.", "50 days.") }],
    suggestionOffer: { suggestionId: FIRST, expectedRev: 3, range },
  };
  const changedRange = await call("/api/wording-suggestions", {
    set: "birthday-party", target: { number: 1 }, suggestionId: FIRST, sourceRev: 3,
    range: { ...range, startColumn: 6, endColumn: 13 }, replacement: "50 days",
  }, lee);
  expect(changedRange.status).toBe(409);
  const beforeFiling = await call("/api/propose", {
    ...args, changes: [{ ...args.changes[0], text: saved.replace("Allow 45 days", "Allow 50 days") }],
  }, lee);
  expect(beforeFiling.status).toBe(409);
  const offered = await call("/api/propose", args, lee);
  expect(offered.status, await offered.clone().text()).toBe(201);
  expect(await json(offered)).toMatchObject({ id: "A.a1", number: 2, revision: 1 });
  expect(await json(await call("/api/propose", args, lee))).toMatchObject({ id: "A.a1", number: 2, revision: 1 });
  expect(await detail()).toMatchObject({ revision: 3, lock: "considering", suggestions: [{ suggestionId: FIRST, author: "Lee Peer", sourceRev: 3, offeredId: "A.a1" }] });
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
  const suggest = (id: string, replacement: string, as: string) => call("/api/wording-suggestions", { set: "birthday-party", target: { number: 1 }, suggestionId: id, sourceRev: 3, range, replacement }, as);
  expect((await suggest(FIRST, "Allow 50 days.", lee)).status).toBe(201);
  expect((await suggest(SECOND, "Allow 60 days.", alex)).status).toBe(201);
  const agreed = saved.replace("45 days.", "50 days.");
  const recorded = await call("/api/proposal/1/agree", { set: "birthday-party", expectedRev: 3, suggestionId: FIRST, note: "Agreed", changes: [{ doc: "bylaws", baseSha: sha, text: agreed }] }, chair);
  expect(recorded.status, await recorded.clone().text()).toBe(201);
  // The wording under consideration is now revision 4; the suggestion used is recorded, and the other, made on revision 3, stays open.
  expect(await json(await get("number=1", chair))).toMatchObject({
    revision: 4, currentRevision: 4, lock: "considering",
    suggestions: [{ suggestionId: FIRST, disposition: "recorded", reviewedBy: "Chris Chair", appliedRev: 4 }, { suggestionId: SECOND, disposition: "open", sourceRev: 3 }],
  });
  // A review in flight against the old wording is stale, not applied to the new.
  const offer = await call("/api/propose", {
    set: "birthday-party", parent: 1, title: "Change timing", sections: [], changes: [{ doc: "bylaws", baseSha: range.sha, text: saved.replace("45 days.", "60 days.") }],
    suggestionOffer: { suggestionId: SECOND, expectedRev: 3, range },
  }, lee);
  expect(offer.status).toBe(409);
  expect(await json(offer)).toEqual({ error: "stale-suggestion" });
  // Nothing about the suggestions reaches a snapshot, in any visibility or for any reader.
  const statuses: Array<[string, string, number]> = [];
  for (const visibility of ["public", "redacted"]) {
    expect((await call("/api/admin/settings", { visibility, confirmOpen: true })).status).toBe(201);
    for (const reader of [undefined, lee, alex, chair]) {
      const res = (await handleRead(new Request(`${ORIGIN}/api/snapshot`, { headers: reader ? { "x-email": reader } : {} }), { ...deps(), verify: async (r) => (r.headers.has("x-email") ? { email: r.headers.get("x-email")! } : new Response(null, { status: 401 })) }))!;
      statuses.push([visibility, reader ?? "anonymous", res.status]);
      if (res.status !== 200) continue;
      const body = await res.text();
      for (const secret of [FIRST, SECOND, "Lee Peer", "Alex Alternate", "Allow 60 days."]) expect(body, `${visibility} ${reader} ${secret}`).not.toContain(secret);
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
    put: async (key, response) => { cached.set(key, response.clone()); },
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
      expect((await call(`${route}/${IDEA}/reply`, { set: "birthday-party", replyId: REPLY, body: "Internal reply." }, alex)).status).toBe(201);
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

it("refuses to file wording that only changes the trailing newline", async () => {
  expect((await capture()).status).toBe(201);
  expect((await edit(1, BASE.trimEnd())).status).toBe(201);
  expect(await json(await file(2))).toEqual({ error: "needs-wording" });
});

it("does not disclose the idea after the member loses the set role", async () => {
  expect((await capture()).status).toBe(201);
  const revoked = await fingerprint(alex, KEY);
  const readDeps = deps({ db: {
    prepare: (statement) => t.db.prepare(statement),
    batch: async (batch) => {
      await t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ? AND set_id = 'birthday-party'").bind(revoked).run();
      return t.db.batch(batch);
    },
  } });
  expect((await get(`idea=${IDEA}`, alex, readDeps)).status).toBe(403);
  expect((await get(`idea=${IDEA}`, pat)).status).toBe(200);
});

it("refuses archived editions containing private fields copied into a frozen proposal", async () => {
  await addEdition(t.db, {});
  const exported = await call("/api/admin/export", {}, pat);
  const archive = await json(exported);
  const editions = archive["editions"] as Record<string, unknown>[];
  const frozen = JSON.parse(String(editions[0]!["snapshot_json"]));
  frozen.proposals = [{
    id: "A", number: 1, author: "Pat Member", title: "Formal title", cycle: "2027", revision: 1,
    status: "draft", statusHistory: [], considerationHistory: [], body: [], edits: {}, blanks: {},
    question: "Private thread text.",
  }];
  editions[0]!["snapshot_json"] = JSON.stringify(frozen);
  expect(await json(await call("/api/admin/restore", archive))).toMatchObject({ error: "invalid-archive" });
});

it("guards the reviewed base even when accepting removes the draft's only change", async () => {
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(saved) };
  expect((await call("/api/wording-suggestions", {
    set: "birthday-party", target: { ideaId: IDEA }, suggestionId: FIRST, sourceRev: 2, range, replacement: "Allow 30 days.",
  }, lee)).status).toBe(201);
  let batches = 0;
  const d = deps({ db: {
    prepare: (statement) => t.db.prepare(statement),
    batch: async (batch) => {
      if (++batches === 3) await setDocument(t.db, "birthday-party", "bylaws", BASE.replace(/30 days\.(?=\n$)/, "31 days."));
      return t.db.batch(batch);
    },
  } });
  expect((await call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 2, action: "accept" }, pat, d)).status).toBe(409);
  expect(await detail()).toMatchObject({ revision: 2, suggestions: [{ disposition: "open" }] });
});

// TP-02, ruling R1 (#15): the cycle closing does not hide the committee's earlier work from the next committee. Reads follow the current role only.
it("after a new term an incoming member reads the old cycle's unfiled idea, and an outgoing member whose role was removed cannot", async () => {
  expect((await capture()).status).toBe(201);
  const v = (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;
  expect((await call("/api/admin/new-term", { set: "birthday-party", expectedDataVersion: v, expected: { cycle: "2027" }, cycle: "2029", rows: [] }, pat)).status).toBe(201);
  await t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ?").bind(await fingerprint(lee, KEY)).run();
  const sam = "sam@example.org";
  await addMember(t.db, { fingerprint: await fingerprint(sam, KEY), name: "Sam Successor", roles: { "birthday-party": "member" } });
  const incoming = await get(`idea=${IDEA}`, sam);
  expect(incoming.status).toBe(200);
  expect(await json(incoming)).toMatchObject({ idea: { ideaId: IDEA, author: "Pat Member" } });
  expect((await get(`idea=${IDEA}`, lee)).status).toBe(403);
});

// #112: an imported proposal has no author, so its suggestions would otherwise have no one to review them.
it("lets the set's chair, and no one else, review suggestions on a proposal with no author (#112)", async () => {
  const chair = "chair@example.org";
  await addMember(t.db, { fingerprint: await fingerprint(chair, KEY), name: "Chris Chair", roles: { "birthday-party": "chair" } });
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  await addProposal(t.db, { id: "4.2", number: 9, status: "draft", changes: { bylaws: saved } });
  const range = { ...anchor(), sha: await setSha(saved) };
  for (const [suggestionId, replacement] of [[FIRST, "Allow 50 days."], [SECOND, "Allow 60 days."]]) {
    expect((await call("/api/wording-suggestions", { set: "birthday-party", target: { number: 9 }, suggestionId, sourceRev: 1, range, replacement }, lee)).status).toBe(201);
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
  expect((await review(SECOND, "dismiss", 1, chair, deps({ db: afterRead("SELECT * FROM passage_suggestions", () => role("member")) }))).status).toBe(403);
  await role("chair");
  expect(await json(await get("number=9", chair))).toMatchObject({ suggestions: [{ disposition: "open" }, { disposition: "open" }] });
  const accepted = await review(FIRST, "accept", 1, chair);
  expect(accepted.status, await accepted.clone().text()).toBe(201);
  expect((await review(SECOND, "dismiss", 2, chair)).status).toBe(201);
  expect(await json(await get("number=9", chair))).toMatchObject({ revision: 2, suggestions: [
    { suggestionId: FIRST, disposition: "accepted", reviewedBy: "Chris Chair", appliedRev: 2 },
    { suggestionId: SECOND, disposition: "dismissed", reviewedBy: "Chris Chair" },
  ] });
  // The backup holds a chair-accepted revision on an authorless proposal, and both restore paths take it.
  const archive = await json(await call("/api/admin/export", {}, pat));
  const restored = await call("/api/admin/restore", archive);
  expect(restored.status, await restored.clone().text()).toBe(201);
  const staged = (step: string, data: Record<string, unknown>) => call(`/api/admin/restore/${step}`, data, pat);
  const items: ArchiveItem[] = [
    ...BACKUP_FIELDS.map((key) => ({ kind: "field" as const, key, value: archive[key] })),
    ...BACKUP_TABLES.flatMap((table): ArchiveItem[] => [{ kind: "start", table }, ...(archive[table] as Record<string, unknown>[]).map((row) => ({ kind: "row" as const, table, row })), { kind: "end", table }]),
  ];
  expect((await staged("start", { requestId: IDEA })).status).toBe(200);
  expect((await staged("chunk", { session: IDEA, seq: 0, items })).status).toBe(200);
  expect((await staged("seal", { session: IDEA, nextSeq: 1 })).status).toBe(200);
  let validated: Record<string, unknown> = {};
  for (let i = 0; i < 500 && validated["done"] !== true && validated["error"] === undefined; i++) validated = await json(await staged("validate", { session: IDEA }));
  expect(validated).toMatchObject({ done: true });
});

it("leaves an authored proposal's suggestions to its author, not the chair (#112)", async () => {
  const chair = "chair@example.org";
  await addMember(t.db, { fingerprint: await fingerprint(chair, KEY), name: "Chris Chair", roles: { "birthday-party": "chair" } });
  expect((await capture()).status).toBe(201);
  const saved = BASE.replace(/30 days\.(?=\n$)/, "45 days.");
  expect((await edit(1, saved)).status).toBe(201);
  expect((await file(2)).status).toBe(201);
  const range = { ...anchor(), sha: await setSha(saved) };
  expect((await call("/api/wording-suggestions", { set: "birthday-party", target: { number: 1 }, suggestionId: FIRST, sourceRev: 3, range, replacement: "Allow 50 days." }, lee)).status).toBe(201);
  for (const action of ["accept", "dismiss"]) {
    expect((await call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 3, action }, chair)).status, action).toBe(403);
  }
  expect(await json(await get("number=1", chair))).toMatchObject({ canEdit: false });
  expect(await json(await get("number=1", pat))).toMatchObject({ canEdit: true });
});
