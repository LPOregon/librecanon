import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "./snapshot";

const { loadSnapshot } = vi.hoisted(() => ({ loadSnapshot: vi.fn() }));
vi.mock("./snapshot", () => ({ loadSnapshot }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

function fixture(revision: number, id = "set"): Snapshot {
  return {
    v: 2, revision, generatedAt: "2026-01-01T00:00:00Z", visibility: "private",
    minorityReport: { allowed: false, minSigners: 0 }, easterEggs: false,
    sets: [{ id, config: { v: 2, id, name: id, short: id, cycle: "2026", statuses: [], template: [], documents: [] }, documents: [], proposals: [], editions: [] }],
  };
}

beforeEach(() => {
  vi.resetModules();
  loadSnapshot.mockReset();
  vi.stubGlobal("window", { location: { hash: "#/" }, addEventListener: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

describe("snapshot reads", () => {
  it("accepts increasing revisions as reads finish", async () => {
    const { refreshSnapshot, snapshot } = await import("./state");
    const first = deferred<Snapshot>();
    const second = deferred<Snapshot>();
    const eleven = fixture(11);
    const twelve = fixture(12);
    const a = refreshSnapshot(() => first.promise);
    const b = refreshSnapshot(() => second.promise);
    first.resolve(eleven);
    expect(await a).toBe(eleven);
    expect(snapshot.get()).toBe(eleven);
    second.resolve(twelve);
    expect(await b).toBe(twelve);
    expect(snapshot.get()).toBe(twelve);
  });

  it("never publishes a late older revision and returns the accepted snapshot", async () => {
    const { refreshSnapshot, snapshot } = await import("./state");
    const first = deferred<Snapshot>();
    const second = deferred<Snapshot>();
    const eleven = fixture(11);
    const twelve = fixture(12);
    const published: Array<Snapshot | null> = [];
    const unsubscribe = snapshot.subscribe((value) => published.push(value));
    const a = refreshSnapshot(() => first.promise);
    const b = refreshSnapshot(() => second.promise);
    second.resolve(twelve);
    expect(await b).toBe(twelve);
    first.resolve(eleven);
    expect(await a).toBe(twelve);
    expect(snapshot.get()).toBe(twelve);
    expect(published).not.toContain(eleven);
    unsubscribe();
  });

  it("accepts a distinct snapshot with the same revision", async () => {
    const { refreshSnapshot, snapshot } = await import("./state");
    const first = fixture(12, "first");
    const second = fixture(12, "second");
    await refreshSnapshot(async () => first);
    expect(await refreshSnapshot(async () => second)).toBe(second);
    expect(snapshot.get()).toBe(second);
  });

  it("uses the accepted snapshot for a late startup redirect", async () => {
    const { init, refreshSnapshot, snapshot } = await import("./state");
    const startup = deferred<Snapshot>();
    loadSnapshot.mockReturnValue(startup.promise);
    const pending = init();
    const current = fixture(12, "current");
    await refreshSnapshot(async () => current);
    startup.resolve(fixture(11, "old"));
    await pending;
    expect(snapshot.get()).toBe(current);
    expect(window.location.hash).toBe("#/current");
  });

  it("redirects using the latest snapshot when another read finishes before startup navigation", async () => {
    const { init, refreshSnapshot, snapshot } = await import("./state");
    const startup = deferred<Snapshot>();
    const refresh = deferred<Snapshot>();
    loadSnapshot.mockReturnValue(startup.promise);
    const pending = init();
    const other = refreshSnapshot(() => refresh.promise);
    startup.resolve(fixture(11, "old"));
    const current = fixture(12, "current");
    refresh.resolve(current);
    await Promise.all([pending, other]);
    expect(snapshot.get()).toBe(current);
    expect(window.location.hash).toBe("#/current");
  });

  it("preserves an explicit startup route", async () => {
    window.location.hash = "#/chosen";
    const { init } = await import("./state");
    loadSnapshot.mockResolvedValue(fixture(12));
    await init();
    expect(window.location.hash).toBe("#/chosen");
  });

  it("propagates refresh failures and retains the accepted snapshot", async () => {
    const { refreshSnapshot, snapshot } = await import("./state");
    const accepted = fixture(12);
    await refreshSnapshot(async () => accepted);
    const error = new Error("read failed");
    await expect(refreshSnapshot(async () => { throw error; })).rejects.toBe(error);
    expect(snapshot.get()).toBe(accepted);
  });

  it("propagates startup failures without changing snapshot or hash", async () => {
    const { init, snapshot } = await import("./state");
    const error = new Error("startup failed");
    loadSnapshot.mockRejectedValue(error);
    await expect(init()).rejects.toBe(error);
    expect(snapshot.get()).toBeNull();
    expect(window.location.hash).toBe("#/");
  });
});
