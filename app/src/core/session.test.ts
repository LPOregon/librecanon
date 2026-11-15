import { afterEach, expect, it } from "vitest";
import { ensureWorkerSession, loadSession, session, whoami } from "./session";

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
