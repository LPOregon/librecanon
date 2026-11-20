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

describe("write recovery", () => {
  const snap = (revision: number) => ({ revision }) as unknown as Snapshot;
  it("is cleared by an accepted snapshot read and by nothing else", async () => {
    const { refreshSnapshot, writeRecovery, getCommentForm, patchCommentForm, commentRev } = await import("./state");
    patchCommentForm("lpo", 1, { mode: "uncertain", refreshPending: true });
    patchCommentForm("lpo", 2, { mode: "sending" });
    writeRecovery.set("uncertain");
    await expect(refreshSnapshot(async () => { throw new Error("down"); })).rejects.toThrow("down");
    expect(writeRecovery.get()).toBe("uncertain");
    const rev = commentRev.get();
    await refreshSnapshot(async () => snap(1));
    expect(writeRecovery.get()).toBeNull();
    expect(getCommentForm("lpo", 1)).toMatchObject({ mode: "idle", refreshPending: false });
    expect(getCommentForm("lpo", 2).mode).toBe("sending");
    expect(commentRev.get()).toBe(rev + 1);
    await refreshSnapshot(async () => snap(1));
    expect(commentRev.get()).toBe(rev + 1); // nothing changed: no bump
  });
  it("is not cleared by a stale read, a write in flight, or a recovery that changed while the read was out", async () => {
    const { refreshSnapshot, writeRecovery } = await import("./state");
    await refreshSnapshot(async () => snap(5));
    writeRecovery.set("uncertain");
    await refreshSnapshot(async () => snap(4));
    expect(writeRecovery.get()).toBe("uncertain");
    writeRecovery.set("pending");
    await refreshSnapshot(async () => snap(6));
    expect(writeRecovery.get()).toBe("pending");
    writeRecovery.set(null);
    await refreshSnapshot(async () => { writeRecovery.set("uncertain"); return snap(7); });
    expect(writeRecovery.get()).toBe("uncertain");
  });
  it("clears a refresh recovery, but not one a write set again while the read was out, nor a pending one that ends mid-read", async () => {
    const { refreshSnapshot, writeRecovery } = await import("./state");
    writeRecovery.set("refresh");
    await refreshSnapshot(async () => snap(1));
    expect(writeRecovery.get()).toBeNull();
    writeRecovery.set("pending");
    await refreshSnapshot(async () => { writeRecovery.set(null); return snap(2); });
    expect(writeRecovery.get()).toBeNull(); // the write itself ended it; the read never cleared anything
    writeRecovery.set("refresh");
    await refreshSnapshot(async () => { writeRecovery.set("uncertain"); return snap(3); });
    expect(writeRecovery.get()).toBe("uncertain");
  });
});

describe("route-owned, ruleset-scoped selection", () => {
  const stubWindow = () => {
    const calls: string[] = [];
    const location = { hash: "#/" };
    vi.stubGlobal("window", {
      location,
      addEventListener: vi.fn(),
      history: {
        pushState: (_s: unknown, _t: string, url: string) => { calls.push(`push ${url}`); location.hash = url; },
        replaceState: (_s: unknown, _t: string, url: string) => { calls.push(`replace ${url}`); location.hash = url; },
      },
    });
    return calls;
  };
  const sel = (...ids: string[]) => ({ ids, blanks: {} });

  it("navigate updates the URL and the route together, with the chosen history mode", async () => {
    const calls = stubWindow();
    const { navigate, route } = await import("./state");
    navigate({ kind: "set", set: "lpo", sel: sel("2") }, "replace");
    navigate({ kind: "combine", set: "lpo", sel: sel("2", "3") });
    expect(calls).toEqual(["replace #/lpo?sel=2", "push #/lpo/combine?sel=2,3"]);
    expect(route.get()).toEqual({ kind: "combine", set: "lpo", sel: sel("2", "3") });
  });

  it("navigating to the route already in the URL writes no history entry, even when the browser encoded `>`", async () => {
    const calls = stubWindow();
    const { navigate } = await import("./state");
    window.location.hash = "#/lpo?sel=2,3&order=2%3E3";
    navigate({ kind: "set", set: "lpo", sel: { ids: ["2", "3"], order: ["2", "3"], blanks: {} } }, "replace");
    expect(calls).toEqual([]);
  });

  it("a late replace from a screen already left does not overwrite the new URL", async () => {
    const calls = stubWindow();
    const { navigate, route } = await import("./state");
    navigate({ kind: "set", set: "lpo", sel: sel("2") });
    navigate({ kind: "proposal", set: "lpo", id: "2" });
    navigate({ kind: "set", set: "lpo", sel: sel() }, "replace"); // the list's effect, too late
    expect(calls).toEqual(["push #/lpo?sel=2", "push #/lpo/p/2"]);
    expect(route.get()).toEqual({ kind: "proposal", set: "lpo", id: "2" });
  });

  it("remembers a selection per set, so proposal #2 in two rulesets never mixes", async () => {
    stubWindow();
    const { navigate, remembered } = await import("./state");
    navigate({ kind: "set", set: "lpo", sel: sel("2") }, "replace");
    navigate({ kind: "set", set: "lp-national", sel: sel("2", "4") });
    expect(remembered.get()).toEqual({ lpo: sel("2"), "lp-national": sel("2", "4") });
  });

  it("an empty link after a populated one clears that set's selection; other routes leave it alone", async () => {
    stubWindow();
    const { navigate, remembered } = await import("./state");
    navigate({ kind: "set", set: "lpo", sel: sel("2") }, "replace");
    navigate({ kind: "text", set: "lpo" });
    expect(remembered.get().lpo).toEqual(sel("2"));
    navigate({ kind: "set", set: "lpo", sel: sel() });
    expect(remembered.get().lpo).toEqual(sel());
  });

  it("a hashchange (shared link, Back, Forward) is accepted as the route's selection", async () => {
    stubWindow();
    const state = await import("./state");
    const handlers: Array<() => void> = [];
    (window.addEventListener as ReturnType<typeof vi.fn>).mockImplementation((_n: string, h: () => void) => handlers.push(h));
    loadSnapshot.mockResolvedValue(fixture(1, "a"));
    await state.init();
    window.location.hash = "#/lpo/combine?sel=2,3&order=2>3";
    handlers[0]!();
    expect(state.remembered.get().lpo).toEqual({ ids: ["2", "3"], order: ["2", "3"], blanks: {} });
    window.location.hash = "#/lpo";
    handlers[0]!();
    expect(state.remembered.get().lpo).toEqual(sel());
  });
});
