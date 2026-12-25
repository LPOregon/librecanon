import { expect, test, vi } from "vitest";
import {
  activityOwner,
  forgetPrivateActivity,
  markIdeaMention,
  markVisit,
  readActivity,
  readIdeaMentions,
  unseenItems,
  updatedSince,
} from "./proposalActivity";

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
    await forgetPrivateActivity(who, "set", () => true, "a");
    expect(readIdeaMentions("me", "set")).toEqual({ b: "2026-12-03" });
    await forgetPrivateActivity(who, "set", () => true);
    expect(store.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
