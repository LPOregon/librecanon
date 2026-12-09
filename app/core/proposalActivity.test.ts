import { expect, test, vi } from "vitest";
import { activityOwner, unseenItems } from "./proposalActivity";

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
