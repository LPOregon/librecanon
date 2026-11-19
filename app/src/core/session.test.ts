import { afterEach, expect, it } from "vitest";
import { ensureWorkerSession, forgetLegacyTokens, loadSession, mayPropose, session, whoami } from "./session";

afterEach(() => session.set(null));

it("loads only validated current worker identity and roles", async () => {
  const fetchImpl = (async (_input, init) => {
    expect(init?.cache).toBe("no-store");
    return new Response(JSON.stringify({ name: "Jane Doe", admin: true, roles: { lpo: "chair" } }));
  }) as typeof fetch;
  await loadSession(fetchImpl);
  expect(session.get()).toEqual({ name: "Jane Doe", admin: true, roles: { lpo: "chair" } });
});

it("clears prior rights when the session is refused or malformed", async () => {
  session.set({ name: "Jane", admin: true, roles: { lpo: "chair" } });
  await loadSession((async () => new Response("", { status: 403 })) as typeof fetch);
  expect(session.get()).toBeNull();
  session.set({ name: "Jane", admin: true, roles: { lpo: "chair" } });
  await loadSession((async () => new Response(JSON.stringify({ name: "Jane", admin: true, roles: { lpo: "owner" } }))) as typeof fetch);
  expect(session.get()).toBeNull();
});

it("does not restore rights from an older lookup after a later refusal", async () => {
  let finish!: (response: Response) => void;
  const first = loadSession((() => new Promise<Response>((resolve) => { finish = resolve; })) as typeof fetch);
  await loadSession((async () => new Response("", { status: 403 })) as typeof fetch);
  finish(new Response(JSON.stringify({ name: "Jane", admin: true, roles: {} })));
  await first;
  expect(session.get()).toBeNull();
});

it("reads the worker caller through whoami and rejects login pages", async () => {
  expect(await whoami((async () => new Response(JSON.stringify({ email: "chair@example.org" }))) as typeof fetch)).toBe("chair@example.org");
  expect(await whoami((async () => new Response("", { status: 401 })) as typeof fetch)).toBeNull();
  expect(await whoami((async () => new Response("<html>Access login</html>", { headers: { "content-type": "text/html" } })) as typeof fetch)).toBeNull();
  expect(await whoami((async () => new Response(JSON.stringify({}))) as typeof fetch)).toBeNull();
});

it("in-place worker sign-in loads the session without navigation when already listed", async () => {
  let whoamiCalls = 0;
  const fetchImpl = (async (input: unknown) => {
    const url = String(input);
    if (url === "/api/whoami") { whoamiCalls++; return new Response(JSON.stringify({ email: "chair@example.org" })); }
    return new Response(JSON.stringify({ name: "Chair", admin: false, roles: { lpo: "chair" } }));
  }) as typeof fetch;
  await ensureWorkerSession(fetchImpl);
  expect(whoamiCalls).toBe(1);
  expect(session.get()).toEqual({ name: "Chair", admin: false, roles: { lpo: "chair" } });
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
  const who = (role: string) => ({ name: "A", admin: false, roles: { lpo: role } });
  expect(["chair", "member"].map((r) => mayPropose(who(r), "lpo"))).toEqual([true, true]);
  expect(["alternate", "nonvoting"].map((r) => mayPropose(who(r), "lpo"))).toEqual([false, false]);
  expect(mayPropose(who("chair"), "other")).toBe(false);
  expect(mayPropose({ name: "A", admin: true, roles: {} }, "lpo")).toBe(false);
  expect(mayPropose(null, "lpo")).toBe(false);
});

it("forgets every remembered personal token and keeps the person's drafts and other keys", () => {
  const data = new Map([["librecanon/access/lpo", "t1"], ["librecanon/access/other", "t2"], ["librecanon/token", "t3"], ["librecanon/admin-token", "t4"], ["librecanon/draft/lpo/bylaws/new-x", "my words"], ["librecanon/theme", "dark"]]);
  const store = { get length() { return data.size; }, key: (i: number) => [...data.keys()][i] ?? null, removeItem: (k: string) => void data.delete(k) };
  forgetLegacyTokens(store);
  expect([...data.keys()]).toEqual(["librecanon/draft/lpo/bylaws/new-x", "librecanon/theme"]);
  expect(() => forgetLegacyTokens(undefined)).not.toThrow();
});
