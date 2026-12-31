// POST /api/proposal/<n>/hold-over (SPEC §5, Held over): what a hold was drawn on, and the day it is put off to.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex as sha } from "../core/hash";
import { fingerprint } from "../core/members";
import { addMember, addProposal, addSet, setDocument } from "./seedD1";
import { openTestDb, type TestDb } from "./testdb";
import { KEY, json, writeKit } from "./testkit";
import type { WriteDeps } from "./write";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
const { call, afterRead, deps } = writeKit(() => t.db);

const SET = "birthday-party";
const PAT = "pat@example.org";
const CHAIR = "chair@example.org";
const SECOND_CHAIR = "co@example.org";
const BASE = "# Bylaws\n\nOne.\nTwo.\n";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
];

beforeEach(async () => {
  await t.reset();
  await addSet(t.db, SET, { cycle: "2027", statuses: STATUSES });
  await setDocument(t.db, SET, "bylaws", BASE);
  for (const [email, name, role] of [
    [PAT, "Pat Member", "member"],
    [CHAIR, "Chris Chair", "chair"],
    [SECOND_CHAIR, "Co Chair", "chair"],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles: { [SET]: role } });
  await ok(await call("/api/propose", { set: SET, title: "Uno", sections: [], changes: await changes("Uno.") }, PAT));
  await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: BASE.replace("Two.", "Dos.") }, status: "discussing" });
});

const changes = async (word: string) => [{ doc: "bylaws", baseSha: await sha(BASE), text: BASE.replace("One.", word) }];
const ok = async (res: Response) => {
  expect(res.status, await res.clone().text()).toBe(201);
  return json(res);
};
const refused = async (res: Response) => [res.status, (await json(res))["error"]];
const hold = (over: Record<string, unknown> = {}, as = CHAIR, d: WriteDeps = deps()) =>
  call("/api/proposal/1/hold-over", { set: SET, to: "2026-12-15", note: "Out of time", expectedRev: 1, ...over }, as, d);
const edit = async (expectedRev = 1, word = "Eins.") =>
  ok(await call("/api/proposal/1/edit", { set: SET, expectedRev, title: "Uno", sections: [], changes: await changes(word) }, PAT));
const relate = async (expectedRev = 1) =>
  ok(await call("/api/proposal/1/alternatives", { set: SET, expectedRev, alternatives: ["B"] }, CHAIR));
const retitle = async (expectedRev = 1) => ok(await call("/api/proposal/1/title", { set: SET, expectedRev, title: "One" }, CHAIR));
const holds = async () =>
  (await t.db.prepare("SELECT count(*) AS n FROM status_events WHERE event_kind = 'held-over'").first<{ n: number }>())!.n;
/** The hold's own read of the proposal: what follows it lands before the write. */
const CHECKED = "SELECT id, parent_id, proposer_fingerprint, state, lock_state, status_id, current_rev FROM";

describe("the wording a hold was drawn on", () => {
  it("refuses one drawn on another revision, and stores no event", async () => {
    expect(await refused(await hold({ expectedRev: 99 }))).toEqual([409, "stale-revision"]);
    await edit();
    expect(await refused(await hold())).toEqual([409, "stale-revision"]);
    expect(await holds()).toBe(0);
    await ok(await hold({ expectedRev: 2 }));
  });

  it("takes one drawn before a change of competing versions or of the title alone", async () => {
    await relate();
    await retitle(2);
    await ok(await hold());
  });

  it("takes one drawn before an edit of the reasons alone", async () => {
    const sections = [{ heading: "Justification", text: "It is clearer." }];
    await ok(await call("/api/proposal/1/edit", { set: SET, expectedRev: 1, title: "Uno", sections, changes: await changes("Uno.") }, PAT));
    await ok(await hold());
  });

  it("refuses one when the wording changes between the check and the save", async () => {
    let raced = false;
    const db = afterRead(CHECKED, async () => {
      if (!raced) ((raced = true), await edit());
    });
    expect(await refused(await hold({}, CHAIR, deps({ db })))).toEqual([409, "stale-revision"]);
    expect(await holds()).toBe(0);
  });

  it("asks for a revision number and nothing else", async () => {
    for (const expectedRev of [0, -1, 1.5, "1", null]) expect((await hold({ expectedRev })).status, String(expectedRev)).toBe(400);
    expect(await holds()).toBe(0);
  });

  it("refuses a chair whose role went while the form was open, before it says anything of the wording", async () => {
    await edit();
    await t.db
      .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
      .bind(await fingerprint(CHAIR, KEY))
      .run();
    expect(await refused(await hold())).toEqual([403, "forbidden"]);
  });

  it("keeps both of two chairs' holds, the later one standing", async () => {
    await ok(await hold());
    await ok(await hold({ to: "2027-01-12" }, SECOND_CHAIR));
    expect(await holds()).toBe(2);
  });
});

describe("the day a hold is put off to", () => {
  it("is later than the day it is recorded", async () => {
    expect((await hold({ to: "2026-11-17", date: "2026-11-17" })).status).toBe(400);
    expect((await hold({ to: "2026-11-16", date: "2026-11-17" })).status).toBe(400);
    expect(await holds()).toBe(0);
    await ok(await hold({ to: "2026-11-18", date: "2026-11-17" }));
  });
});
