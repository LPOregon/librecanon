// What an open page does when the session or the list changes under it (SPEC §8 Sign-in, §9 Access): the once-a-minute check and the
// retry of a refused record, against a stand-in for the Worker's answers.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SNAPSHOT_FORMAT_V } from "./snapshot";

const [ANN, BEN] = ["a".repeat(64), "b".repeat(64)];
type Who = { name: string; role?: string; owner: string } | "unlisted" | "signed-out" | "offline" | "busy";
let who: Who;
let visibility: "public" | "private";
let revision: number;
let asked: string[];

const json = (body: unknown, status = 200) => Response.json(body, { status });
const answer = (path: string): Response => {
  if (who === "offline") throw new TypeError("offline");
  if (who === "busy") return json({ error: "unavailable" }, 503);
  if (path === "/api/snapshot")
    return visibility !== "private" || typeof who === "object"
      ? json({ v: SNAPSHOT_FORMAT_V, revision, visibility, sets: [] })
      : json({ error: "refused" }, who === "unlisted" ? 403 : 401);
  if (who === "signed-out") return json({ error: "missing" }, 401);
  if (path === "/api/whoami") return json({ email: "ann@example.org" });
  if (who === "unlisted") return json({ error: "not-on-list", activityOwner: ANN }, 403);
  return json({ name: who.name, admin: false, roles: who.role ? { set: who.role } : {}, activityOwner: who.owner });
};

const ann = (role?: string): Who => ({ name: "Ann", owner: ANN, ...(role && { role }) });
/** A page opened by Ann as a member, with the record read. */
async function open(audience: "public" | "private") {
  visibility = audience;
  who = ann("member");
  const state = await import("./state");
  const session = await import("./session");
  await state.refreshSnapshot();
  await session.loadSession();
  asked = [];
  const view = () =>
    session.shellView({
      held: state.snapshot.get() !== null,
      failed: false,
      refused: state.accessRefused.get(),
      asked: session.refusalAsked.get(),
      unlisted: session.notOnList.get(),
      address: session.notOnListAddress.get(),
    });
  /** The address of somebody off the list arrives after the answer that says so. */
  const settle = () => new Promise((done) => setTimeout(done));
  const check = () => session.checkOpenPage().then(settle);
  const retry = (first?: boolean) => session.tryRecord(first).then(settle);
  return { state, session, view, check, retry };
}

beforeEach(() => {
  vi.resetModules();
  revision = 1;
  asked = [];
  vi.stubGlobal("fetch", async (path: string) => {
    asked.push(path);
    return answer(path);
  });
});
afterEach(() => vi.unstubAllGlobals());

it("takes on a changed role and keeps the record", async () => {
  const { session, view, check } = await open("private");
  who = ann("alternate");
  await check();
  expect([session.session.get()?.roles, view()]).toEqual([{ set: "alternate" }, "record"]);
  expect(asked).toEqual(["/api/session"]);
});

it("keeps a person taken off the set but still on the site signed in, with no role", async () => {
  const { session, view, check } = await open("private");
  who = ann();
  await check();
  expect([session.session.get()?.name, session.session.get()?.roles, view()]).toEqual(["Ann", {}, "record"]);
});

it("names the address of a person taken off a private site, on one screen, and drops the record", async () => {
  const { state, session, view, check } = await open("private");
  who = "unlisted";
  await check();
  expect([state.snapshot.get(), session.notOnListAddress.get(), view()]).toEqual([null, "ann@example.org", "not-listed"]);
});

it("leaves a person taken off an open site reading as a visitor", async () => {
  const { state, session, view, check } = await open("public");
  who = "unlisted";
  await check();
  expect([state.snapshot.get()?.visibility, session.session.get(), session.notOnListAddress.get(), view()]).toEqual([
    "public",
    null,
    "ann@example.org",
    "record",
  ]);
});

it("shows the record again once the person is back on the list", async () => {
  const { session, view, check, retry } = await open("private");
  who = "unlisted";
  await check();
  await retry();
  expect(view()).toBe("not-listed");
  who = ann("member");
  await retry();
  expect([session.session.get()?.roles, session.notOnListAddress.get(), view()]).toEqual([{ set: "member" }, undefined, "record"]);
});

it("asks who is signed in before it says why a refused record is gone, so a person off the list sees one screen", async () => {
  const { state, view, retry } = await open("private");
  who = "unlisted";
  await state.readPassively();
  expect(view()).toBe("loading");
  await retry(true);
  expect(view()).toBe("not-listed");
});

it("reads the record again at once when the refusal is already over", async () => {
  const { state, view, retry } = await open("private");
  who = "unlisted";
  await state.readPassively();
  who = ann("member");
  await retry(true);
  expect(view()).toBe("record");
});

it.each(["private", "public"] as const)("after a sign-out in another tab a %s record is read as nobody", async (audience) => {
  const { state, session, view, retry } = await open(audience);
  session.clearBrowserSession(null);
  who = "signed-out";
  asked = [];
  await retry();
  expect([session.session.get(), asked, view()]).toEqual([null, ["/api/snapshot"], audience === "public" ? "record" : "cannot-read"]);
  expect(state.snapshot.get() === null).toBe(audience === "private");
});

it("another person signed in in another tab gets their own name and none of the first one's state", async () => {
  const { state, session, view, check, retry } = await open("private");
  state.patchListView("set", { query: "notice" });
  who = { name: "Ben", role: "member", owner: BEN };
  await check();
  await retry(true);
  expect([session.session.get()?.name, state.listViews.get(), view()]).toEqual(["Ben", {}, "record"]);
});

it.each([
  ["private", "cannot-read"],
  ["public", "record"],
] as const)("when the sign-in has run out a %s site shows %s", async (audience, shown) => {
  const { session, view, check, retry } = await open(audience);
  who = "signed-out";
  await check();
  await retry(true);
  expect([session.session.get(), view()]).toEqual([null, shown]);
});

it.each(["offline", "busy"] as const)("changes nothing while the site gives no answer (%s)", async (none) => {
  const { session, view, check, retry } = await open("private");
  who = none;
  await check();
  expect([session.session.get()?.name, view()]).toEqual(["Ann", "record"]);
  // The person off the list keeps their own screen too.
  who = "unlisted";
  await check();
  who = none;
  await retry();
  expect([session.notOnListAddress.get(), view()]).toEqual(["ann@example.org", "not-listed"]);
});

it("a private site opened shows the record to a person off the list; an open one closed takes it from them", async () => {
  const { state, view, check, retry } = await open("private");
  who = "unlisted";
  await check();
  visibility = "public";
  revision++;
  await retry();
  expect(view()).toBe("record");
  visibility = "private";
  revision++;
  await state.readPassively();
  expect(view()).toBe("not-listed");
});

it("asks for the address once, and again only while it is not known", async () => {
  const { check } = await open("public");
  who = "unlisted";
  await check();
  await check();
  expect(asked.filter((path) => path === "/api/whoami")).toHaveLength(1);
});

it("says loading until the record or a reason is known, and a failed read is not a refusal", async () => {
  const { shellView } = await import("./session");
  const none = { held: false, failed: false, refused: false, asked: false, unlisted: false, address: undefined };
  expect(shellView(none)).toBe("loading");
  expect(shellView({ ...none, failed: true })).toBe("failed");
  expect(shellView({ ...none, failed: true, unlisted: true })).toBe("loading");
  expect(shellView({ ...none, failed: true, unlisted: true, address: null })).toBe("not-listed");
  expect(shellView({ ...none, held: true, failed: true })).toBe("record");
});
