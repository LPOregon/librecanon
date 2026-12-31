import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { editionDecisionText, editionOutput } from "../core/editionOutput";
import { diffEditions } from "../core/report";
import { ANONYMOUS } from "../core/redact";
import type { EditionExtras } from "../core/edition";
import type { EditionDoc } from "../core/snapshot";
import { fingerprint } from "../core/members";
import { handleRead } from "./read";
import { addComment, addMember, addProposal, addSet, addStatusEvent, setDocument } from "./seedD1";
import { openTestDb, type TestDb } from "./testdb";
import { afterBatch, json, KEY, NOW, ORIGIN, writeKit } from "./testkit";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t?.dispose());
const { call, deps, archive: exportArchive, restore } = writeKit(() => t.db);
const chair = "pat@example.org";
const actor = async (email: string, roles: Record<string, string>, admin = false) =>
  addMember(t.db, { fingerprint: await fingerprint(email, KEY), roles, admin });
const draft = {
  set: "birthday-party",
  expectedRevision: 1,
  slug: "2027-draft-1",
  title: "Town hall draft",
  date: "2026-11-14",
  designation: "draft",
  composite: { included: true },
};
const publish = (over = {}, email = chair) => call("/api/editions", { ...draft, ...over }, email);
const version = () =>
  t.db
    .prepare("SELECT data_version AS v FROM instance_settings")
    .first<{ v: number }>()
    .then((row) => row?.v);
const count = () =>
  t.db
    .prepare("SELECT COUNT(*) AS n FROM editions")
    .first<{ n: number }>()
    .then((row) => row?.n);

beforeEach(async () => {
  await t.reset();
  await addSet(t.db, "birthday-party", {
    documents: [{ id: "bylaws", file: "bylaws.md", title: "Bylaws" }],
    statuses: [
      { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
      { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
      { id: "recommended", label: "Recommended", applies_to: ["proposal"], in_package: true, decided: true },
    ],
  });
  await setDocument(t.db, "birthday-party", "bylaws", "Twenty days.\n");
  await addProposal(t.db, { id: "2", number: 2, changes: { bylaws: "Thirty days.\n" }, status: "recommended", lock: "decided" });
  await addStatusEvent(t.db, { proposal: "2", status: "recommended", boundRev: 1, tally: { yes: 4, no: 1, abstain: 0 } });
  await addComment(t.db, { proposal: "2", body: "Private drafting sentinel" });
  await actor(chair, { "birthday-party": "chair" });
});

it("publishes an edition covering a proposal under an exceptional procedure that a backup can restore", async () => {
  const text = "# Bylaws\n\n## Article II – Purposes\n\nTwenty days.\n";
  await addSet(t.db, "strict", {
    documents: [
      {
        id: "bylaws",
        file: "bylaws.md",
        title: "Bylaws",
        amendment_rules: [{ articles: ["II"], label: "Exceptional procedure", detail: "Three-fourths." }],
      },
    ],
    statuses: [
      { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
      { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
      { id: "recommended", label: "Recommended", applies_to: ["proposal"], in_package: true, decided: true },
    ],
  });
  await setDocument(t.db, "strict", "bylaws", text);
  await addProposal(t.db, {
    set: "strict",
    id: "9",
    number: 9,
    changes: { bylaws: text.replace("Twenty", "Thirty") },
    status: "recommended",
    lock: "decided",
  });
  await addStatusEvent(t.db, { set: "strict", proposal: "9", status: "recommended", boundRev: 1, tally: { yes: 4, no: 1, abstain: 0 } });
  await actor("strict@example.org", { strict: "chair" }, true);
  expect((await publish({ set: "strict", expectedRevision: await version() }, "strict@example.org")).status).toBe(201);
  const stored = await t.db.prepare("SELECT snapshot_json FROM editions WHERE set_id = 'strict'").first<{ snapshot_json: string }>();
  expect(stored!.snapshot_json).toContain('"procedure":{"label":"Exceptional procedure","detail":"Three-fourths."}');
  expect((await restore(await exportArchive("strict@example.org"), "strict@example.org")).status).toBe(201);
  const back = (await (await handleRead(new Request(`${ORIGIN}/api/editions/strict/2027-draft-1`), deps()))!.json()) as EditionDoc;
  expect(back.proposals[0]!.procedure).toEqual({ label: "Exceptional procedure", detail: "Three-fourths." });
});

it("never freezes a machine review into an edition", async () => {
  await t.db
    .prepare(
      "INSERT INTO reviews (set_id, number, state, run_id, model, revs_json, text, started_at, deadline_at, finished_at) VALUES ('birthday-party', 2, 'done', 'r', 'gpt-test', '{}', 'REVIEW-TEXT-MARKER', ?, ?, ?)",
    )
    .bind(NOW, NOW, NOW)
    .run();
  expect((await publish())?.status).toBe(201);
  const stored = await t.db.prepare("SELECT snapshot_json FROM editions").first<{ snapshot_json: string }>();
  expect(stored!.snapshot_json).not.toContain("REVIEW-TEXT-MARKER");
  const res = (await handleRead(new Request(`${ORIGIN}/api/editions/birthday-party/2027-draft-1`), deps()))!;
  expect(await res.text()).not.toContain("REVIEW-TEXT-MARKER");
});

it("publishes one immutable readable edition for simultaneous confirmations", async () => {
  const responses = await Promise.all([publish(), publish({ title: "Other tab" })]);
  expect(responses.map((r) => r?.status).sort()).toEqual([201, 409]);
  expect(await count()).toBe(1);
  expect(await version()).toBe(2);
  const res = (await handleRead(new Request(`${ORIGIN}/api/editions/birthday-party/2027-draft-1`), deps()))!;
  expect(res.status).toBe(200);
  const doc = await json(res);
  expect(doc).toMatchObject({ package: ["2"], date: draft.date, publishedAt: NOW, composite: { included: true } });
  expect(Object.values(doc["baseTexts"] as Record<string, string>)).toEqual(["Twenty days.\n"]);
  expect(JSON.stringify(doc)).not.toContain("Private drafting sentinel");
  expect(editionOutput(doc as unknown as EditionDoc, "report", false)).toContain("Thirty days.");
  expect((await publish({ expectedRevision: 2 })).status).toBe(409);
});

it("reads, supplements and exports a published edition with passed-first wording", async () => {
  await t.db.prepare("UPDATE proposals SET passed_first = '2026' WHERE id = '2'").run();
  await t.db.prepare("UPDATE members SET admin = 1").run();

  expect((await publish({ designation: "final", slug: "2027-final" })).status).toBe(201);
  const final = (await handleRead(new Request(`${ORIGIN}/api/editions/birthday-party/2027-final`), deps()))!;
  expect.soft(final.status).toBe(200);
  expect.soft(await json(final)).toMatchObject({ proposals: [{ id: "2", passedFirst: "2026" }] });

  const supplement = await publish({ expectedRevision: 2, designation: "supplement", slug: "2027-supplement-1" });
  expect.soft(supplement.status).toBe(201);
  const next = (await handleRead(new Request(`${ORIGIN}/api/editions/birthday-party/2027-supplement-1`), deps()))!;
  expect.soft(await json(next)).toMatchObject({
    proposals: [{ id: "2", passedFirst: "2026" }],
    supplement: { final: "2027-final", previous: "2027-final", changed: [], removed: [] },
  });
  const archive = (await exportArchive(chair)) as { editions: { slug: string; snapshot_json: string }[] };
  expect(archive.editions.map(({ slug, snapshot_json }) => ({ slug, proposals: JSON.parse(snapshot_json).proposals }))).toMatchObject([
    { slug: "2027-final", proposals: [{ id: "2", passedFirst: "2026" }] },
    { slug: "2027-supplement-1", proposals: [{ id: "2", passedFirst: "2026" }] },
  ]);
});

it("refuses to save an edition the reader cannot open", async () => {
  await t.db.prepare("UPDATE proposals SET passed_first = ? WHERE id = '2'").bind("2026\n2027").run();

  const refused = await publish();
  expect(refused.status).toBe(503);
  expect(await json(refused)).toEqual({ error: "unavailable" });
  expect(await count()).toBe(0);
  expect(await version()).toBe(1);
});

it("refuses to publish the wording of an unbound recommendation", async () => {
  await t.db
    .prepare("UPDATE status_events SET bound_rev = NULL, tally_json = ? WHERE proposal_id = '2'")
    .bind(JSON.stringify({ yes: 7, no: 1, abstain: 0 }))
    .run();
  for (const composite of [draft.composite, { included: false, reason: "Separate consideration." }]) {
    const refused = await publish({ composite });
    expect(refused.status).toBe(422);
    expect(await json(refused)).toMatchObject({ publicationProblems: [{ code: "unavailable-wording", id: "2" }] });
  }
  expect(await count()).toBe(0);
  expect(await version()).toBe(1);
});

it("refuses publication when the decision's bound base is unavailable", async () => {
  await addProposal(t.db, { id: "2", number: 2, rev: 2, changes: { bylaws: "Current recommendation.\n" } });
  await t.db
    .prepare("UPDATE proposal_revisions SET changes_json = ? WHERE proposal_id = '2' AND rev = 1")
    .bind(JSON.stringify([{ docId: "bylaws", baseSha: "0".repeat(64), text: "Earlier recommendation.\n" }]))
    .run();
  const refused = await publish();
  expect(refused.status).toBe(422);
  expect(await json(refused)).toMatchObject({ publicationProblems: [{ code: "unavailable-wording", id: "2" }] });
  expect(await count()).toBe(0);
  expect(await version()).toBe(1);
});

it("refuses members, other-set chairs, admins without the chair role, and demoted chairs", async () => {
  await addSet(t.db, "other");
  await actor("member@example.org", { "birthday-party": "member" });
  await actor("other@example.org", { other: "chair" });
  await actor("admin@example.org", {}, true);
  for (const email of ["member@example.org", "other@example.org", "admin@example.org"])
    expect((await publish({}, email))?.status).toBe(403);
  const db = afterBatch(t.db, 2, () => t.db.prepare("UPDATE member_roles SET role = 'member' WHERE set_id = 'birthday-party'").run());
  expect((await call("/api/editions", draft, chair, deps({ db })))?.status).toBe(403);
  expect(await count()).toBe(0);
  expect(await version()).toBe(1);
});

it("rejects invalid dates, stale previews and out-of-sequence designations", async () => {
  expect((await publish({ date: "2026-02-29" }))?.status).toBe(400);
  expect((await publish({ expectedRevision: 2 }))?.status).toBe(409);
  expect((await publish({ designation: "supplement", slug: "2027-supplement-1" }))?.status).toBe(409);
  expect((await publish({ designation: "final", slug: "2027-final" }))?.status).toBe(201);
  expect((await publish({ expectedRevision: 2, designation: "final", slug: "2027-final" }))?.status).toBe(409);
  expect((await publish({ expectedRevision: 2 }))?.status).toBe(409);
  expect((await publish({ expectedRevision: 2, designation: "supplement", slug: "2027-supplement-1" }))?.status).toBe(201);
  expect(await version()).toBe(3);
});

it("archives the exact historical bases and refuses a corrupt base without replacing the destination", { timeout: 60_000 }, async () => {
  await t.db.prepare("UPDATE members SET admin = 1").run();
  const oldSha = await setDocument(t.db, "birthday-party", "bylaws", "Earlier adopted text.\n");
  await t.db
    .prepare("UPDATE proposal_revisions SET changes_json = ?")
    .bind(JSON.stringify([{ docId: "bylaws", baseSha: oldSha, text: "Earlier recommendation.\n" }]))
    .run();
  await setDocument(t.db, "birthday-party", "bylaws", "Twenty days.\n");
  await addProposal(t.db, { id: "2", number: 2, rev: 2, changes: { bylaws: "Thirty days.\n" } });

  const response = await publish();
  expect(response.status, await response.clone().text()).toBe(201);
  const url = `${ORIGIN}/api/editions/birthday-party/2027-draft-1`;
  const load = async (d = deps()) => (await handleRead(new Request(url), d))!.json() as Promise<EditionDoc>;
  const original = await load();
  expect(original.baseTexts[oldSha]).toBe("Earlier adopted text.\n");
  expect(editionOutput(original, "report", true)).toContain("Earlier recommendation.");
  const archive = await exportArchive(chair);
  const destination = await openTestDb();
  try {
    await destination.reset();
    await addMember(destination.db, { fingerprint: await fingerprint(chair, KEY), admin: true });
    const other = deps({ db: destination.db });
    const restored = await restore(archive, chair, other);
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
    const corrupt = await restore(archive, chair, other);
    expect(corrupt.status).toBe(400);
    expect(await load(other)).toEqual(original);

    payload.baseTexts[oldSha] = "Earlier adopted text.\n";
    delete payload.compositeTexts;
    row.snapshot_json = JSON.stringify(payload);
    const incomplete = await restore(archive, chair, other);
    expect(incomplete.status).toBe(400);
    expect(await load(other)).toEqual(original);

    // The cut appendix must hold placement votes that removed the item, with readable corrections.
    payload.compositeTexts = original.compositeTexts;
    const entry = (vote: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
      id: "9",
      title: "T",
      number: 9,
      statusLabel: "Recommended",
      decision: { id: "7", status: "recommended" },
      vote: { id: "8", decision: "7", question: "Remove #9?", carried: true, boundRev: 1, placement: "cut", ...vote },
      ...more,
    });
    const appendix = (vote: Record<string, unknown>, more?: Record<string, unknown>) => [entry(vote, more)];
    const packaged = (payload.package as string[])[0];
    const decision = (more: Record<string, unknown>) => ({ decision: { id: "7", status: "recommended", ...more } });
    for (const cut of [
      {},
      appendix({ placement: "primary" }),
      appendix({ corrections: [{}] }),
      appendix({ carried: false }),
      appendix({ decision: "8" }),
      appendix({}, decision({ wording: { boundRev: 1, baseShas: {}, blanks: {}, edits: "current" } })),
      appendix({}, { id: packaged }),
      appendix({}, { amendments: [{ id: "bad id!", title: "T" }] }),
      [entry({}), entry({})],
      // Unknown keys anywhere in an item are refused, so a crafted archive cannot store extra data in the appendix.
      appendix({}, { email: "a@b" }),
      appendix({}, decision({ email: "a@b" })),
      appendix({ email: "a@b" }),
      appendix({
        corrections: [
          { id: "1", tally: { yes: 1, no: 0, abstain: 0 }, reason: "r", source: "s", by: "b", date: "d", recordedAt: "t", email: "a@b" },
        ],
      }),
      appendix({}, { amendments: [{ id: "9.1", title: "T", email: "a@b" }] }),
      // One manner only (SPEC §5): consent and a reported consensus carry no count.
      appendix({ withoutObjection: true, tally: { yes: 1, no: 0, abstain: 0 } }),
      appendix({}, decision({ consensus: true, tally: { yes: 1, no: 0, abstain: 0 } })),
      appendix({}, decision({ consensus: true, withoutObjection: true })),
      // Shapes the reader prints must be printable.
      appendix({ roll: "xx" }),
      appendix({ tally: "x" }),
      appendix({ tally: { yes: 1, no: 0, abstain: 0, email: "a@b" } }),
      appendix({ roll: [{ member: "M", vote: "yes", email: "a@b" }] }),
      appendix({ id: undefined }),
      appendix({ question: undefined }),
      appendix({ boundRev: "1" }),
      appendix({ question: { text: "Q" } }),
      appendix({}, decision({ roll: [{ member: 1 }] })),
      appendix({}, { number: 1.5 }),
      appendix({}, { title: 7 }),
      appendix({}, { statusLabel: undefined }),
      appendix({}, { decision: undefined }),
      appendix({}, { vote: "v" }),
      appendix({}, decision({ id: 7 })),
      appendix({}, decision({ corrections: [{}] })),
      appendix({}, { amendments: "9.1" }),
      // Each amendment is out of the package and listed once, not as its own item or twice.
      appendix({}, { amendments: [{ id: packaged, title: "T" }] }),
      appendix({}, { amendments: [{ id: "9", title: "T" }] }),
      appendix(
        {},
        {
          amendments: [
            { id: "9.1", title: "T" },
            { id: "9.1", title: "T" },
          ],
        },
      ),
      [
        entry({}, { amendments: [{ id: "8", title: "T" }] }),
        entry({ decision: "6" }, { id: "8", decision: { id: "6", status: "recommended" } }),
      ],
    ]) {
      payload.cut = cut;
      row.snapshot_json = JSON.stringify(payload);
      expect((await restore(archive, chair, other)).status).toBe(400);
      expect(await load(other)).toEqual(original);
    }
    payload.cut = appendix({}, { amendments: [{ id: "9.1", title: "Shorten it" }] });
    row.snapshot_json = JSON.stringify(payload);
    expect((await restore(archive, chair, other)).status).toBe(201);
    expect(editionOutput(await load(other), "report", true)).toMatch(
      /### #9 — T\n\nStanding decision · Recommended[^\n]*\n\nRemoved from the report · carried\n\nMotion: Remove #9\?\n\nWith its amendments #9\.1 Shorten it/,
    );
  } finally {
    await destination.dispose();
  }
});

it("tracks changes relative to the preceding supplement independently of packet dates", async () => {
  const final = await publish({ designation: "final", slug: "2027-final" });
  expect(final.status).toBe(201);
  await addProposal(t.db, { id: "2", number: 2, rev: 2, changes: { bylaws: "Forty days.\n" } });
  const first = await publish({ expectedRevision: 2, designation: "supplement", slug: "2027-supplement-1" });
  expect(first.status, await first.clone().text()).toBe(201);
  const second = await publish({ expectedRevision: 3, date: "2026-01-03", designation: "supplement", slug: "2027-supplement-2" });
  expect(second.status, await second.clone().text()).toBe(201);
  for (const [slug, previous, changed] of [
    ["2027-supplement-1", "2027-final", ["2"]],
    ["2027-supplement-2", "2027-supplement-1", []],
  ] as const) {
    const res = (await handleRead(new Request(`${ORIGIN}/api/editions/birthday-party/${slug}`), deps()))!;
    expect(await json(res)).toMatchObject({ supplement: { final: "2027-final", previous, changed } });
  }
});

it("a supplement lists a recommendation now printed as a minority report as removed, and no newly declared report", async () => {
  const wording = { bylaws: "Forty days.\n" };
  await addProposal(t.db, { id: "3", number: 3, changes: wording, status: "recommended", lock: "decided" });
  await addStatusEvent(t.db, { proposal: "3", status: "recommended", boundRev: 1, tally: { yes: 4, no: 1, abstain: 0 } });
  expect((await publish({ designation: "final", slug: "2027-final", composite: { included: false, reason: "Alternatives" } })).status).toBe(
    201,
  );
  // #2 is no longer recommended and is now a report on its own decision; #4 was never recommended and is declared the same way.
  for (const [id, number, rev] of [
    ["2", 2, 2],
    ["4", 4, 1],
  ] as const)
    await addProposal(t.db, {
      id,
      number,
      rev,
      changes: wording,
      status: "discussing",
      minorityReport: { for: id, signers: [{ name: "Ada" }] },
    });
  const next = await publish({ expectedRevision: 2, designation: "supplement", slug: "2027-supplement-1" });
  expect(next.status, await next.clone().text()).toBe(201);
  const doc = await read("2027-supplement-1");
  expect(doc.proposals.map((p) => p.id)).toEqual(["3", "2", "4"]);
  expect(editionOutput(doc, "supplement", true)).toContain("Removed from the recommended proposals: #2\n");
});

it("re-evaluates visibility even when a public response is cached for this slug", async () => {
  await t.db.prepare("UPDATE instance_settings SET visibility = 'public'").run();
  expect((await publish({ notes: "Approved distribution prose" })).status).toBe(201);
  const store = new Map<string, Response>();
  const cache = {
    match: async (key: string) => store.get(key)?.clone(),
    put: async (key: string, response: Response) => {
      store.set(key, response.clone());
    },
  };
  const request = new Request(`${ORIGIN}/api/editions/birthday-party/2027-draft-1`);
  const d = deps({ cache, engine: "edition-test", verify: async () => new Response(null, { status: 401 }) });
  const publicRead = (await handleRead(request, d))!;
  expect(editionOutput(await publicRead.json(), "report", false)).toContain("Chair Person");
  expect(store.size).toBe(1);

  await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
  const redacted = (await (await handleRead(request, d))!.json()) as EditionDoc;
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
  await setDocument(t.db, "birthday-party", "bylaws", "Twenty days.\n" + tail);
  // Commit the update on the new base so size is the only refusal.
  await addProposal(t.db, { id: "2", number: 2, rev: 2, changes: { bylaws: "Thirty days.\n" + tail } });
  const refused = await publish();
  expect(refused.status).toBe(413);
  expect(await json(refused)).toEqual({ error: "edition-too-large" });
  expect(await count()).toBe(0);
  expect(await version()).toBe(1);
});

const read = async (slug: string) =>
  (await json((await handleRead(new Request(`${ORIGIN}/api/editions/birthday-party/${slug}`), deps()))!)) as unknown as EditionDoc;
const decisionId = async () =>
  (await t.db.prepare("SELECT MAX(id) AS id FROM status_events WHERE event_kind = 'status'").first<{ id: number }>())!.id;
const place = async (placement: string, carried: boolean, expected = 0) =>
  call(
    "/api/proposal/2/placement",
    {
      set: "birthday-party",
      decision: (await t.db
        .prepare("SELECT MAX(id) AS id FROM status_events WHERE proposal_id = '2' AND event_kind = 'status'")
        .first<{ id: number }>())!.id,
      expectedRev: 1,
      expected,
      question: "Move #2?",
      placement,
      carried,
      tally: { yes: 3, no: 2, abstain: 0 },
    },
    chair,
  );

it("keeps an earlier edition's count after a correction, and the next edition shows the corrected one", async () => {
  expect((await publish()).status).toBe(201);
  const rec = await decisionId();
  expect(
    (
      await call(
        "/api/proposal/2/correction",
        {
          set: "birthday-party",
          corrects: rec,
          expected: 0,
          tally: { yes: 3, no: 2, abstain: 0 },
          reason: "Miscopied",
          source: "Minutes p. 2",
        },
        chair,
      )
    ).status,
  ).toBe(201);
  expect((await publish({ slug: "2027-draft-2", expectedRevision: 3 })).status).toBe(201);
  const [d1, d2] = [await read("2027-draft-1"), await read("2027-draft-2")];
  expect(editionDecisionText(d1.proposals[0]!, d1.proposals[0]!.statusHistory[0]!)).toContain("4 yes, 1 no, 0 abstain");
  expect(editionDecisionText(d1.proposals[0]!, d1.proposals[0]!.statusHistory[0]!)).not.toContain("corrected");
  expect(editionDecisionText(d2.proposals[0]!, d2.proposals[0]!.statusHistory[0]!)).toContain("3 yes, 2 no, 0 abstain · count corrected");
  expect(diffEditions(d1, d2).changed).toEqual([{ id: "2", reasons: ["decision record changed"] }]);
  expect(editionOutput(d2, "report", true)).toContain(
    "Count corrected from 4 yes, 1 no, 0 abstain to 3 yes, 2 no, 0 abstain · Miscopied · source Minutes p. 2",
  );
  expect(editionOutput(d1, "report", true)).not.toContain("Count corrected");
});

it("prints the count first recorded, each correction, and which placement applies to the recommendation that stands, redacted too", async () => {
  await t.db
    .prepare("UPDATE status_events SET tally_json = ?, roll_json = ?, recorded_date = '2026-03-01' WHERE proposal_id = '2'")
    .bind(JSON.stringify({ yes: 7, no: 2, abstain: 0 }), JSON.stringify([{ member: "Roll Voter", vote: "yes" }]))
    .run();
  const first = await decisionId();
  expect(
    (
      await call(
        "/api/proposal/2/correction",
        {
          set: "birthday-party",
          corrects: first,
          expected: 0,
          tally: { yes: 6, no: 3, abstain: 0 },
          reason: "Miscopied",
          source: "Minutes p. 2",
        },
        chair,
      )
    ).status,
  ).toBe(201);
  expect((await place("cut", true)).status).toBe(201);
  // Reconsidered and recommended again on the same wording: the cut targeted the replaced decision.
  await addStatusEvent(t.db, { proposal: "2", status: "discussing", note: "Reopened" });
  await t.db.prepare("UPDATE status_events SET reconsiders_event_id = ? WHERE id = (SELECT MAX(id) FROM status_events)").bind(first).run();
  await addStatusEvent(t.db, { proposal: "2", status: "recommended", boundRev: 1, tally: { yes: 8, no: 1, abstain: 0 } });
  expect((await place("reserve", true)).status).toBe(201);
  expect((await publish({ expectedRevision: await version() })).status).toBe(201);
  const check = (e: EditionDoc) => {
    expect(e.package).toEqual(["2"]);
    const report = editionOutput(e, "report", false);
    expect(report).toMatch(
      /Reconsidered decision · Recommended · 6 yes, 3 no, 0 abstain · count corrected, first recorded 7 yes, 2 no, 0 abstain · 1 Mar 2026/,
    );
    expect(report).toMatch(
      /Count corrected from 7 yes, 2 no, 0 abstain to 6 yes, 3 no, 0 abstain · Miscopied · source Minutes p\. 2 · [^\n]+ · this count stands/,
    );
    expect(report).toMatch(
      /Placement vote on a reconsidered decision of 1 Mar 2026 \(6 yes, 3 no, 0 abstain\), no longer applies · Removed from the report · carried, 3 yes, 2 no, 0 abstain/,
    );
    expect(report).toMatch(/Standing decision · Recommended · 8 yes, 1 no, 0 abstain/);
    expect(report).toMatch(/Only if there is time · carried, 3 yes, 2 no, 0 abstain/);
  };
  check(await read("2027-draft-1"));
  expect(editionOutput(await read("2027-draft-1"), "report", false)).toContain(
    "Roll call as first recorded: Roll Voter: yes\n\nCount corrected from 7 yes, 2 no, 0 abstain to 6 yes, 3 no, 0 abstain",
  );
  await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
  const redacted = await read("2027-draft-1");
  check(redacted);
  for (const hidden of ["Chair Person", "Roll Voter", "Roll call"]) expect(editionOutput(redacted, "report", false)).not.toContain(hidden);
});

it("lists a reserve placement between editions as a placement change", async () => {
  expect((await publish()).status).toBe(201);
  expect((await place("reserve", true)).status).toBe(201);
  expect((await publish({ slug: "2027-draft-2", expectedRevision: 3 })).status).toBe(201);
  expect(diffEditions(await read("2027-draft-1"), await read("2027-draft-2")).changed).toEqual([
    { id: "2", reasons: ["decision record changed", "placement changed"] },
  ]);
});

it("leaves a carried cut out of the next edition's package, which an earlier edition keeps; a failed cut stays in", async () => {
  await addProposal(t.db, { id: "3", number: 3, changes: { bylaws: "Forty days.\n" }, status: "recommended", lock: "decided" });
  await addStatusEvent(t.db, { proposal: "3", status: "recommended", boundRev: 1, tally: { yes: 4, no: 1, abstain: 0 } });
  expect((await publish({ composite: { included: false, reason: "Alternatives" } })).status).toBe(201);
  expect((await place("cut", false)).status).toBe(201);
  const failed = (await t.db.prepare("SELECT MAX(id) AS id FROM status_events").first<{ id: number }>())!.id;
  expect(
    (await publish({ slug: "2027-draft-2", expectedRevision: 3, composite: { included: false, reason: "Alternatives" } })).status,
  ).toBe(201);
  expect((await read("2027-draft-2")).package).toEqual(["2", "3"]);
  expect((await place("cut", true, failed)).status).toBe(201);
  // Losing the wording binding of an already removed item does not block the remaining package.
  await t.db.prepare("UPDATE status_events SET bound_rev = NULL WHERE proposal_id = '2' AND event_kind = 'status'").run();
  // An amendment in a package status leaves with its cut parent, and the appendix names it.
  await addProposal(t.db, { id: "2.1", number: 4, parent: "2", changes: { bylaws: "Thirty-one days.\n" }, status: "recommended" });
  // One under a withdrawn intermediate amendment was out of the package already, so it did not leave with the cut.
  await addProposal(t.db, {
    id: "2.2",
    number: 5,
    parent: "2",
    changes: { bylaws: "Thirty-two days.\n" },
    status: "recommended",
    state: "withdrawn",
  });
  await addProposal(t.db, { id: "2.2.1", number: 6, parent: "2.2", changes: { bylaws: "Thirty-three days.\n" }, status: "recommended" });
  await t.db
    .prepare("UPDATE status_events SET roll_json = ? WHERE proposal_id = '2' AND event_kind = 'status'")
    .bind(JSON.stringify([{ member: "Roll Voter", vote: "yes" }]))
    .run();
  expect(
    (await publish({ slug: "2027-draft-3", expectedRevision: 5, composite: { included: false, reason: "Alternatives" } })).status,
  ).toBe(201);
  const [d1, d3] = [await read("2027-draft-1"), await read("2027-draft-3")];
  expect(d1.package).toEqual(["2", "3"]);
  expect(d3.package).toEqual(["3"]);
  // The frozen appendix: the cut item and the vote that removed it; earlier editions have none.
  expect(d1.cut).toBeUndefined();
  expect(d3.cut).toEqual([
    {
      id: "2",
      title: expect.any(String),
      number: 2,
      statusLabel: expect.any(String),
      amendments: [{ id: "2.1", title: expect.any(String) }],
      decision: expect.objectContaining({ status: "recommended", tally: { yes: 4, no: 1, abstain: 0 }, by: "Chair Person" }),
      vote: expect.objectContaining({ question: "Move #2?", placement: "cut", carried: true }),
    },
  ]);
  expect(d3.cut![0]!.decision).not.toHaveProperty("wording");
  const report = editionOutput(d3, "report", true);
  expect(report).toMatch(
    /## Removed from the report\n\n### #2 — [^\n]+\n\nStanding decision · [^\n]*4 yes, 1 no, 0 abstain[^\n]*\n\nRoll call: Roll Voter: yes\n\nRemoved from the report · carried, 3 yes, 2 no, 0 abstain[^\n]*\n\nMotion: Move #2\?\n\nWith its amendments #2\.1 /,
  );
  const diff = diffEditions(await read("2027-draft-2"), d3);
  expect(diff).toMatchObject({ cut: { "2": "2" }, cutNew: ["2"], cutChanged: [], cutDropped: [] });
  expect(diffEditions(d1, await read("2027-draft-2"))).toMatchObject({ cut: {}, cutNew: [], cutChanged: [], cutDropped: [] });
  // Withdrawn after its cut: the next edition no longer lists it, and the comparison says so.
  await t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = '2'").run();
  expect(
    (await publish({ slug: "2027-draft-4", expectedRevision: 6, composite: { included: false, reason: "Alternatives" } })).status,
  ).toBe(201);
  const d4 = await read("2027-draft-4");
  expect(d4.cut).toBeUndefined();
  expect(diffEditions(d3, d4)).toMatchObject({ cutNew: [], cutChanged: [], cutDropped: ["2"] });
  expect(editionOutput(d3, "notice", true)).not.toContain("Removed from the report");
  await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
  const redacted = await read("2027-draft-3");
  expect(redacted.cut?.[0]?.vote.by).toBe(ANONYMOUS);
  expect(redacted.cut?.[0]?.decision.by).toBe(ANONYMOUS);
  expect(JSON.stringify(redacted.cut)).not.toMatch(/Roll Voter|Chair Person/);
});

it("a supplement lists an appendix entry whose removal vote was corrected since the preceding edition, and only that one", async () => {
  await addProposal(t.db, { id: "3", number: 3, changes: { bylaws: "Forty days.\n" }, status: "recommended", lock: "decided" });
  await addStatusEvent(t.db, { proposal: "3", status: "recommended", boundRev: 1, tally: { yes: 4, no: 1, abstain: 0 } });
  expect((await place("cut", true)).status).toBe(201);
  const vote = (await t.db.prepare("SELECT MAX(id) AS id FROM status_events").first<{ id: number }>())!.id;
  const omit = { composite: { included: false, reason: "Alternatives" } };
  expect((await publish({ designation: "final", slug: "2027-final", expectedRevision: 2, ...omit })).status).toBe(201);
  expect((await publish({ designation: "supplement", slug: "2027-supplement-1", expectedRevision: 3, ...omit })).status).toBe(201);
  const unchanged = await read("2027-supplement-1");
  expect(unchanged.supplement?.changed).toEqual([]);
  expect(editionOutput(unchanged, "supplement", true)).not.toContain("Removed from the report");
  expect(editionOutput(unchanged, "report", true)).toContain("Removed from the report");
  expect(
    (
      await call(
        "/api/proposal/2/correction",
        {
          set: "birthday-party",
          corrects: vote,
          expected: 0,
          tally: { yes: 3, no: 1, abstain: 1 },
          reason: "Miscopied",
          source: "Minutes p. 3",
        },
        chair,
      )
    ).status,
  ).toBe(201);
  expect((await publish({ designation: "supplement", slug: "2027-supplement-2", expectedRevision: 5, ...omit })).status).toBe(201);
  const corrected = await read("2027-supplement-2");
  expect(corrected.supplement?.changed).toEqual(["2"]);
  expect(editionOutput(corrected, "supplement", true)).toMatch(
    /## Removed from the report\n\n### #2 [^\n]*[\s\S]*Count corrected from 3 yes, 2 no, 0 abstain to 3 yes, 1 no, 1 abstain/,
  );
  expect(editionOutput(corrected, "supplement", true)).not.toContain("Removed from the recommended proposals");
});

it("marks a reserve item in the edition and keeps it in the Notice under If time permits", async () => {
  expect((await place("reserve", true)).status).toBe(201);
  expect((await publish({ expectedRevision: 2 })).status).toBe(201);
  const d1 = await read("2027-draft-1");
  expect(d1.proposals.find((p) => p.id === "2")!.placement).toBe("reserve");
  expect(d1.proposals[0]!.placementHistory![0]).toMatchObject({ question: "Move #2?", placement: "reserve", carried: true });
  const notice = editionOutput(d1, "notice", true);
  expect(notice).toContain("#2");
  expect(notice).toMatch(/#2[^\n]*\n\nIf time permits/);
  expect(editionOutput(d1, "report", true)).toContain("Only if there is time · carried, 3 yes, 2 no, 0 abstain");
});

it("freezes the accepted rationale with its acceptor; a later correction reaches only the next edition, and pending text neither", async () => {
  await t.db
    .prepare(
      'UPDATE sets SET config_json = json_set(config_json, \'$.template\', json(\'[{"heading":"Justification","role":"rationale","required":true}]\')) WHERE id = \'birthday-party\'',
    )
    .run();
  await actor("sam@example.org", { "birthday-party": "member" });
  const decision = await decisionId();
  const submit = async (text: string, expected = 0) => {
    const res = await call(
      "/api/proposal/2/rationale",
      { set: "birthday-party", decision, revision: 1, heading: "Justification", expected, text },
      "sam@example.org",
    );
    expect(res.status).toBe(201);
    return (await json(res))["id"] as number;
  };
  const accept = async (id: number) =>
    expect((await call("/api/proposal/2/rationale/accept", { set: "birthday-party", id, decision, revision: 1 }, chair)).status).toBe(201);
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
  expect((await publish({ slug: "2027-draft-2", expectedRevision: 7 })).status).toBe(201);
  const [d1, d2] = [await read("2027-draft-1"), await read("2027-draft-2")];
  expect(d1.proposals[0]!.body).toEqual([{ heading: "Justification", text: "Thirty days gives members time." }]);
  expect(d1.proposals[0]!.rationales).toEqual([
    expect.objectContaining({ heading: "Justification", acceptedBy: "Pat Member", acceptedAt: NOW }),
  ]);
  expect(d2.proposals[0]!.body).toEqual([{ heading: "Justification", text: "Thirty days matches the notice rule." }]);
  expect(editionOutput(d1, "report", true)).toContain("Thirty days gives members time.");
  expect(editionOutput(d1, "report", true)).not.toContain("notice rule");
  expect(editionOutput(d1, "report", true)).toContain("Explanation accepted after the vote by Pat Member");
  expect(diffEditions(d1, d2).changed).toEqual([{ id: "2", reasons: ["report sections changed"] }]);
  for (const d of [d1, d2]) expect(JSON.stringify(d)).not.toContain("SENTINEL");
  // The voted revision stays as it was: blank.
  expect(
    JSON.parse((await t.db.prepare("SELECT sections_json AS s FROM proposal_revisions WHERE proposal_id = '2'").first<{ s: string }>())!.s),
  ).toEqual([]);
});

it("publishes nothing that a restore would refuse", async () => {
  await t.db
    .prepare(`UPDATE sets SET config_json = json_set(config_json, '$.convention', json('{"name":"Convention","date":"2027-02-30"}'))`)
    .run();
  const res = await publish();
  expect([res.status, await json(res)]).toEqual([422, expect.objectContaining({ error: "publication-problems" })]);
  expect(await count()).toBe(0);
});

const closing = {
  declined: [
    {
      id: "5",
      title: "Declined",
      statusLabel: "Not recommended",
      date: "2026-11-10",
      manner: "by consensus",
      reason: "Covered.",
      competes: ["2"],
    },
  ],
  held: [{ id: "6", title: "Held", statusLabel: "Discussing", to: "2027-01-01", reason: "Out of time" }],
  meeting: { name: "Convention", date: "2027-02-01" },
};
const storeClosing = async (over: Record<string, unknown>) => {
  const row = await t.db.prepare("SELECT snapshot_json AS s FROM editions").first<{ s: string }>();
  await t.db
    .prepare("UPDATE editions SET snapshot_json = ?")
    .bind(JSON.stringify({ ...JSON.parse(row!.s), ...closing, ...over }))
    .run();
};

it("reads the closing lists and the meeting of a frozen edition, for the redacted public view too", async () => {
  expect((await publish()).status).toBe(201);
  await storeClosing({ declined: [{ ...closing.declined[0], by: "Private recorder" }] });
  expect(await read("2027-draft-1")).toMatchObject(closing);
  await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
  const anonymous = deps({ verify: async () => new Response(null, { status: 401 }) });
  const res = (await handleRead(new Request(`${ORIGIN}/api/editions/birthday-party/2027-draft-1`), anonymous))!;
  const doc = (await res.json()) as EditionDoc & EditionExtras;
  expect({ declined: doc.declined, held: doc.held, meeting: doc.meeting }).toEqual(closing);
  expect(JSON.stringify(doc)).not.toMatch(/Private recorder|Chair Person/);
});

it("publishes a declined and a held-over proposal and reads them back", async () => {
  await t.db
    .prepare(
      `UPDATE sets SET config_json = json_set(config_json, '$.convention', json('{"name":"Convention","date":"2026-11-16"}'), '$.statuses[#]', json('{"id":"declined","label":"Not recommended","applies_to":["proposal"],"decided":true}'))`,
    )
    .run();
  await addProposal(t.db, { id: "5", number: 5, changes: { bylaws: "Forty days.\n" }, status: "declined", lock: "decided" });
  await addStatusEvent(t.db, { proposal: "5", status: "declined", boundRev: 1, tally: { yes: 1, no: 4, abstain: 0 } });
  await addProposal(t.db, { id: "6", number: 6, changes: { bylaws: "Fifty days.\n" }, status: "discussing" });
  const held = await call(
    "/api/proposal/6/hold-over",
    { set: "birthday-party", to: "2026-11-17", note: "Out of time", date: "2026-11-15" },
    chair,
  );
  expect(held.status).toBe(201);
  const send = async (today?: unknown) => publish({ expectedRevision: await version(), ...(today !== undefined && { today }) });
  for (const today of ["2026-11-15", "2026-11-19", "2026-02-30", 7]) expect(await json(await send(today))).toEqual({ error: "bad-date" });
  // A US evening: the publisher's day is the day before the Worker's (NOW), and counts.
  expect((await send("2026-11-16")).status).toBe(201);
  const doc = (await read("2027-draft-1")) as EditionDoc & EditionExtras;
  expect(doc.declined).toEqual([expect.objectContaining({ id: "5", statusLabel: "Not recommended", manner: "1 yes, 4 no, 0 abstain" })]);
  expect(doc.held).toEqual([{ id: "6", title: expect.any(String), statusLabel: "Discussing", to: "2026-11-17", reason: "Out of time" }]);
  expect(doc.meeting).toEqual({ name: "Convention", date: "2026-11-16" });
  // With no day sent, the Worker's own.
  expect((await publish({ expectedRevision: await version(), slug: "2027-draft-2" })).status).toBe(201);
  const later = (await read("2027-draft-2")) as EditionDoc & EditionExtras;
  expect([later.held, later.meeting]).toEqual([undefined, undefined]);
});

it("drops a malformed closing list or meeting on read, and a backup holding one is refused", async () => {
  await t.db.prepare("UPDATE members SET admin = 1").run();
  expect((await publish()).status).toBe(201);
  await storeClosing({});
  const good = await exportArchive(chair);
  await storeClosing({
    declined: [{ id: "5", title: { text: "x" }, statusLabel: "No" }],
    held: [{ ...closing.held[0], to: 7 }],
    meeting: "soon",
  });
  for (const key of ["declined", "held", "meeting"]) expect(await read("2027-draft-1")).not.toHaveProperty(key);
  await storeClosing({
    declined: [{ ...closing.declined[0], date: "yesterday" }],
    held: [{ ...closing.held[0], to: "2026-02-30" }],
    meeting: { name: "Convention", date: "Call 555-0100" },
  });
  const doc = await read("2027-draft-1");
  for (const key of ["declined", "held", "meeting"]) expect(doc).not.toHaveProperty(key);
  expect((await restore(await exportArchive(chair), chair)).status).toBe(400);
  expect((await restore(good, chair)).status).toBe(201);
  expect(await read("2027-draft-1")).toMatchObject(closing);
});

describe("an edition belongs to its year", () => {
  const omit = { composite: { included: false, reason: "Not needed" } };
  /** The year's close as the admin sends it: #2 passed once and is carried to be ratified, so the new year has a package. */
  const newTerm = async () => {
    await t.db.prepare("UPDATE members SET admin = 1").run();
    const res = await call(
      "/api/admin/new-term",
      {
        set: "birthday-party",
        expectedDataVersion: await version(),
        expected: { cycle: "2027" },
        cycle: "2028",
        rows: [{ number: 2, outcome: "carry", ratifyStatus: "recommended" }],
      },
      chair,
    );
    expect(res.status, await res.clone().text()).toBe(201);
  };
  const send = async (over: Record<string, unknown>) => publish({ expectedRevision: await version(), ...omit, ...over });

  it("starts the new year at Draft 1 after a year that had its Final, and leaves last year's edition as it was", async () => {
    expect((await send({ designation: "final", slug: "2027-final" })).status).toBe(201);
    const stored = () => t.db.prepare("SELECT * FROM editions WHERE slug = '2027-final'").first();
    const served = async () => (await handleRead(new Request(`${ORIGIN}/api/editions/birthday-party/2027-final`), deps()))!.text();
    const [row, text] = [await stored(), await served()];
    await newTerm();

    const early = await send({ designation: "supplement", slug: "2028-supplement-1" });
    expect([early.status, await json(early)]).toEqual([409, { error: "edition-sequence" }]);
    for (const [designation, slug] of [
      ["supplement", "2027-supplement-1"],
      ["draft", "2027-draft-1"],
      ["draft", "draft-1"],
    ]) {
      const old = await send({ designation, slug });
      expect([slug, old.status, await json(old)]).toEqual([slug, 409, { error: "edition-sequence" }]);
    }
    expect(await count()).toBe(1);

    const first = await send({ slug: "2028-draft-1" });
    expect(first.status, await first.clone().text()).toBe(201);
    expect(await read("2028-draft-1")).toMatchObject({ slug: "2028-draft-1", cycle: "2028", designation: "draft" });
    expect(await stored()).toEqual(row);
    expect(await served()).toBe(text);
  });

  it("a supplement follows its own year's Final and preceding edition, whatever another year published since", async () => {
    expect((await send({ designation: "final", slug: "2027-final" })).status).toBe(201);
    await newTerm();
    expect((await send({ designation: "final", slug: "2028-final" })).status).toBe(201);
    // Last year's rows read as the newest: only the year in the slug keeps them out.
    await t.db.prepare("UPDATE editions SET published_at = '2099-01-01T00:00:00.000Z' WHERE slug = '2027-final'").run();
    const next = await send({ designation: "supplement", slug: "2028-supplement-1" });
    expect(next.status, await next.clone().text()).toBe(201);
    expect(await read("2028-supplement-1")).toMatchObject({
      supplement: { final: "2028-final", previous: "2028-final", changed: [], removed: [] },
    });
  });

  it("refuses a slug outside the table's characters as a bad request", async () => {
    for (const slug of ["-2027-draft-1", "2027/draft-1", "2027-Draft-1", "2027-draft-0", "2027-report-1", `${"9".repeat(600)}-draft-1`])
      expect([slug, (await publish({ slug })).status]).toEqual([slug, 400]);
  });
});
