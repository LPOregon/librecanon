import { afterEach, expect, it } from "vitest";
import { loadSession, session } from "./session";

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
