import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "./snapshot";

const { loadSnapshot, isWorkerSnapshot } = vi.hoisted(() => ({ loadSnapshot: vi.fn(), isWorkerSnapshot: vi.fn() }));
vi.mock("./snapshot", () => ({ loadSnapshot, isWorkerSnapshot }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function fixture(revision: number, id = "set"): Snapshot {
  return {
    v: 2,
    revision,
    generatedAt: "2026-01-01T00:00:00Z",
    visibility: "private",
    minorityReport: { allowed: false, minSigners: 0 },
    easterEggs: false,
    sets: [
      {
        id,
        config: { v: 2, id, name: id, short: id, cycle: "2026", statuses: [], template: [], documents: [] },
        documents: [],
        proposals: [],
        editions: [],
      },
    ],
  };
}

/** A window with just enough history: each write sets the entry's state, and a URL if given; `calls` records the URL writes. */
function stubWindow() {
  const calls: string[] = [];
  const location = { hash: "#/" };
  const write = (how: string) => (state: unknown, _t: string, url?: string) => {
    history.state = state;
    if (url !== undefined) {
      calls.push(`${how} ${url}`);
      location.hash = url;
    }
  };
  const history = { state: null as unknown, pushState: write("push"), replaceState: write("replace"), go: vi.fn() };
  vi.stubGlobal("window", { location, history, addEventListener: vi.fn(), scrollTo: vi.fn() });
  return calls;
}

/** Boot the app and return what a browser does after the URL changes: a followed link starts an unmarked entry, Back returns to a marked one. */
/** What a window focus does: every "focus" listener the app added. */
const focus = () =>
  (window.addEventListener as ReturnType<typeof vi.fn>).mock.calls
    .filter(([name]) => name === "focus")
    .forEach(([, handler]) => (handler as () => void)());

async function booted(hash = "#/") {
  stubWindow();
  window.location.hash = hash;
  const handlers: Array<() => void> = [];
  (window.addEventListener as ReturnType<typeof vi.fn>).mockImplementation((n: string, h: () => void) => {
    if (n !== "focus") handlers.push(h); // `go` is a URL change
  });
  loadSnapshot.mockResolvedValue(fixture(1, "a"));
  const state = await import("./state");
  await state.init();
  const go = (to: string, how: "follow" | "back" | { [key: string]: unknown }) => {
    window.location.hash = to;
    (window.history as { state: unknown }).state = typeof how === "object" ? how : how === "back" ? { librecanon: true } : null;
    for (const handler of handlers) handler();
  };
  return { state, go };
}

beforeEach(() => {
  vi.resetModules();
  loadSnapshot.mockReset();
  isWorkerSnapshot.mockReset();
  stubWindow();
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
    expect(window.location.hash).toBe("#/current/text");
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
    expect(window.location.hash).toBe("#/current/text");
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
    await expect(
      refreshSnapshot(async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(snapshot.get()).toBe(accepted);
  });

  it("a refusal with no record held yet still stops an earlier read from showing one", async () => {
    const { refreshSnapshot, snapshot } = await import("./state");
    const { SnapshotRefused } = await import("./snapshotRefused");
    const first = deferred<Snapshot>();
    const early = refreshSnapshot(() => first.promise);
    const refused = new SnapshotRefused(403);
    await expect(
      refreshSnapshot(async () => {
        throw refused;
      }),
    ).rejects.toBe(refused);
    first.resolve(fixture(11));
    await expect(early).rejects.toThrow("access changed");
    expect(snapshot.get()).toBeNull();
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

describe("comment drafts", () => {
  const fakeSession = () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => kept.get(k) ?? null,
      removeItem: (k: string) => void kept.delete(k),
      setItem: (k: string, v: string) => void kept.set(k, v),
    });
    return kept;
  };
  const forgetMemory = (setId: string, n: number) => (getForm(setId, n).body = "");
  let getForm: typeof import("./state").getCommentForm;
  it("returns to the same account's field after a reload, and to nobody else's", async () => {
    fakeSession();
    const { setCommentDraft, restoreCommentDraft, getCommentForm } = await import("./state");
    getForm = getCommentForm;
    setCommentDraft("owner-a", "birthday-party", 7, "Half a thought");
    forgetMemory("birthday-party", 7); // a reload: memory is gone, the tab's session is not
    restoreCommentDraft("owner-b", "birthday-party", 7);
    expect(getForm("birthday-party", 7).body).toBe("");
    restoreCommentDraft("owner-a", "birthday-party", 8);
    expect(getForm("birthday-party", 8).body).toBe("");
    restoreCommentDraft("owner-a", "birthday-party", 7);
    expect(getForm("birthday-party", 7).body).toBe("Half a thought");
  });
  it("is removed once posted, and never overwrites text already in the field", async () => {
    const kept = fakeSession();
    const { setCommentDraft, restoreCommentDraft, getCommentForm } = await import("./state");
    getForm = getCommentForm;
    setCommentDraft("owner-a", "birthday-party", 9, "Posted");
    setCommentDraft("owner-a", "birthday-party", 9, "");
    expect(kept.get("librecanon:comment-drafts")).toBe("{}");
    setCommentDraft("owner-a", "birthday-party", 10, "Stored");
    getForm("birthday-party", 10).body = "Typed since";
    restoreCommentDraft("owner-a", "birthday-party", 10);
    expect(getForm("birthday-party", 10).body).toBe("Typed since");
  });
  it("keeps an unconfirmed send or a reply in memory only", async () => {
    const kept = fakeSession();
    const { setCommentDraft, getCommentForm } = await import("./state");
    setCommentDraft("owner-a", "birthday-party", 11, "Maybe sent");
    setCommentDraft("owner-a", "birthday-party", 11, "Maybe sent", false);
    expect(kept.get("librecanon:comment-drafts")).toBe("{}");
    expect(getCommentForm("birthday-party", 11).body).toBe("Maybe sent");
  });
  it("stores and restores nothing for nobody known, but keeps the open form", async () => {
    const kept = fakeSession();
    const old = JSON.stringify({
      [JSON.stringify(["", "birthday-party", 12])]: "Someone's",
      [JSON.stringify(["", "birthday-party", 12, "quote"])]: "Their quote",
    });
    kept.set("librecanon:comment-drafts", old);
    const { setCommentDraft, setCommentQuote, restoreCommentDraft, getCommentForm } = await import("./state");
    restoreCommentDraft(undefined, "birthday-party", 12);
    expect(getCommentForm("birthday-party", 12)).toMatchObject({ body: "" });
    expect(getCommentForm("birthday-party", 12).quote).toBeUndefined();
    setCommentDraft(undefined, "birthday-party", 13, "Typed");
    setCommentQuote(undefined, "birthday-party", 13, "About this");
    expect(kept.get("librecanon:comment-drafts")).toBe(old);
    expect(getCommentForm("birthday-party", 13)).toMatchObject({ body: "Typed", quote: "About this" });
  });
  it("counts as unsent only where words were typed", async () => {
    const kept = fakeSession();
    const { getCommentForm, hasUnsentComment, setCommentDraft, setCommentQuote } = await import("./state");
    const store = (key: unknown[], text: string) => kept.set("librecanon:comment-drafts", JSON.stringify({ [JSON.stringify(key)]: text }));
    expect(hasUnsentComment()).toBe(false);
    setCommentQuote("owner-a", "birthday-party", 14, "Only quoted");
    setCommentDraft("owner-a", "birthday-party", 14, "  ");
    expect(hasUnsentComment()).toBe(false);
    store(["owner-a", "birthday-party", "text"], JSON.stringify({ body: "" })); // a box opened on adopted text, nothing typed
    expect(hasUnsentComment()).toBe(false);
    store(["owner-a", "birthday-party", "text"], JSON.stringify({ body: "Typed" }));
    expect(hasUnsentComment()).toBe(true);
    store(["owner-a", "birthday-party", 14], "Typed"); // stored before a reload, its form not opened since
    expect(hasUnsentComment()).toBe(true);
    store(["owner-a", "birthday-party", "text"], "damaged");
    expect(hasUnsentComment()).toBe(false);
    kept.clear();
    getCommentForm("birthday-party", 14).body = "A reply"; // never stored
    expect(hasUnsentComment()).toBe(true);
  });
});

describe("write recovery", () => {
  const snap = (revision: number) => ({ revision }) as unknown as Snapshot;
  it("is cleared by an accepted snapshot read and by nothing else", async () => {
    const { refreshSnapshot, writeRecovery, getCommentForm, patchCommentForm, commentRev } = await import("./state");
    patchCommentForm("birthday-party", 1, { mode: "uncertain", refreshPending: true });
    patchCommentForm("birthday-party", 2, { mode: "sending" });
    writeRecovery.set("uncertain");
    await expect(
      refreshSnapshot(async () => {
        throw new Error("down");
      }),
    ).rejects.toThrow("down");
    expect(writeRecovery.get()).toBe("uncertain");
    const rev = commentRev.get();
    await refreshSnapshot(async () => snap(1));
    expect(writeRecovery.get()).toBeNull();
    expect(getCommentForm("birthday-party", 1)).toMatchObject({ mode: "idle", refreshPending: false });
    expect(getCommentForm("birthday-party", 2).mode).toBe("sending");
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
    await refreshSnapshot(async () => {
      writeRecovery.set("uncertain");
      return snap(7);
    });
    expect(writeRecovery.get()).toBe("uncertain");
  });
  it("clears a refresh recovery, but not one a write set again while the read was out, nor a pending one that ends mid-read", async () => {
    const { refreshSnapshot, writeRecovery } = await import("./state");
    writeRecovery.set("refresh");
    await refreshSnapshot(async () => snap(1));
    expect(writeRecovery.get()).toBeNull();
    writeRecovery.set("pending");
    await refreshSnapshot(async () => {
      writeRecovery.set(null);
      return snap(2);
    });
    expect(writeRecovery.get()).toBeNull(); // the write itself ended it; the read never cleared anything
    writeRecovery.set("refresh");
    await refreshSnapshot(async () => {
      writeRecovery.set("uncertain");
      return snap(3);
    });
    expect(writeRecovery.get()).toBe("uncertain");
  });
});

describe("route-owned, ruleset-scoped selection", () => {
  const sel = (...ids: string[]) => ({ ids, blanks: {} });

  it("navigate updates the URL and the route together, with the chosen history mode", async () => {
    const calls = stubWindow();
    const { navigate, route } = await import("./state");
    navigate({ kind: "set", set: "birthday-party", sel: sel("2") }, "replace");
    navigate({ kind: "combine", set: "birthday-party", sel: sel("2", "3") });
    expect(calls).toEqual(["replace #/birthday-party?sel=2", "push #/birthday-party/combine?sel=2,3"]);
    expect(route.get()).toEqual({ kind: "combine", set: "birthday-party", sel: sel("2", "3") });
  });

  it("navigating to the route already in the URL writes no history entry, even when the browser encoded `>`", async () => {
    const calls = stubWindow();
    const { navigate } = await import("./state");
    window.location.hash = "#/birthday-party?sel=2,3&order=2%3E3";
    navigate({ kind: "set", set: "birthday-party", sel: { ids: ["2", "3"], order: ["2", "3"], blanks: {} } }, "replace");
    expect(calls).toEqual([]);
  });

  it("a late replace from a screen already left does not overwrite the new URL", async () => {
    const calls = stubWindow();
    const { navigate, route } = await import("./state");
    navigate({ kind: "set", set: "birthday-party", sel: sel("2") });
    navigate({ kind: "proposal", set: "birthday-party", id: "2" });
    navigate({ kind: "set", set: "birthday-party", sel: sel() }, "replace"); // the list's effect, too late
    expect(calls).toEqual(["push #/birthday-party?sel=2", "push #/birthday-party/p/2"]);
    expect(route.get()).toEqual({ kind: "proposal", set: "birthday-party", id: "2" });
  });

  it("remembers a selection per set, so proposal #2 in two rulesets never mixes", async () => {
    stubWindow();
    const { navigate, remembered } = await import("./state");
    navigate({ kind: "set", set: "birthday-party", sel: sel("2") }, "replace");
    navigate({ kind: "set", set: "lp-national", sel: sel("2", "4") });
    expect(remembered.get()).toEqual({ "birthday-party": sel("2"), "lp-national": sel("2", "4") });
  });

  it("a glance at two proposals together is not remembered for the other tabs", async () => {
    stubWindow();
    const { navigate, remembered } = await import("./state");
    navigate({ kind: "set", set: "birthday-party", sel: sel("2") }, "replace");
    navigate({ kind: "combine", set: "birthday-party", sel: sel("G", "1a"), glance: true });
    expect(remembered.get()["birthday-party"]).toEqual(sel("2"));
  });

  it("an empty link after a populated one clears that set's selection; other routes leave it alone", async () => {
    stubWindow();
    const { navigate, remembered } = await import("./state");
    navigate({ kind: "set", set: "birthday-party", sel: sel("2") }, "replace");
    navigate({ kind: "text", set: "birthday-party" });
    expect(remembered.get()["birthday-party"]).toEqual(sel("2"));
    navigate({ kind: "set", set: "birthday-party", sel: sel("2") });
    navigate({ kind: "set", set: "birthday-party", sel: sel() });
    expect(remembered.get()["birthday-party"]).toEqual(sel());
  });

  it("a hashchange (shared link, Back, Forward) is accepted as the route's selection", async () => {
    stubWindow();
    const state = await import("./state");
    const handlers: Array<() => void> = [];
    (window.addEventListener as ReturnType<typeof vi.fn>).mockImplementation((_n: string, h: () => void) => handlers.push(h));
    loadSnapshot.mockResolvedValue(fixture(1, "a"));
    await state.init();
    window.location.hash = "#/birthday-party/combine?sel=2,3&order=2>3";
    handlers[0]!();
    expect(state.remembered.get()["birthday-party"]).toEqual({ ids: ["2", "3"], order: ["2", "3"], blanks: {} });
    window.location.hash = "#/birthday-party";
    handlers[0]!();
    expect(state.remembered.get()["birthday-party"]).toEqual(sel());
  });
});

describe("passive reads", () => {
  it("a passive read that finishes after a newer foreground read does not regress it", async () => {
    const { readPassively, refreshSnapshot, snapshot } = await import("./state");
    const slow = deferred<Snapshot>();
    const five = fixture(5);
    const seven = fixture(7);
    await refreshSnapshot(async () => five);
    const passive = readPassively(() => slow.promise);
    await refreshSnapshot(async () => seven);
    slow.resolve(fixture(6));
    expect(await passive).toBe("stale");
    expect(snapshot.get()).toBe(seven);
  });

  it("an equal revision in the same scope changes nothing; a newer one is published", async () => {
    const { readPassively, refreshSnapshot, snapshot } = await import("./state");
    const five = fixture(5);
    await refreshSnapshot(async () => five);
    loadSnapshot.mockResolvedValueOnce(fixture(5, "churn"));
    expect(await readPassively()).toBe("same");
    expect(loadSnapshot).toHaveBeenCalledWith(five);
    expect(snapshot.get()).toBe(five);
    const six = fixture(6);
    expect(await readPassively(async () => six)).toBe("updated");
    expect(snapshot.get()).toBe(six);
  });

  it("an equal revision in a different visibility scope is published at once, and reads begun before it are discarded", async () => {
    const { readPassively, refreshSnapshot, snapshot } = await import("./state");
    await refreshSnapshot(async () => fixture(5));
    const old = deferred<Snapshot>();
    const pending = readPassively(() => old.promise);
    const redacted = { ...fixture(5, "redacted"), visibility: "redacted" as const };
    expect(await readPassively(async () => redacted)).toBe("updated");
    old.resolve(fixture(9));
    expect(await pending).toBe("stale");
    expect(snapshot.get()).toBe(redacted);
  });

  it("never touches a pending, uncertain or refresh recovery", async () => {
    const { readPassively, refreshSnapshot, writeRecovery } = await import("./state");
    await refreshSnapshot(async () => fixture(5));
    for (const state of ["pending", "uncertain", "refresh"] as const) {
      writeRecovery.set(state);
      await readPassively(async () => fixture(6 + ["pending", "uncertain", "refresh"].indexOf(state)));
      expect(writeRecovery.get()).toBe(state);
    }
  });

  it("a confirmed refusal removes the shared record, and a read that was already out cannot restore it", async () => {
    const { accessRefused, readPassively, refreshSnapshot, snapshot } = await import("./state");
    const { SnapshotRefused } = await import("./snapshotRefused");
    await refreshSnapshot(async () => fixture(5));
    const late = deferred<Snapshot>();
    const out = readPassively(() => late.promise);
    expect(
      await readPassively(async () => {
        throw new SnapshotRefused(403);
      }),
    ).toBe("refused");
    expect(snapshot.get()).toBeNull();
    expect(accessRefused.get()).toBe(true);
    late.resolve(fixture(9));
    expect(await out).toBe("stale");
    expect(snapshot.get()).toBeNull();
  });

  it("a transient failure keeps the record and is the caller's to retry", async () => {
    const { readPassively, refreshSnapshot, snapshot } = await import("./state");
    const five = fixture(5);
    await refreshSnapshot(async () => five);
    await expect(
      readPassively(async () => {
        throw new TypeError("offline");
      }),
    ).rejects.toThrow("offline");
    expect(snapshot.get()).toBe(five);
  });

  it("a read for a closed editor is not published", async () => {
    const { readPassively, refreshSnapshot, snapshot } = await import("./state");
    const five = fixture(5);
    await refreshSnapshot(async () => five);
    expect(
      await readPassively(
        async () => fixture(6),
        () => false,
      ),
    ).toBe("stale");
    expect(snapshot.get()).toBe(five);
  });
});

describe("foreground and passive reads share one view of who may read", () => {
  it.each(["public", "private"] as const)("reads as nobody after sign-out for a %s instance", async (visibility) => {
    const { accessRefused, forgetRecord, getCommentForm, refreshSnapshot, snapshot } = await import("./state");
    const { SnapshotRefused } = await import("./snapshotRefused");
    await refreshSnapshot(async () => fixture(5));
    getCommentForm("set", 1).body = "Unsent comment";
    const signedOut = { ...fixture(6), visibility };
    loadSnapshot.mockImplementationOnce(async (_held, credentials) => {
      expect(credentials).toBe("omit");
      if (visibility === "private") throw new SnapshotRefused(403);
      return signedOut;
    });
    forgetRecord();
    expect(getCommentForm("set", 1).body).toBe("");
    expect(snapshot.get()).toBeNull();
    if (visibility === "private") {
      await expect(refreshSnapshot()).rejects.toBeInstanceOf(SnapshotRefused);
      expect(accessRefused.get()).toBe(true);
    } else {
      await refreshSnapshot();
      expect(snapshot.get()).toBe(signedOut);
      expect(accessRefused.get()).toBe(false);
    }
  });

  it("forgetting the record forgets the list's searches and the selections made on it", async () => {
    const { forgetRecord, listViews, patchListView, remembered } = await import("./state");
    patchListView("set", { query: "notice" });
    remembered.set({ set: { ids: ["2"], blanks: {} } });
    forgetRecord();
    expect([listViews.get(), remembered.get()]).toEqual([{}, {}]);
  });

  it("a late refusal from the previous session cannot revoke the next record", async () => {
    const { forgetRecord, readPassively, refreshSnapshot, resumeRecordAccess, snapshot } = await import("./state");
    const { SnapshotRefused } = await import("./snapshotRefused");
    const late = deferred<void>();
    const old = async () => {
      await late.promise;
      throw new SnapshotRefused(403);
    };
    const foreground = refreshSnapshot(old);
    const passive = readPassively(old);
    forgetRecord();
    resumeRecordAccess();
    const next = await refreshSnapshot(async () => fixture(6));
    late.resolve();
    await expect(foreground).rejects.toBeInstanceOf(SnapshotRefused);
    expect(await passive).toBe("stale");
    expect(snapshot.get()).toBe(next);
  });

  it("a foreground read begun before a confirmed refusal cannot restore the record afterwards", async () => {
    const { accessRefused, readPassively, refreshSnapshot, snapshot } = await import("./state");
    const { SnapshotRefused } = await import("./snapshotRefused");
    await refreshSnapshot(async () => fixture(5));
    const late = deferred<Snapshot>();
    const foreground = refreshSnapshot(() => late.promise);
    await readPassively(async () => {
      throw new SnapshotRefused(401);
    });
    late.resolve(fixture(9));
    await expect(foreground).rejects.toThrow();
    expect(snapshot.get()).toBeNull();
    expect(accessRefused.get()).toBe(true);
  });
  it("a foreground refusal removes a held record too, and a later accepted read lifts the refusal", async () => {
    const { accessRefused, refreshSnapshot, snapshot } = await import("./state");
    const { SnapshotRefused } = await import("./snapshotRefused");
    await refreshSnapshot(async () => fixture(5));
    await expect(
      refreshSnapshot(async () => {
        throw new SnapshotRefused(403);
      }),
    ).rejects.toBeInstanceOf(SnapshotRefused);
    expect(snapshot.get()).toBeNull();
    expect(accessRefused.get()).toBe(true);
    const back = fixture(6);
    await refreshSnapshot(async () => back);
    expect(snapshot.get()).toBe(back);
    expect(accessRefused.get()).toBe(false);
  });
  it("a refusal at startup, with nothing held, is a refusal too", async () => {
    const { accessRefused, refreshSnapshot } = await import("./state");
    const { SnapshotRefused } = await import("./snapshotRefused");
    await expect(
      refreshSnapshot(async () => {
        throw new SnapshotRefused(403);
      }),
    ).rejects.toBeInstanceOf(SnapshotRefused);
    expect(accessRefused.get()).toBe(true);
  });
  it("a passive read of one audience that was begun before a foreground read of another cannot undo it", async () => {
    const { readPassively, refreshSnapshot, snapshot } = await import("./state");
    await refreshSnapshot(async () => fixture(5));
    const slow = deferred<Snapshot>();
    const passive = readPassively(() => slow.promise);
    const redacted = { ...fixture(5, "r"), visibility: "redacted" as const };
    await refreshSnapshot(async () => redacted);
    slow.resolve(fixture(5, "full"));
    expect(await passive).toBe("stale");
    expect(snapshot.get()).toBe(redacted);
  });
});

describe("entering a screen", () => {
  const list = { kind: "set", set: "a", sel: { ids: [], blanks: {} } } as const;

  it("restores an interrupted traversal without accepting a route or prompting twice", async () => {
    const { state, go } = await booted("#/a?sel=1");
    const initial = window.history.state;
    state.navigate({ kind: "proposal", set: "a", id: "2" });
    const previous = window.history.state;
    state.navigate({ kind: "text", set: "a" });
    const current = window.history.state;
    const allow = vi.fn(() => false);
    const unregister = state.guardTraversal(allow);

    go("#/a/p/2", previous);
    go("#/a?sel=1", initial);
    go("#/a/text", current);
    expect(allow).toHaveBeenCalledTimes(1);
    expect(vi.mocked(window.history.go).mock.calls).toEqual([[1], [2]]);
    expect(state.route.get()).toMatchObject({ kind: "text", set: "a" });
    expect(state.remembered.get()["a"]?.ids).toEqual(["1"]);

    unregister();
    go("#/a/p/2", previous);
    expect(state.route.get()).toMatchObject({ kind: "proposal", id: "2" });
  });

  it("the first load, the single-set redirect and a selection edit enter nothing", async () => {
    const { state, go } = await booted();
    expect(window.location.hash).toBe("#/a/text");
    go("#/a/text", "follow"); // the hashchange the boot redirect causes
    state.navigate({ ...list, sel: { ids: ["2"], blanks: {} } }, "replace");
    expect(state.arrived.get()).toBeNull();
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it("a followed link opens the new screen at its top; Back keeps the browser's position", async () => {
    const { state, go } = await booted("#/a");
    go("#/a/p/5", "follow");
    expect(state.arrived.get()).toEqual({ kind: "proposal", set: "a", id: "5" });
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    go("#/a", "back");
    expect(state.arrived.get()?.kind).toBe("set");
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
  });

  it("returns to the row left by, else to the row of the proposal returned from", async () => {
    const { state, go } = await booted("#/a/p/7");
    go("#/a", "follow");
    expect(state.listViews.get()["a"]?.row).toBe("7");
    state.patchListView("a", { row: "3", query: "minutes" });
    go("#/a/p/5", "follow");
    go("#/a", "back");
    expect(state.listViews.get()["a"]).toMatchObject({ row: "3", query: "minutes" });
  });

  it("opens at no row when the top bar's Proposals is pressed on a proposal's page", async () => {
    const { state, go } = await booted("#/a/p/7");
    state.openListAtTop("a");
    go("#/a", "follow");
    expect(state.listViews.get()["a"]?.row).toBeUndefined();
    // Only that one press: the next return from a proposal comes back to its row.
    go("#/a/p/5", "follow");
    go("#/a", "back");
    expect(state.listViews.get()["a"]?.row).toBe("5");
  });
});

describe("an open tab re-reads the record (A9)", () => {
  afterEach(() => vi.useRealTimers());

  it("reads once on a route change and once on a focus, and not again within 30 seconds", async () => {
    vi.useFakeTimers();
    isWorkerSnapshot.mockImplementation((v: unknown) => v !== null);
    const { state, go } = await booted("#/a/text");
    loadSnapshot.mockClear();
    go("#/a/reports", "follow");
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
    expect(loadSnapshot).toHaveBeenCalledWith(state.snapshot.get());
    vi.advanceTimersByTime(29_000);
    focus();
    go("#/a/text", "follow");
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1_000);
    focus();
    expect(loadSnapshot).toHaveBeenCalledTimes(2);
  });

  it("re-reads when the window regains focus, and not on a second focus within 30 seconds", async () => {
    vi.useFakeTimers();
    isWorkerSnapshot.mockImplementation((v: unknown) => v !== null);
    await booted("#/a/text");
    loadSnapshot.mockClear();
    focus();
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(29_000);
    focus();
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
  });

  it("reads nothing for a static record, and ignores a failed read", async () => {
    vi.useFakeTimers();
    const { state, go } = await booted("#/a/text");
    await vi.advanceTimersByTimeAsync(30_000); // past any read boot made, so only the static guard can stop the next one
    loadSnapshot.mockClear();
    go("#/a/reports", "follow");
    focus();
    expect(loadSnapshot).not.toHaveBeenCalled();
    isWorkerSnapshot.mockImplementation((v: unknown) => v !== null);
    loadSnapshot.mockRejectedValueOnce(new Error("offline"));
    focus();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(state.snapshot.get()?.revision).toBe(1);
  });
});

it("names the document last read in a link to Text, and none when it is the first", async () => {
  const { textRoute } = await import("./state");
  expect(textRoute("s", { s: "b" })).toEqual({ kind: "text", set: "s", doc: "b" });
  expect(textRoute("s", { s: undefined, other: "b" })).toEqual({ kind: "text", set: "s" });
});

describe("the day", () => {
  afterEach(() => vi.useRealTimers());

  it("follows the record's zone before any screen hears of the record, and turns over when asked", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-10T03:40:00Z") });
    vi.resetModules();
    const state = await import("./state");
    const { fmtDate } = await import("./format");
    const drawn: string[] = [];
    state.snapshot.listen(() => void drawn.push(fmtDate("2026-12-10T03:40:00Z")));
    state.snapshot.set({ ...fixture(1), organization: { timeZone: "America/Los_Angeles" } });
    expect([drawn, state.day.get()]).toEqual([["9 Dec 2026"], "2026-12-09"]);
    vi.setSystemTime(new Date("2026-12-10T08:00:00Z"));
    state.checkDay();
    expect(state.day.get()).toBe("2026-12-10");
    state.snapshot.set({ ...fixture(2), organization: { timeZone: "Pacific/Kiritimati" } });
    expect(state.day.get()).toBe("2026-12-10");
    expect(drawn[1]).toBe("10 Dec 2026");
  });
});
