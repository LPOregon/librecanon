import { afterEach, expect, it, vi } from "vitest";
import {
  RETURN_KEY,
  SIGNOUT_KEY,
  catchUpSignOut,
  clearBrowserSession,
  ensureWorkerSession,
  loadSession,
  mayComment,
  mayPropose,
  notOnList,
  notOnListAddress,
  notOnListOwner,
  unsentWording,
  pendingResume,
  session,
  sessionEpoch,
  signOut,
  takeReturn,
  whoami,
} from "./session";
import { SUGGESTION_DRAFTS } from "./edit/suggestionDraft";
import type { Seen } from "./proposalActivity";
import type { SetSnapshot } from "./snapshot";
import { updatedProposals } from "./waiting";
import { COMMENT_DRAFTS, getCommentForm, listViews, patchListView, readInto, remembered, snapshot, writeRecovery } from "./state";

afterEach(() => {
  session.set(null);
  notOnList.set(false);
  notOnListOwner.set(undefined);
  notOnListAddress.set(undefined);
});

it("loads only validated current worker identity and roles", async () => {
  const fetchImpl = (async (_input, init) => {
    expect(init?.cache).toBe("no-store");
    return new Response(JSON.stringify({ name: "Jane Doe", admin: true, roles: { "birthday-party": "chair" } }));
  }) as typeof fetch;
  await loadSession(fetchImpl);
  expect(session.get()).toEqual({ name: "Jane Doe", admin: true, roles: { "birthday-party": "chair" } });
});

it("keeps a founding grant, pending or spent, and drops one that is not a set id", async () => {
  const answer = (founding: unknown) =>
    (async () => new Response(JSON.stringify({ name: "Fran", admin: false, roles: {}, founding }))) as typeof fetch;
  await loadSession(answer(""));
  expect(session.get()?.founding).toBe("");
  await loadSession(answer("mini"));
  expect(session.get()?.founding).toBe("mini");
  await loadSession(answer("Not A Set"));
  expect(session.get()).toEqual({ name: "Fran", admin: false, roles: {} });
});

it("keeps the same rights while a lookup is pending and when the answer is unchanged", async () => {
  const answer = () => new Response(JSON.stringify({ name: "Jane", admin: true, roles: { "birthday-party": "chair" } }));
  await loadSession((async () => answer()) as typeof fetch);
  const held = session.get();
  let finish!: (response: Response) => void;
  const again = loadSession(
    (() =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      })) as typeof fetch,
  );
  expect(session.get()).toBe(held);
  finish(answer());
  await again;
  expect(session.get()).toBe(held);
});

it("replaces the rights held when the answer differs, and drops them when the lookup fails", async () => {
  const answer = (name: string, role: string) =>
    (async () => new Response(JSON.stringify({ name, admin: false, roles: { "birthday-party": role } }))) as typeof fetch;
  await loadSession(answer("Jane", "chair"));
  await loadSession(answer("Jane", "member"));
  expect(session.get()?.roles).toEqual({ "birthday-party": "member" });
  await loadSession(answer("John", "member"));
  expect(session.get()?.name).toBe("John");
  await loadSession((async () => {
    throw new Error("offline");
  }) as typeof fetch);
  expect(session.get()).toBeNull();
});

it("an account switch drops the prior person's list search; a failed lookup keeps it", async () => {
  const answer =
    (owner: string): typeof fetch =>
    async () =>
      Response.json({ name: "Jane", admin: true, roles: {}, activityOwner: owner.repeat(64) });
  await loadSession(answer("a"));
  patchListView("set", { query: "notice", filter: "@mine" });
  await loadSession((async () => Promise.reject(new Error("offline"))) as typeof fetch);
  await loadSession(answer("a"));
  expect(listViews.get()["set"]).toMatchObject({ query: "notice", filter: "@mine" });
  await loadSession(answer("b"));
  expect(listViews.get()).toEqual({});
});

it("an account switch to someone not on the list resets too; being taken off the list loses nothing", async () => {
  const [a, b] = ["a".repeat(64), "b".repeat(64)];
  const listed = async () => Response.json({ name: "Ann", admin: false, roles: {}, activityOwner: a });
  const unlisted = (activityOwner: string) => async () => Response.json({ error: "not-on-list", activityOwner }, { status: 403 });
  await loadSession(listed);
  patchListView("set", { query: "notice" });
  const epoch = sessionEpoch();
  await loadSession(unlisted(a));
  expect([sessionEpoch(), listViews.get()["set"]?.query]).toEqual([epoch, "notice"]);
  await loadSession(unlisted(b));
  expect(sessionEpoch()).toBeGreaterThan(epoch);
  expect(listViews.get()).toEqual({});
});

it("a switch to someone not on the list reads an open record again, and a private one not", async () => {
  const [a, b] = ["a".repeat(64), "b".repeat(64)];
  const listed = async () => Response.json({ name: "Ann", admin: false, roles: {}, activityOwner: a });
  const unlisted = async () => Response.json({ error: "not-on-list", activityOwner: b }, { status: 403 });
  const asked = vi.fn(async () => new Response("", { status: 500 }));
  vi.stubGlobal("fetch", asked);
  const settle = () => new Promise((done) => setTimeout(done));
  for (const [visibility, reads] of [
    ["public", 1],
    ["private", 0],
  ] as const) {
    await loadSession(listed);
    await settle();
    snapshot.set({ visibility } as never);
    asked.mockClear();
    await loadSession(unlisted);
    await settle();
    expect(asked, visibility).toHaveBeenCalledTimes(reads);
  }
  vi.unstubAllGlobals();
});

it("an account switch drops the prior person's Combined selection", async () => {
  const answer = (owner: string) => async () => Response.json({ name: "Jane", admin: false, roles: {}, activityOwner: owner.repeat(64) });
  await loadSession(answer("a"));
  remembered.set({ set: { ids: ["2"], blanks: {} } });
  readInto.set({ set: "set", ids: ["2"] });
  await loadSession(answer("b"));
  expect([remembered.get(), readInto.get()]).toEqual([{}, null]);
});

it("a verified account switch clears the prior person's unsent comment and pending save, even with the same display name", async () => {
  const answer =
    (owner: string): typeof fetch =>
    async () =>
      Response.json({ name: "Jane", admin: true, roles: {}, activityOwner: owner.repeat(64) });
  await loadSession(answer("a"));
  const epoch = sessionEpoch();
  getCommentForm("set", 1).body = "Jane A's unsent text";
  writeRecovery.set("pending");
  await loadSession(answer("b"));
  expect(session.get()?.activityOwner).toBe("b".repeat(64));
  expect(sessionEpoch()).toBeGreaterThan(epoch);
  expect(getCommentForm("set", 1).body).toBe("");
  expect(writeRecovery.get()).toBeNull();
});

it("clears prior rights when the session is refused or malformed", async () => {
  session.set({ name: "Jane", admin: true, roles: { "birthday-party": "chair" } });
  await loadSession((async () => new Response("", { status: 403 })) as typeof fetch);
  expect(session.get()).toBeNull();
  session.set({ name: "Jane", admin: true, roles: { "birthday-party": "chair" } });
  await loadSession(
    (async () => new Response(JSON.stringify({ name: "Jane", admin: true, roles: { "birthday-party": "owner" } }))) as typeof fetch,
  );
  expect(session.get()).toBeNull();
});

it("treats an unfollowed Access redirect as no current identity or rights", async () => {
  const modes: Array<RequestRedirect | undefined> = [];
  const redirect: typeof fetch = async (_url, init) => {
    modes.push(init?.redirect);
    return Object.defineProperties(new Response(), {
      type: { value: "opaqueredirect" },
      status: { value: 0 },
      ok: { value: false },
    });
  };
  session.set({ name: "Jane", admin: true, roles: { "birthday-party": "chair" } });
  notOnList.set(true);
  await loadSession(redirect);
  expect(session.get()).toBeNull();
  expect(notOnList.get()).toBe(false);
  expect(await whoami(redirect)).toBeNull();
  expect(modes).toEqual(["manual", "manual"]);
});

it("does not restore rights from an older lookup after a later refusal", async () => {
  let finish!: (response: Response) => void;
  const first = loadSession(
    (() =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      })) as typeof fetch,
  );
  await loadSession((async () => new Response("", { status: 403 })) as typeof fetch);
  finish(new Response(JSON.stringify({ name: "Jane", admin: true, roles: {} })));
  await first;
  expect(session.get()).toBeNull();
});

it("reads the worker caller through whoami and rejects login pages", async () => {
  expect(await whoami((async () => new Response(JSON.stringify({ email: "chair@example.org" }))) as typeof fetch)).toBe(
    "chair@example.org",
  );
  expect(await whoami((async () => new Response("", { status: 401 })) as typeof fetch)).toBeNull();
  expect(
    await whoami((async () => new Response("<html>Access login</html>", { headers: { "content-type": "text/html" } })) as typeof fetch),
  ).toBeNull();
  expect(await whoami((async () => new Response(JSON.stringify({}))) as typeof fetch)).toBeNull();
});

it("in-place worker sign-in loads the session without navigation when already listed", async () => {
  let whoamiCalls = 0;
  const fetchImpl = (async (input: unknown) => {
    const url = String(input);
    if (url === "/api/whoami") {
      whoamiCalls++;
      return new Response(JSON.stringify({ email: "chair@example.org" }));
    }
    return new Response(JSON.stringify({ name: "Chair", admin: false, roles: { "birthday-party": "chair" } }));
  }) as typeof fetch;
  await ensureWorkerSession(fetchImpl);
  expect(whoamiCalls).toBe(1);
  expect(session.get()).toEqual({ name: "Chair", admin: false, roles: { "birthday-party": "chair" } });
});

it("a caller Access has not signed in goes top-level to /api/login, not to a reload of the open page", async () => {
  session.set(null);
  const went: string[] = [];
  const fetchImpl = (async () => new Response(JSON.stringify({ error: "missing" }), { status: 401 })) as typeof fetch;
  await ensureWorkerSession(fetchImpl, (url) => went.push(url));
  expect(went).toEqual(["/api/login"]);
  expect(session.get()).toBeNull();
});

it("only a member or a chair may propose", () => {
  const who = (role: string) => ({ name: "A", admin: false, roles: { "birthday-party": role } });
  expect(["chair", "member"].map((r) => mayPropose(who(r), "birthday-party"))).toEqual([true, true]);
  expect(["alternate", "nonvoting"].map((r) => mayPropose(who(r), "birthday-party"))).toEqual([false, false]);
  expect(mayPropose(who("chair"), "other")).toBe(false);
  expect(mayPropose({ name: "A", admin: true, roles: {} }, "birthday-party")).toBe(false);
  expect(mayPropose(null, "birthday-party")).toBe(false);
});

it("a selection survives the Access trip: stashed with the route, read back once, and cleared by being read", async () => {
  session.set(null);
  const kept = new Map<string, string>();
  const store = {
    getItem: (k: string) => kept.get(k) ?? null,
    removeItem: (k: string) => void kept.delete(k),
    setItem: (k: string, v: string) => void kept.set(k, v),
  };
  vi.stubGlobal("sessionStorage", store);
  vi.stubGlobal("window", { location: { hash: "#/birthday-party/text/bylaws" } });
  const resume = { set: "birthday-party" };
  await ensureWorkerSession((async () => new Response("{}", { status: 401 })) as typeof fetch, () => {}, resume);
  vi.unstubAllGlobals();
  expect(takeReturn(store)).toEqual({ hash: "#/birthday-party/text/bylaws", resume });
  expect(takeReturn(store)).toBeNull();
});

it("a return note is used for 15 minutes, then only removed", () => {
  const minutes = (n: unknown) => JSON.stringify({ hash: "#/x", at: typeof n === "number" ? Date.now() - n * 60_000 : n });
  const tab = keyed([]);
  for (const [at, back] of [
    [0, { hash: "#/x" }],
    [14, { hash: "#/x" }],
    [16, null],
    ["later", null],
  ] as const) {
    tab.data.set(RETURN_KEY, minutes(at));
    expect(takeReturn(tab.store), String(at)).toEqual(back);
    expect(tab.data.has(RETURN_KEY)).toBe(false);
  }
});

it("the sign-in trip writes when its return note was made", async () => {
  session.set(null);
  const tab = keyed([]);
  vi.stubGlobal("sessionStorage", tab.store);
  vi.stubGlobal("window", { location: { hash: "#/x" } });
  await ensureWorkerSession((async () => new Response("{}", { status: 401 })) as typeof fetch, () => {});
  vi.unstubAllGlobals();
  expect(Date.now() - JSON.parse(tab.data.get(RETURN_KEY)!).at).toBeLessThan(60_000);
});

it("a timed check keeps the rights held when no answer came, and drops them when it is refused", async () => {
  await signedIn();
  await loadSession(answer(200, { name: "Jane", admin: false, roles: { "birthday-party": "chair" } }));
  await loadSession(
    (async () => {
      throw new Error("offline");
    }) as typeof fetch,
    true,
  );
  expect(session.get()?.name).toBe("Jane");
  for (const status of [429, 503]) {
    await loadSession(answer(status, {}), true);
    expect(session.get()?.name).toBe("Jane");
  }
  await loadSession(answer(401, { error: "no-token" }), true);
  expect(session.get()).toBeNull();
});

it("a stash that is not ours is ignored, not trusted", () => {
  const store = (raw: string) => ({ getItem: () => raw, removeItem: () => {} });
  expect(takeReturn(store("#/birthday-party/p/1"))).toBeNull();
  expect(takeReturn(store(JSON.stringify({ hash: "#/x", resume: { set: "birthday-party" } })))).toEqual({
    hash: "#/x",
    resume: { set: "birthday-party" },
  });
  expect(
    takeReturn(store(JSON.stringify({ hash: "#/x", resume: { set: "birthday-party", seed: { docId: "d", start: 1, end: 2 } } }))),
  ).toEqual({ hash: "#/x" });
});

it("reads a passage intent once and discards invalid coordinates", () => {
  const hash = "#/birthday-party/combine?sel=2";
  const passage = {
    hash,
    action: "menu",
    source: "source identity",
    pick: { docId: "bylaws", quote: "Selected text", paras: [[1, 3]], hunks: [{ start: 2, end: 2, owners: ["2"] }] },
  };
  let raw: string | null = JSON.stringify({ hash, resume: { set: "birthday-party", passage } });
  const store = {
    getItem: () => raw,
    removeItem: () => {
      raw = null;
    },
  };
  expect(takeReturn(store)).toEqual({ hash, resume: { set: "birthday-party", passage } });
  expect(takeReturn(store)).toBeNull();
  passage.pick.hunks[0]!.start = 4;
  raw = JSON.stringify({ hash, resume: { set: "birthday-party", passage } });
  expect(takeReturn(store)).toEqual({ hash });
});

it("already signed in at Access: the selection is handed on in place", async () => {
  clearBrowserSession(null);
  const fetchImpl = (async (input: unknown) =>
    String(input) === "/api/whoami"
      ? new Response(JSON.stringify({ email: "a@example.org" }))
      : new Response(JSON.stringify({ name: "A", admin: false, roles: { "birthday-party": "member" } }))) as typeof fetch;
  const resume = { set: "birthday-party" };
  await ensureWorkerSession(fetchImpl, () => {}, resume);
  expect(pendingResume.get()).toEqual(resume);
  pendingResume.set(null);
});

it("keeps the sign-in intent when a newer session check overlaps it", async () => {
  let answerSignIn!: (response: Response) => void;
  let answerFocus!: (response: Response) => void;
  let checkStarted!: () => void;
  const signInResponse = new Promise<Response>((resolve) => {
    answerSignIn = resolve;
  });
  const focusResponse = new Promise<Response>((resolve) => {
    answerFocus = resolve;
  });
  const checking = new Promise<void>((resolve) => {
    checkStarted = resolve;
  });
  const member = () => Response.json({ name: "A", admin: false, roles: { "birthday-party": "member" } });
  const fetchImpl: typeof fetch = async (url) => {
    if (url === "/api/whoami") return Response.json({ email: "a@example.org" });
    checkStarted();
    return signInResponse;
  };
  const resume = { set: "birthday-party" };
  const signIn = ensureWorkerSession(fetchImpl, () => {}, resume);
  await checking;
  const focus = loadSession(() => focusResponse);
  answerSignIn(member());
  await new Promise((resolve) => setTimeout(resolve, 0));
  answerFocus(member());
  await Promise.all([focus, signIn]);
  expect(pendingResume.get()).toEqual(resume);
  pendingResume.set(null);
});

it("any role in the set may comment, only member or chair may propose", () => {
  const who = (role: string) => ({ name: "A", admin: false, roles: { "birthday-party": role } });
  expect(["chair", "member", "alternate", "nonvoting"].map((r) => mayComment(who(r), "birthday-party"))).toEqual([true, true, true, true]);
  expect(mayComment(who("chair"), "other")).toBe(false);
  expect(mayComment(null, "birthday-party")).toBe(false);
});

const refused = (status: number, error: string) => (async () => new Response(JSON.stringify({ error }), { status })) as typeof fetch;

it("loadSession marks not-on-list on a 403 not-on-list", async () => {
  await loadSession(refused(403, "not-on-list"));
  expect([notOnList.get(), session.get()]).toEqual([true, null]);
});

it("a not-on-list answer leaves no earlier name behind, so the banner and a name never show together", async () => {
  session.set({ name: "Stale", admin: false, roles: {} });
  await loadSession(refused(403, "not-on-list"));
  expect([notOnList.get(), session.get()]).toEqual([true, null]);
});

it("a later successful load clears not-on-list", async () => {
  await loadSession(refused(403, "not-on-list"));
  await loadSession(
    (async () => new Response(JSON.stringify({ name: "Jane", admin: false, roles: { "birthday-party": "member" } }))) as typeof fetch,
  );
  expect([notOnList.get(), session.get()?.name]).toEqual([false, "Jane"]);
});

it("a 403 with another code, or a refusal with no body, does not set not-on-list", async () => {
  await loadSession(refused(403, "forbidden"));
  expect(notOnList.get()).toBe(false);
  await loadSession((async () => new Response("<html>denied</html>", { status: 403 })) as typeof fetch);
  expect(notOnList.get()).toBe(false);
  await loadSession(refused(401, "not-on-list"));
  expect(notOnList.get()).toBe(false);
});

it("not-on-list stays up while a new lookup is pending and when it cannot be answered: only an answer changes it", async () => {
  notOnList.set(true);
  let answer!: (r: Response) => void;
  const pending = loadSession(
    (() =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      })) as typeof fetch,
  );
  expect(notOnList.get()).toBe(true); // the banner does not flicker on every window focus
  answer(new Response(JSON.stringify({ error: "not-on-list" }), { status: 403 }));
  await pending;
  expect(notOnList.get()).toBe(true);
  await loadSession((async () => {
    throw new Error("offline");
  }) as typeof fetch);
  expect(notOnList.get()).toBe(true);
  await loadSession((async () => new Response("", { status: 500 })) as typeof fetch);
  expect(notOnList.get()).toBe(false); // an answer that is not not-on-list clears it
});

it("ensureWorkerSession does not navigate when the person is not on the list: the banner is the answer", async () => {
  const went: string[] = [];
  const fetchImpl = (async (input: unknown) =>
    String(input) === "/api/whoami"
      ? new Response(JSON.stringify({ email: "stranger@example.org" }))
      : new Response(JSON.stringify({ error: "not-on-list" }), { status: 403 })) as typeof fetch;
  await ensureWorkerSession(fetchImpl, (url) => went.push(url));
  expect(went).toEqual([]);
  expect(notOnList.get()).toBe(true);
});

it("a sign-out while a lookup is pending is not undone by its answer", async () => {
  session.set({ name: "Jane", admin: false, roles: { "birthday-party": "member" } });
  let answer!: (r: Response) => void;
  const pending = loadSession(
    (() =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      })) as typeof fetch,
  );
  clearBrowserSession(undefined, undefined);
  answer(new Response(JSON.stringify({ name: "Jane", admin: false, roles: { "birthday-party": "member" } })));
  await pending;
  expect(session.get()).toBeNull();
});

const keyed = (entries: Array<[string, string]>) => {
  const data = new Map(entries);
  return {
    data,
    store: {
      get length() {
        return data.size;
      },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    },
  };
};

it("signOut clears only the drafts and the return key, then goes to Access's logout", () => {
  const local = keyed([
    ["librecanon/draft/birthday-party/bylaws/adopted/new/3-4/abc", "my words"],
    ["librecanon/draft/birthday-party/x", "y"],
    ["librecanon/theme", "dark"],
    ["other", "keep"],
  ]);
  const kept = keyed([
    [RETURN_KEY, "{}"],
    [COMMENT_DRAFTS, "{}"],
    ["unrelated", "keep"],
  ]);
  const went: string[] = [];
  session.set({ name: "Jane", admin: false, roles: { "birthday-party": "member" } });
  notOnList.set(true);
  signOut(local.store, kept.store, (url) => went.push(url));
  expect([...local.data.keys()]).toEqual(["librecanon/theme", "other"]);
  expect(kept.data.has(RETURN_KEY)).toBe(false);
  expect(kept.data.has(COMMENT_DRAFTS)).toBe(false);
  expect(kept.data.get("unrelated")).toBe("keep");
  expect(went).toEqual(["/cdn-cgi/access/logout"]);
  expect([session.get(), notOnList.get()]).toEqual([null, false]);
});

it("signOut keeps another person's drafts and drops its own, including from before owner keying", async () => {
  const alice = "a".repeat(64);
  const bob = "b".repeat(64);
  const local = keyed([
    [`librecanon/draft/${alice}/birthday-party/bylaws/adopted/new/3-4/abc`, "mine"],
    [`librecanon/draft/${bob}/birthday-party/bylaws/adopted/new/3-4/abc`, "theirs"],
    ["librecanon/draft/birthday-party/bylaws/adopted/new/3-4/abc", "legacy"],
    ["librecanon/theme", "dark"],
  ]);
  const kept = keyed([[RETURN_KEY, "{}"]]);
  const went: string[] = [];
  session.set({ name: "Alice", admin: false, roles: { "birthday-party": "member" }, activityOwner: alice });
  signOut(local.store, kept.store, (url) => went.push(url));
  expect([...local.data.keys()].sort()).toEqual([`librecanon/draft/${bob}/birthday-party/bylaws/adopted/new/3-4/abc`, "librecanon/theme"]);
  expect(went).toEqual(["/cdn-cgi/access/logout"]);
});

it("signOut keeps only what was marked Done or already said, of what this browser had seen", () => {
  const local = keyed([
    ["librecanon:activity:me:set:7", JSON.stringify({ wording: 3, comments: [1, 2], suggestions: ["s"], mentions: [2] })],
    ["librecanon:activity:me:set:8", JSON.stringify({ wording: 1, visit: [1, "open", 0, 0] })],
    ["librecanon:activity:me:set:6", JSON.stringify({ visit: [1, "open", 0, 0], left: ["e1", "filed"], gone: ["e2"] })],
    ["librecanon:activity:me:set:ideas", JSON.stringify({ i: "2026-12-01" })],
    ["librecanon:activity:me:set:newest", "9"],
    ["librecanon:activity:public:set:7", JSON.stringify({ wording: 3 })],
  ]);
  signOut(local.store, keyed([]).store, () => {});
  expect(Object.fromEntries(local.data)).toEqual({
    "librecanon:activity:me:set:7": JSON.stringify({ mentions: [2] }),
    "librecanon:activity:me:set:8": JSON.stringify({ visit: [1, "open", 0, 0] }),
    "librecanon:activity:me:set:6": JSON.stringify({ left: ["e1", "filed"], gone: ["e2"], visit: [1, "open", 0, 0] }),
    "librecanon:activity:me:set:newest": "9",
    "librecanon:activity:me:set:ideas": JSON.stringify({ i: "2026-12-01" }),
    "librecanon:activity:public:set:7": JSON.stringify({ wording: 3 }),
  });
});

it("after signing out and back in, the updated list still names what changed since the last look", () => {
  const local = keyed([
    ["librecanon:activity:me:set:1", JSON.stringify({ visit: [1, "open", 0, 0], comments: [5] })],
    ["librecanon:activity:me:set:newest", "1"],
  ]);
  signOut(local.store, keyed([]).store, () => {});
  const proposal = { id: "1", number: 1, revision: 2, status: "open", state: "open", comments: [], edits: { d: [[0, 1, ["x"]]] } };
  const set = { config: { statuses: [] }, proposals: [proposal] } as unknown as SetSnapshot;
  const seen = (n: number) => JSON.parse(local.data.get(`librecanon:activity:me:set:${n}`) ?? "{}") as Seen;
  const newest = Number(local.data.get("librecanon:activity:me:set:newest"));
  expect(updatedProposals(set, "d", seen, newest).map((p) => p.id)).toEqual(["1"]);
});

it("a Done mark that cannot be written back does not stop the rest from being cleared", () => {
  const local = keyed([
    ["librecanon:activity:me:set:7", JSON.stringify({ wording: 3, mentions: [2] })],
    ["librecanon:activity:me:set:8", JSON.stringify({ wording: 1 })],
    ["librecanon:activity:me:set:9", JSON.stringify({ wording: 1, mentions: [4] })],
  ]);
  const full = () => {
    throw new Error("quota");
  };
  signOut(Object.defineProperty(local.store, "setItem", { value: full }), keyed([]).store, () => {});
  expect([...local.data.keys()]).toEqual([]);
});

it("signOut still navigates when storage throws", () => {
  const boom = () => {
    throw new Error("blocked");
  };
  const went: string[] = [];
  signOut(
    {
      get length(): number {
        return boom();
      },
      key: boom,
      getItem: boom,
      setItem: boom,
      removeItem: boom,
    },
    { removeItem: boom },
    (url) => went.push(url),
  );
  expect(went).toEqual(["/cdn-cgi/access/logout"]);
});

it("signOut removes the return key even when clearing the drafts throws", () => {
  const kept = keyed([[RETURN_KEY, "{}"]]);
  signOut(
    {
      get length(): number {
        throw new Error("blocked");
      },
      key: () => null,
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    kept.store,
    () => {},
  );
  expect(kept.data.size).toBe(0);
});

const OWNER = "c".repeat(64);
const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
// Earlier tests here sign out; asking to sign in is what lifts that.
const signedIn = () => ensureWorkerSession(answer(401, {}), () => {});
const unlistedAs = (activityOwner: unknown) => answer(403, { error: "not-on-list", activityOwner });

it("keeps an unlisted person's storage owner beside the banner, without making a session of it", async () => {
  await signedIn();
  await loadSession(unlistedAs(OWNER));
  expect([notOnList.get(), notOnListOwner.get(), session.get()]).toEqual([true, OWNER, null]);
  await loadSession((async () => {
    throw new Error("offline");
  }) as typeof fetch);
  expect(notOnListOwner.get()).toBe(OWNER); // only an answer changes it, as the banner
  await loadSession(unlistedAs("not an owner"));
  expect(notOnListOwner.get()).toBeUndefined();
});

it("drops the unlisted owner when a session is found or the answer is another refusal", async () => {
  await signedIn();
  await loadSession(unlistedAs(OWNER));
  expect(notOnListOwner.get()).toBe(OWNER);
  await loadSession(answer(200, { name: "Jane", admin: false, roles: {} }));
  expect(notOnListOwner.get()).toBeUndefined();
  await loadSession(unlistedAs(OWNER));
  await loadSession(answer(403, { error: "forbidden", activityOwner: OWNER }));
  expect([notOnList.get(), notOnListOwner.get()]).toEqual([false, undefined]);
});

it("sign-out from the not-on-list banner clears that person's drafts and nobody else's", async () => {
  await signedIn();
  await loadSession(unlistedAs(OWNER));
  const mine = `librecanon/draft/${OWNER}/set/doc/adopted/new/1-2/sha`;
  const theirs = `librecanon/draft/${"d".repeat(64)}/set/doc/adopted/new/1-2/sha`;
  const items = new Map([
    [mine, "{}"],
    [theirs, "{}"],
  ]);
  const local = {
    get length() {
      return items.size;
    },
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
  signOut(local, { removeItem: () => {} }, () => {});
  expect([...items.keys()]).toEqual([theirs]);
  expect(notOnListOwner.get()).toBeUndefined();
});

it("lists one person's unsent wording from storage, as plain text to copy", () => {
  const key = (owner: string, rest: string) => `librecanon/draft/${owner}/larkspur/house-rules/${rest}`;
  const items: Record<string, string> = {
    [key(OWNER, "adopted/new/26-29/sha")]: JSON.stringify({
      text: "A home may also keep one hedgehog.",
      ground: "A home may keep two rabbits.",
      span: [26, 29],
      title: "Hedgehogs",
      body: [
        { heading: "Why", text: "They are small." },
        { heading: "Cost", text: "" },
      ],
    }),
    [key(OWNER, "adopted/new/30-31/sha")]: JSON.stringify({ text: "One two three four five six seven eight nine ten." }),
    [key(OWNER, "4.2-r3/amend/33-33/sha")]: JSON.stringify({
      heading: "Sec. 9. Pets",
      text: "Pets are welcome.",
      ground: "The line above.",
    }),
    [key(OWNER, "adopted/new/40-41/sha")]: JSON.stringify({ removed: true, text: "" }),
    [key(OWNER, "adopted/new/50-51/sha")]: "not json",
    [key("d".repeat(64), "adopted/new/1-2/sha")]: JSON.stringify({ text: "somebody else's" }),
    "librecanon/theme": "dark",
  };
  const suggestions = {
    [JSON.stringify([OWNER, "larkspur", 4])]: { replacement: "Two hedgehogs.", excerpt: "One hedgehog." },
    [JSON.stringify(["d".repeat(64), "larkspur", 4])]: { replacement: "somebody else's" },
  };
  const found = unsentWording(Object.keys(items), (k) => items[k] ?? null, suggestions, OWNER);
  expect(found.map(({ label, text }) => [label, text])).toEqual([
    [
      "Hedgehogs",
      "Title: Hedgehogs\nDocument: house-rules\nIn place of: A home may keep two rabbits.\n\nA home may also keep one hedgehog.\n\nWhy\nThey are small.",
    ],
    ["One two three four five six seven eight…", "Document: house-rules\n\nOne two three four five six seven eight nine ten."],
    [
      "Sec. 9. Pets Pets are welcome.",
      "Document: house-rules\nWritten on: #4.2\nNext to: The line above.\n\nSec. 9. Pets\n\nPets are welcome.",
    ],
    ["Two hedgehogs.", "In place of: One hedgehog.\n\nTwo hedgehogs."],
  ]);
  expect(unsentWording(Object.keys(items), (k) => items[k] ?? null, suggestions, undefined)).toEqual([]);
});

const draftFor = (value: unknown, owner = OWNER) => {
  const id = `librecanon/draft/${owner}/set/doc/adopted/new/1-2/sha`;
  return unsentWording([id], () => JSON.stringify(value), {}, owner).map(({ label, text }) => [label, text]);
};

it("lists what is readable of a draft with a malformed field", () => {
  const kept = [["Keep me.", "Document: doc\n\nKeep me."]];
  expect(draftFor({ text: "Keep me.", motions: "no" })).toEqual(kept);
  expect(draftFor({ text: "Keep me.", motions: [null, { sections: 3 }, { sections: [null] }] })).toEqual(kept);
  expect(draftFor({ text: "Keep me.", body: [null] })).toEqual(kept);
  expect(draftFor({ text: "Keep me.", body: "no" })).toEqual(kept);
  expect(draftFor({ text: "Keep me.", body: [null, { heading: "Why", text: "Because." }] })).toEqual([
    ["Keep me. Why Because.", "Document: doc\n\nKeep me.\n\nWhy\nBecause."],
  ]);
});

it("labels a draft of motions alone with the first motion's title", () => {
  expect(draftFor({ motions: [{ sections: [] }, { title: "Buy a hutch", sections: [{ heading: "Why", text: "Cold." }] }] })).toEqual([
    ["Buy a hutch", "Document: doc\n\nTitle\nBuy a hutch\n\nWhy\nCold."],
  ]);
});

it("shows a second unlisted account none of the first one's drafts", async () => {
  await ensureWorkerSession(answer(401, {}), () => {});
  const other = "d".repeat(64);
  const key = `librecanon/draft/${OWNER}/set/doc/adopted/new/1-2/sha`;
  const listed = () => unsentWording([key], () => JSON.stringify({ text: "Mine." }), {}, notOnListOwner.get());
  await loadSession(unlistedAs(OWNER));
  expect(listed()).toHaveLength(1);
  await loadSession(unlistedAs(other));
  expect([notOnListOwner.get(), listed()]).toEqual([other, []]);
});

it("a tab that was not running when another signed out drops its drafts when it next starts, once", () => {
  const local = keyed([]);
  const tab = keyed([["unrelated", "keep"]]);
  const type = () => {
    for (const k of [RETURN_KEY, COMMENT_DRAFTS, SUGGESTION_DRAFTS]) tab.data.set(k, "words");
  };
  const held = () => [RETURN_KEY, COMMENT_DRAFTS, SUGGESTION_DRAFTS].filter((k) => tab.data.has(k)).length;
  vi.stubGlobal("localStorage", local.store);
  vi.stubGlobal("sessionStorage", tab.store);
  try {
    type();
    catchUpSignOut(); // nobody has signed out in this browser
    expect(held()).toBe(3);
    local.data.set(SIGNOUT_KEY, "first");
    catchUpSignOut();
    expect(held()).toBe(0);
    expect(tab.data.get("unrelated")).toBe("keep");
    type();
    catchUpSignOut(); // a reload, or back from signing in: that sign-out is already dealt with
    expect(held()).toBe(3);
    local.data.set(SIGNOUT_KEY, "second");
    catchUpSignOut();
    expect(held()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("the tab that signs out does not drop what is typed in it after signing back in", () => {
  const local = keyed([]);
  const tab = keyed([]);
  vi.stubGlobal("localStorage", local.store);
  vi.stubGlobal("sessionStorage", tab.store);
  try {
    signOut(undefined, undefined, () => {});
    expect(local.data.has(SIGNOUT_KEY)).toBe(true);
    tab.data.set(COMMENT_DRAFTS, "new words");
    catchUpSignOut();
    expect(tab.data.get(COMMENT_DRAFTS)).toBe("new words");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("catching up on a sign-out does nothing when storage is blocked", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
  });
  try {
    expect(() => catchUpSignOut()).not.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});
