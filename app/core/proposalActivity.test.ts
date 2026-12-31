import type { SetSnapshot, SnapProposal } from "./snapshot";
import { expect, test, vi } from "vitest";
import {
  changesSince,
  activityOwner,
  forgetPrivateActivity,
  markActivity,
  markIdeaMention,
  markIdeasRead,
  markOwnActivity,
  markSet,
  markVisit,
  readActivity,
  readIdeaMentions,
  readNewest,
  readSetMarks,
  unseenComments,
  unseenItems,
  updatedSince,
  type Seen,
} from "./proposalActivity";
import { keptAtSignOut } from "./activityKeys";
import { session } from "./session";
import { snapshot } from "./state";

test("Updated marks a proposal whose revision, status or comment count changed since this browser opened it, and opening clears it", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  try {
    const p = {
      number: 4,
      revision: 2,
      status: "proposed",
      comments: [] as { by: string; createdAt: string; body: string; withdrawnAt?: string }[],
    };
    const seen = () => readActivity("me", "set", 4);
    expect(updatedSince(seen(), p)).toBe(false); // never opened: no mark
    markVisit("me", "set", p);
    expect([...store.keys()]).toEqual(["librecanon:activity:me:set:4"]);
    expect(updatedSince(seen(), p)).toBe(false);
    expect(updatedSince(seen(), { ...p, revision: 3 })).toBe(true);
    expect(updatedSince(seen(), { ...p, status: "adopted" })).toBe(true);
    const commented = { ...p, comments: [{ by: "A", createdAt: "x", body: "y" }] };
    expect(updatedSince(seen(), commented)).toBe(true);
    markVisit("me", "set", commented);
    expect(updatedSince(seen(), commented)).toBe(false);
    // Withdrawing a comment keeps the count but is still news.
    expect(updatedSince(seen(), { ...p, comments: [{ ...commented.comments[0]!, withdrawnAt: "z" }] })).toBe(true);
    markVisit(undefined, "set", p); // no account: nothing stored
    expect(store.size).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("your own comment, withdrawal or new wording never marks Updated; someone else's change still does (B20)", async () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  const before = session.get();
  session.set({ name: "Reader", admin: false, roles: { set: "member" }, activityOwner: "me" });
  try {
    const p = { number: 7, revision: 1, status: "discussing", comments: [] as { id: number; withdrawnAt?: string }[] };
    const updated = (now: typeof p) => updatedSince(readActivity("me", "set", 7), now as never);
    markVisit("me", "set", p as never);
    markActivity("me", "set", 7, "comments", [], true);
    const mine = { ...p, comments: [{ id: 1 }] };
    await markOwnActivity("set", 7, "comments", 1);
    await markOwnActivity("set", 7, "comments", 1); // a second tab's resend is answered with the same id and writes nothing
    expect(updated(mine)).toBe(false);
    const revised = { ...mine, revision: 2 };
    await markOwnActivity("set", 7, "wording", 2);
    expect(updated(revised)).toBe(false);
    const withdrawn = { ...revised, comments: [{ id: 1, withdrawnAt: "x" }] };
    await markOwnActivity("set", 7, "withdrawn", 1);
    expect(updated(withdrawn)).toBe(false);
    // A reply reads the comment it answers, and no other; without a count of its own.
    await markOwnActivity("set", 7, "comments", 9, 8);
    expect(unseenItems([1, 8, 9, 10], readActivity("me", "set", 7).comments)).toEqual([10]);
    expect(readActivity("me", "set", 7).visit?.[2]).toBe(2);
    // The reader's own status record moves the status they had seen.
    await markOwnActivity("set", 7, "status", "recommended", "discussing");
    const replied = { ...withdrawn, comments: [...withdrawn.comments, { id: 9 }] };
    const decided = { ...replied, status: "recommended" };
    expect(updated(decided)).toBe(false);
    // One recorded over a status the reader never saw is still news.
    await markOwnActivity("set", 7, "status", "discussing", "rejected");
    expect(updated({ ...decided, status: "discussing" })).toBe(true);
    // Someone else's revision 3 under the reader's 4 is still news.
    await markOwnActivity("set", 7, "wording", 4);
    expect(updated({ ...replied, status: "recommended", revision: 4 })).toBe(true);
  } finally {
    session.set(before);
    vi.unstubAllGlobals();
  }
});

test("a resend after a lost answer counts the reader's comment and withdrawal once", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  const before = session.get();
  session.set({ name: "Reader", admin: false, roles: { set: "member" }, activityOwner: "me" });
  try {
    const p = { number: 7, revision: 1, status: "discussing", comments: [{ id: 1, withdrawnAt: "x" }] as object[] };
    // The answer was lost, a later read brought the comment in, and the open page counted it before the person sent again.
    snapshot.set({ sets: [{ id: "set", proposals: [p] }] } as never);
    markVisit("me", "set", p as never);
    await markOwnActivity("set", 7, "comments", 1);
    await markOwnActivity("set", 7, "withdrawn", 1);
    expect(updatedSince(readActivity("me", "set", 7), p as never)).toBe(false);
    // Held by the read but not yet counted by a visit (sent again from Text): it still counts, once.
    const more = { ...p, comments: [...p.comments, { id: 2 }] };
    snapshot.set({ sets: [{ id: "set", proposals: [more] }] } as never);
    await markOwnActivity("set", 7, "comments", 2);
    expect(updatedSince(readActivity("me", "set", 7), more as never)).toBe(false);
    // Another person's comment arrives after the reader's own was counted: sending again does not mark theirs seen.
    const another = { ...p, comments: [...more.comments, { id: 3 }] };
    snapshot.set({ sets: [{ id: "set", proposals: [another] }] } as never);
    await markOwnActivity("set", 7, "comments", 2);
    await markOwnActivity("set", 7, "withdrawn", 1);
    expect(updatedSince(readActivity("me", "set", 7), another as never)).toBe(true);
  } finally {
    snapshot.set(null);
    session.set(before);
    vi.unstubAllGlobals();
  }
});

test("a first visit shows totals and independent reads preserve newer arrivals", () => {
  expect(unseenItems([10, 11, 12], undefined)).toEqual([]);
  expect(unseenItems([10, 11, 12], [10])).toEqual([11, 12]);
  expect(unseenItems([10, 11, 12, 13], [10, 11, 12])).toEqual([13]);
  expect(unseenItems(["suggestion"], [])).toEqual(["suggestion"]);
});

test("a failed identity lookup can be retried in the same session", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ email: "reader@example.org" }));
  vi.stubGlobal("fetch", request);
  try {
    const session = { name: "Reader", admin: false, roles: { set: "member" } };
    expect(await activityOwner(session)).toBeUndefined();
    expect(await activityOwner(session)).toMatch(/^[0-9a-f]{64}$/);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("an idea mention is remembered at its newest, and forgotten with the private activity it belongs to", async () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
  try {
    markIdeaMention("me", "set", "a", "2026-12-02");
    markIdeaMention("me", "set", "a", "2026-12-01");
    markIdeaMention("me", "set", "b", "2026-12-03");
    markIdeaMention(undefined, "set", "c", "2026-12-03");
    expect(readIdeaMentions("me", "set")).toEqual({ a: "2026-12-02", b: "2026-12-03" });
    const who = { name: "Me", admin: false, roles: {}, activityOwner: "me" };
    markIdeasRead("me", "set", "bylaws", "2026-12-03", "a");
    await forgetPrivateActivity(who, "set", () => true, "a");
    expect(readIdeaMentions("me", "set")).toEqual({ b: "2026-12-03" });
    await forgetPrivateActivity(who, "set", () => true);
    expect(store.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a refused read drops the marks that say what this account wrote there", async () => {
  const store = new Map<string, string>([
    ["librecanon:activity:me:set:1", JSON.stringify({ suggestions: ["s"], left: ["s1"], mentions: [2] })],
    ["librecanon:activity:me:set:2", JSON.stringify({ left: ["filed"] })],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
  try {
    const who = { name: "Me", admin: false, roles: {}, activityOwner: "me" };
    await forgetPrivateActivity(who, "set", () => true);
    expect([...store.values()].map((v) => JSON.parse(v))).toEqual([{ mentions: [2] }, {}]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("what changed since the last visit is named in a fixed order, and nothing on a first visit", () => {
  const set = {
    config: {
      statuses: [
        { id: "open", label: "Open" },
        { id: "rec", label: "Recommended", decided: true },
        { id: "wait", label: "Waiting" },
      ],
    },
  } as unknown as SetSnapshot;
  const p = { revision: 2, status: "rec", comments: [{}, { withdrawnAt: "x" }] } as unknown as SnapProposal;
  const visit: Seen["visit"] = [1, "open", 1, 0];
  expect(changesSince(set, {}, p)).toEqual([]);
  expect(changesSince(set, { visit }, p)).toEqual(["recommended", "wording changed", "1 new comment", "comment withdrawn"]);
  expect(changesSince(set, { visit: [2, "open", 2, 1] }, { ...p, status: "wait" })).toEqual(["status changed to waiting"]);
  expect(changesSince(set, { visit }, p, { wording: 2, comments: "1 new comment" })).toEqual(["recommended", "comment withdrawn"]);
});

test("only a revision that changed the wording says so; an update, a title and the reasons are named as what they are", () => {
  const set = { config: { statuses: [{ id: "open", label: "Open" }] } } as unknown as SetSnapshot;
  const said = (more: object) =>
    changesSince(set, { visit: [2, "open", 0, 0] }, {
      revision: 3,
      status: "open",
      comments: [],
      wordingRevision: 1,
      ...more,
    } as unknown as SnapProposal);
  expect(said({ wordingRevision: 3 })).toEqual(["wording changed"]);
  expect(said({ restatedAt: "2026-12-12" })).toEqual(["restated on the new text"]);
  expect(said({ revisedAt: "2026-12-13", restatedAt: "2026-12-12" })).toEqual(["reasons changed"]);
  expect(said({ wordingFrom: 2 })).toEqual(["title or competing versions changed"]);
});

test("the marks of a set share one value, read as before while only the first is kept", () => {
  const store = new Map<string, string>([["librecanon:activity:me:set:newest", "9"]]);
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  try {
    expect([readNewest("me", "set"), readNewest("me", "other"), readNewest(undefined, "set")]).toEqual([9, undefined, undefined]);
    expect(readSetMarks("me", "set")).toEqual({ newest: 9 });
    markSet("me", "set", { role: "member", closed: 0 });
    expect(readSetMarks("me", "set")).toEqual({ newest: 9, role: "member", closed: 0 });
    markSet("me", "new", { newest: 3 });
    expect(store.get("librecanon:activity:me:new:newest")).toBe("3");
    expect(keptAtSignOut("librecanon:activity:me:set:newest", store.get("librecanon:activity:me:set:newest")!)).toContain("member");
    store.set("librecanon:activity:me:set:newest", "not a mark");
    expect(readSetMarks("me", "set")).toEqual({});
  } finally {
    vi.unstubAllGlobals();
  }
});

test("nobody is the public until the first session answer is in", async () => {
  vi.resetModules();
  const fresh = await import("./proposalActivity");
  const { ensureWorkerSession, loadSession, session: current } = await import("./session");
  let owner: string | undefined;
  const asked = fresh.activityOwner(null).then((o) => (owner = o));
  let answer!: (response: Response) => void;
  const loading = loadSession((() => new Promise<Response>((resolve) => (answer = resolve))) as typeof fetch);
  await new Promise((resolve) => setTimeout(resolve));
  expect(owner).toBeUndefined();
  answer(new Response("{}", { status: 401 }));
  await loading;
  await asked;
  expect(owner).toBe("public");
  expect(current.get()).toBeNull();
  // Later lapses answer at once: the first answer is in.
  await ensureWorkerSession((async () => new Response("{}", { status: 401 })) as typeof fetch, () => {});
  expect(await fresh.activityOwner(null)).toBe("public");
});

test("signing out before the first session answer still settles who is reading", async () => {
  vi.resetModules();
  const fresh = await import("./proposalActivity");
  const { clearBrowserSession } = await import("./session");
  const asked = fresh.activityOwner(null);
  clearBrowserSession(null);
  expect(await asked).toBe("public");
});

test("a person's own comment written elsewhere is never news to them", () => {
  const before = session.get();
  session.set({ name: "Reader", admin: false, roles: {}, activityOwner: "me" });
  try {
    const p = { revision: 1, status: "discussing", comments: [{ id: 1, by: "Other" }] as SnapProposal["comments"] };
    const seen = { visit: [1, "discussing", 1, 0] as [number, string, number, number], counted: [[1], []] as [number[], number[]] };
    const own = { ...p, comments: [...p.comments, { id: 2, by: "Reader", withdrawnAt: "x" }] as SnapProposal["comments"] };
    expect(updatedSince(seen, own)).toBe(false);
    expect(unseenComments(own.comments, [1])).toEqual([]);
    const others = { ...own, comments: [...own.comments, { id: 3, by: "Other" }] as SnapProposal["comments"] };
    expect(updatedSince(seen, others)).toBe(true);
    expect(unseenComments(others.comments, [1])).toEqual([3]);
  } finally {
    session.set(before);
  }
});
