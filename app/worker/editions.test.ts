import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { editionDecisionText, editionOutput } from "../src/core/editionOutput";
import { diffEditions } from "../src/core/report";
import type { EditionDoc } from "../src/core/snapshot";
import { fingerprint } from "../src/core/members";
import { handleWrite } from "./write";
import { handleRead } from "./read";
import { addComment, addMember, addProposal, addSet, addStatusEvent, setDocument } from "./seedD1";
import { openTestDb, type TestDb } from "./testdb";
import { afterBatch, json, KEY, NOW, ORIGIN, writeKit } from "./testkit";

let t: TestDb;
beforeAll(async () => { t = await openTestDb(); });
afterAll(() => t?.dispose());
const { call, deps } = writeKit(() => t.db);
const chair = "pat@example.org";
const actor = async (email: string, roles: Record<string, string>, admin = false) => addMember(t.db, { fingerprint: await fingerprint(email, KEY), roles, admin });
const draft = { set: "lpo", expectedRevision: 1, slug: "draft-1", title: "Town hall draft", date: "2026-11-14", designation: "draft", composite: { included: true } };
const publish = (over = {}, email = chair) => call("/api/editions", { ...draft, ...over }, email);
const version = () => t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>().then(row => row?.v);
const count = () => t.db.prepare("SELECT COUNT(*) AS n FROM editions").first<{ n: number }>().then(row => row?.n);

beforeEach(async () => {
  await t.reset();
  await addSet(t.db, "lpo", {
    documents: [{ id: "bylaws", file: "bylaws.md", title: "Bylaws" }],
    statuses: [
      { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
      { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
      { id: "recommended", label: "Recommended", applies_to: ["proposal"], in_package: true, decided: true },
    ],
  });
  await setDocument(t.db, "lpo", "bylaws", "Twenty days.\n");
  await addProposal(t.db, { id: "2", number: 2, changes: { bylaws: "Thirty days.\n" }, status: "recommended", lock: "decided" });
  await addStatusEvent(t.db, { proposal: "2", status: "recommended", boundRev: 1, tally: { yes: 4, no: 1, abstain: 0 } });
  await addComment(t.db, { proposal: "2", body: "Private drafting sentinel" });
  await actor(chair, { lpo: "chair" });
});

it("publishes one immutable readable edition for simultaneous confirmations", async () => {
  const responses = await Promise.all([publish(), publish({ title: "Other tab" })]);
  expect(responses.map((r) => r?.status).sort()).toEqual([201, 409]);
  expect(await count()).toBe(1);
  expect(await version()).toBe(2);
  const res = (await handleRead(new Request(`${ORIGIN}/api/editions/lpo/draft-1`), deps()))!;
  expect(res.status).toBe(200);
  const doc = await json(res);
  expect(doc).toMatchObject({ package: ["2"], date: draft.date, publishedAt: NOW, composite: { included: true } });
  expect(Object.values(doc["baseTexts"] as Record<string, string>)).toEqual(["Twenty days.\n"]);
  expect(JSON.stringify(doc)).not.toContain("Private drafting sentinel");
  expect((await publish({ expectedRevision: 2 })).status).toBe(409);
});

it("refuses members, other-set chairs, admins without the chair role, and demoted chairs", async () => {
  await addSet(t.db, "other");
  await actor("member@example.org", { lpo: "member" });
  await actor("other@example.org", { other: "chair" });
  await actor("admin@example.org", {}, true);
  for (const email of ["member@example.org", "other@example.org", "admin@example.org"]) expect((await publish({}, email))?.status).toBe(403);
  const db = afterBatch(t.db, 2, () => t.db.prepare("UPDATE member_roles SET role = 'member' WHERE set_id = 'lpo'").run());
  expect((await call("/api/editions", draft, chair, deps({ db })))?.status).toBe(403);
  expect(await count()).toBe(0);
  expect(await version()).toBe(1);
});

it("rejects invalid dates, stale previews and out-of-sequence designations", async () => {
  expect((await publish({ date: "2026-02-29" }))?.status).toBe(400);
  expect((await publish({ expectedRevision: 2 }))?.status).toBe(409);
  expect((await publish({ designation: "supplement", slug: "supplement-1" }))?.status).toBe(409);
  expect((await publish({ designation: "final", slug: "final" }))?.status).toBe(201);
  expect((await publish({ expectedRevision: 2, designation: "final", slug: "final" }))?.status).toBe(409);
  expect((await publish({ expectedRevision: 2 }))?.status).toBe(409);
  expect((await publish({ expectedRevision: 2, designation: "supplement", slug: "supplement-1" }))?.status).toBe(201);
  expect(await version()).toBe(3);
});

it("archives the exact historical bases and refuses a corrupt base without replacing the destination", async () => {
  await t.db.prepare("UPDATE members SET admin = 1").run();
  const oldSha = await setDocument(t.db, "lpo", "bylaws", "Earlier adopted text.\n");
  await t.db.prepare("UPDATE proposal_revisions SET changes_json = ?").bind(JSON.stringify([{ docId: "bylaws", baseSha: oldSha, text: "Earlier recommendation.\n" }])).run();
  await setDocument(t.db, "lpo", "bylaws", "Twenty days.\n");
  await addProposal(t.db, { id: "2", number: 2, rev: 2, changes: { bylaws: "Thirty days.\n" } });

  const response = await publish();
  expect(response.status, await response.clone().text()).toBe(201);
  const url = `${ORIGIN}/api/editions/lpo/draft-1`;
  const load = async (d = deps()) => (await handleRead(new Request(url), d))!.json() as Promise<EditionDoc>;
  const original = await load();
  expect(original.v === 2 && original.baseTexts[oldSha]).toBe("Earlier adopted text.\n");
  expect(editionOutput(original, "report", true)).toContain("Earlier recommendation.");
  const archive = await (await handleWrite(new Request(`${ORIGIN}/api/admin/export`), deps()))!.json() as Record<string, unknown>;
  const destination = await openTestDb();
  try {
    await destination.reset();
    await addMember(destination.db, { fingerprint: await fingerprint(chair, KEY), admin: true });
    const other = deps({ db: destination.db });
    const restored = await call("/api/admin/restore", archive, chair, other);
    expect(restored.status, await restored.clone().text()).toBe(201);
    const copy = await load(other);
    expect(copy).toEqual(original);
    for (const view of ["report", "notice", "composite"] as const) {
      expect(editionOutput(copy, view, true)).toBe(editionOutput(original, view, true));
    }
    const row = (archive["editions"] as Array<{ snapshot_json: string }>)[0]!;
    const payload = JSON.parse(row.snapshot_json);
    payload.baseTexts[oldSha] = "Different historical text.\n";
    row.snapshot_json = JSON.stringify(payload);
    const corrupt = await call("/api/admin/restore", archive, chair, other);
    expect(corrupt.status).toBe(400);
    expect(await load(other)).toEqual(original);

    payload.baseTexts[oldSha] = "Earlier adopted text.\n";
    delete payload.compositeTexts;
    row.snapshot_json = JSON.stringify(payload);
    const incomplete = await call("/api/admin/restore", archive, chair, other);
    expect(incomplete.status).toBe(400);
    expect(await load(other)).toEqual(original);
  } finally {
    await destination.dispose();
  }
});

it("tracks changes relative to the preceding supplement independently of packet dates", async () => {
  const final = await publish({ designation: "final", slug: "final" });
  expect(final.status).toBe(201);
  await addProposal(t.db, { id: "2", number: 2, rev: 2, changes: { bylaws: "Forty days.\n" } });
  const first = await publish({ expectedRevision: 2, designation: "supplement", slug: "supplement-1" });
  expect(first.status, await first.clone().text()).toBe(201);
  const second = await publish({ expectedRevision: 3, date: "2026-01-03", designation: "supplement", slug: "supplement-2" });
  expect(second.status, await second.clone().text()).toBe(201);
  for (const [slug, previous, changed] of [["supplement-1", "final", ["2"]], ["supplement-2", "supplement-1", []]] as const) {
    const res = (await handleRead(new Request(`${ORIGIN}/api/editions/lpo/${slug}`), deps()))!;
    expect(await json(res)).toMatchObject({ supplement: { final: "final", previous, changed } });
  }
});

it("re-evaluates visibility even when a public response is cached for this slug", async () => {
  await t.db.prepare("UPDATE instance_settings SET visibility = 'public'").run();
  expect((await publish({ notes: "Approved distribution prose" })).status).toBe(201);
  const store = new Map<string, Response>();
  const cache = {
    match: async (key: string) => store.get(key)?.clone(),
    put: async (key: string, response: Response) => { store.set(key, response.clone()); },
  };
  const request = new Request(`${ORIGIN}/api/editions/lpo/draft-1`);
  const d = deps({ cache, engine: "edition-test", verify: async () => new Response(null, { status: 401 }) });
  const publicRead = (await handleRead(request, d))!;
  expect(editionOutput(await publicRead.json(), "report", false)).toContain("Chair Person");
  expect(store.size).toBe(1);

  await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
  const redacted = await (await handleRead(request, d))!.json() as EditionDoc;
  for (const view of ["report", "notice", "composite"] as const) {
    const output = editionOutput(redacted, view, false);
    expect(output).toContain("Approved distribution prose");
    expect(output).not.toContain("Chair Person");
    expect(output).not.toContain("Private drafting sentinel");
  }
  await t.db.prepare("UPDATE instance_settings SET visibility = 'private'").run();
  expect((await handleRead(request, d))?.status).toBe(401);
});

it("refuses a multibyte payload that exceeds the D1 row limit before inserting or bumping", async () => {
  const tail = "界".repeat(340_000) + "\n";
  await setDocument(t.db, "lpo", "bylaws", "Twenty days.\n" + tail);
  // Commit the update on the new base so size is the only refusal.
  await addProposal(t.db, { id: "2", number: 2, rev: 2, changes: { bylaws: "Thirty days.\n" + tail } });
  const refused = await publish();
  expect(refused.status).toBe(413);
  expect(await json(refused)).toEqual({ error: "edition-too-large" });
  expect(await count()).toBe(0);
  expect(await version()).toBe(1);
});

const read = async (slug: string) => (await json((await handleRead(new Request(`${ORIGIN}/api/editions/lpo/${slug}`), deps()))!)) as unknown as EditionDoc;
const decisionId = async () => (await t.db.prepare("SELECT MAX(id) AS id FROM status_events WHERE event_kind = 'status'").first<{ id: number }>())!.id;
const place = (placement: string, carried: boolean, expected = 0) => call("/api/proposal/2/placement", { set: "lpo", expectedRev: 1, expected, question: "Move #2?", placement, carried, tally: { yes: 3, no: 2, abstain: 0 } }, chair);

it("keeps an earlier edition's count after a correction, and the next edition shows the corrected one", async () => {
  expect((await publish()).status).toBe(201);
  const rec = await decisionId();
  expect((await call("/api/proposal/2/correction", { set: "lpo", corrects: rec, expected: 0, tally: { yes: 3, no: 2, abstain: 0 }, reason: "Miscopied", source: "Minutes p. 2" }, chair)).status).toBe(201);
  expect((await publish({ slug: "draft-2", expectedRevision: 3 })).status).toBe(201);
  const [d1, d2] = [await read("draft-1"), await read("draft-2")];
  expect(editionDecisionText(d1.proposals[0]!, d1.proposals[0]!.statusHistory[0]!)).toContain("4–1–0");
  expect(editionDecisionText(d1.proposals[0]!, d1.proposals[0]!.statusHistory[0]!)).not.toContain("corrected");
  expect(editionDecisionText(d2.proposals[0]!, d2.proposals[0]!.statusHistory[0]!)).toContain("3–2–0 · corrected");
  expect(diffEditions(d1, d2).changed).toEqual([{ id: "2", reasons: ["decision record changed"] }]);
  expect(editionOutput(d2, "report", true)).toContain("Count corrected to 3 yes, 2 no, 0 abstaining · Miscopied · source Minutes p. 2");
  expect(editionOutput(d1, "report", true)).not.toContain("Count corrected");
});

it("lists a reserve placement between editions as a placement change", async () => {
  expect((await publish()).status).toBe(201);
  expect((await place("reserve", true)).status).toBe(201);
  expect((await publish({ slug: "draft-2", expectedRevision: 3 })).status).toBe(201);
  expect(diffEditions(await read("draft-1"), await read("draft-2")).changed).toEqual([{ id: "2", reasons: ["decision record changed", "placement changed"] }]);
});

it("leaves a carried cut out of the next edition's package, which an earlier edition keeps; a failed cut stays in", async () => {
  await addProposal(t.db, { id: "3", number: 3, changes: { bylaws: "Forty days.\n" }, status: "recommended", lock: "decided" });
  await addStatusEvent(t.db, { proposal: "3", status: "recommended", boundRev: 1, tally: { yes: 4, no: 1, abstain: 0 } });
  expect((await publish({ composite: { included: false, reason: "Alternatives" } })).status).toBe(201);
  expect((await place("cut", false)).status).toBe(201);
  const failed = (await t.db.prepare("SELECT MAX(id) AS id FROM status_events").first<{ id: number }>())!.id;
  expect((await publish({ slug: "draft-2", expectedRevision: 3, composite: { included: false, reason: "Alternatives" } })).status).toBe(201);
  expect((await read("draft-2")).package).toEqual(["2", "3"]);
  expect((await place("cut", true, failed)).status).toBe(201);
  expect((await publish({ slug: "draft-3", expectedRevision: 5, composite: { included: false, reason: "Alternatives" } })).status).toBe(201);
  const [d1, d3] = [await read("draft-1"), await read("draft-3")];
  expect(d1.package).toEqual(["2", "3"]);
  expect(d3.package).toEqual(["3"]);
});

it("marks a reserve item in the edition and keeps it in the Notice under If time permits", async () => {
  expect((await place("reserve", true)).status).toBe(201);
  expect((await publish({ expectedRevision: 2 })).status).toBe(201);
  const d1 = await read("draft-1");
  expect(d1.proposals.find((p) => p.id === "2")!.placement).toBe("reserve");
  expect(d1.proposals[0]!.placementHistory![0]).toMatchObject({ question: "Move #2?", placement: "reserve", carried: true });
  const notice = editionOutput(d1, "notice", true);
  expect(notice).toContain("#2");
  expect(notice).toMatch(/#2[^\n]*\n\nIf time permits/);
  expect(editionOutput(d1, "report", true)).toContain("Placement vote · Move #2? · to the if-time-permits list · carried · 3–2–0");
});

it("freezes the accepted rationale with its acceptor; a later correction reaches only the next edition, and pending text neither (#65)", async () => {
  await t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.template', json('[{\"heading\":\"Justification\",\"role\":\"rationale\",\"required\":true}]')) WHERE id = 'lpo'").run();
  await actor("sam@example.org", { lpo: "member" });
  const decision = await decisionId();
  const submit = async (text: string, expected = 0) => {
    const res = await call("/api/proposal/2/rationale", { set: "lpo", decision, revision: 1, heading: "Justification", expected, text }, "sam@example.org");
    expect(res.status).toBe(201);
    return (await json(res))["id"] as number;
  };
  const accept = async (id: number) => expect((await call("/api/proposal/2/rationale/accept", { set: "lpo", id, decision, revision: 1 }, chair)).status).toBe(201);
  const refused = await publish();
  expect(refused.status).toBe(422);
  expect(JSON.stringify(await json(refused))).toContain("Justification");
  const first = await submit("Thirty days gives members time.");
  expect((await publish({ expectedRevision: 2 })).status).toBe(422); // pending text does not make it ready
  await accept(first);
  expect((await publish({ expectedRevision: 3 })).status).toBe(201);
  const correction = await submit("Thirty days matches the notice rule.", first);
  await accept(correction);
  await submit("SENTINEL pending wording.", correction);
  expect((await publish({ slug: "draft-2", expectedRevision: 7 })).status).toBe(201);
  const [d1, d2] = [await read("draft-1"), await read("draft-2")];
  expect(d1.proposals[0]!.body).toEqual([{ heading: "Justification", text: "Thirty days gives members time." }]);
  expect(d1.proposals[0]!.rationales).toEqual([expect.objectContaining({ heading: "Justification", acceptedBy: "Pat Member", acceptedAt: NOW })]);
  expect(d2.proposals[0]!.body).toEqual([{ heading: "Justification", text: "Thirty days matches the notice rule." }]);
  expect(editionOutput(d1, "report", true)).toContain("Thirty days gives members time.");
  expect(editionOutput(d1, "report", true)).not.toContain("notice rule");
  expect(editionOutput(d1, "report", true)).toContain("Explanation accepted after the vote by Pat Member");
  expect(diffEditions(d1, d2).changed).toEqual([{ id: "2", reasons: ["report sections changed"] }]);
  for (const d of [d1, d2]) expect(JSON.stringify(d)).not.toContain("SENTINEL");
  // The voted revision stays as it was: blank.
  expect(JSON.parse((await t.db.prepare("SELECT sections_json AS s FROM proposal_revisions WHERE proposal_id = '2'").first<{ s: string }>())!.s)).toEqual([]);
});
