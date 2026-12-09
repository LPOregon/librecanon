// The sign-in list's operational row (SPEC §10): the lease that serializes Access policy edits and the out-of-step marker. Real local D1.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { acquireLease, clearDrift, LEASE_MS, markDrift, readDrift, releaseLease, withLease } from "./signInState";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());

const T0 = "2026-11-29T00:00:00Z";
const later = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();
const row = () => t.db.prepare("SELECT * FROM sign_in_state").first<Record<string, unknown>>();

describe("the lease", () => {
  it("refuses a second holder while it runs", async () => {
    expect(await acquireLease(t.db, "a", T0)).toBe(true);
    expect(await acquireLease(t.db, "b", T0)).toBe(false);
    expect(await acquireLease(t.db, "a", T0)).toBe(false); // not re-entrant either
  });

  it("is taken once it has expired", async () => {
    await acquireLease(t.db, "a", T0);
    expect(LEASE_MS).toBe(60_000);
    expect(await acquireLease(t.db, "b", later(LEASE_MS))).toBe(true);
    expect((await row())?.["lease_holder"]).toBe("b");
  });

  it("is timed from when it is taken, not from the start of the request", async () => {
    const times = [later(5_000), later(5_000)];
    expect(
      await withLease(
        t.db,
        () => times.shift()!,
        async () => (await row())?.["lease_until"],
      ),
    ).toBe(later(5_000 + LEASE_MS));
  });

  it("compares whole instants, with or without milliseconds", async () => {
    await acquireLease(t.db, "a", T0);
    expect(await acquireLease(t.db, "b", "2026-11-29T00:00:59.999Z")).toBe(false);
    expect(await acquireLease(t.db, "b", "2026-11-29T00:01:00Z")).toBe(true);
  });

  it("is released by its holder only", async () => {
    await acquireLease(t.db, "a", T0);
    await releaseLease(t.db, "b");
    expect(await acquireLease(t.db, "b", T0)).toBe(false);
    await releaseLease(t.db, "a");
    expect(await acquireLease(t.db, "b", T0)).toBe(true);
  });
});

describe("the out-of-step marker", () => {
  it("is null on a fresh table", async () => {
    expect(await readDrift(t.db)).toBeNull();
  });

  it("keeps the first since and takes the latest step", async () => {
    await markDrift(t.db, "tidy", T0);
    await markDrift(t.db, "missing", later(5000));
    expect(await readDrift(t.db)).toEqual({ since: new Date(T0).toISOString(), step: "missing" });
  });

  it("is cleared without touching the lease", async () => {
    await acquireLease(t.db, "a", T0);
    await markDrift(t.db, "remove", T0);
    await clearDrift(t.db);
    expect(await readDrift(t.db)).toBeNull();
    expect(await acquireLease(t.db, "b", T0)).toBe(false);
  });

  it("refuses a step it does not know", async () => {
    await expect(
      t.db.prepare("UPDATE sign_in_state SET drift_step = 'add', drift_since = ? WHERE id = 1").bind(T0).run(),
    ).rejects.toThrow();
  });
});
