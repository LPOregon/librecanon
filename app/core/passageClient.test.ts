import { afterEach, expect, it, vi } from "vitest";
import { loadPassages, loadSuggestionActivity, SuggestionActivityDenied } from "./passageClient";
import { activityOwner } from "./proposalActivity";
import { loadSession, session, settleSession } from "./session";

afterEach(() => {
  vi.unstubAllGlobals();
  session.set(null);
});

it("prioritizes confirmed Access refusal over an earlier transport failure in another batch", async () => {
  session.set({ name: "Member", admin: false, roles: { "birthday-party": "member" } });
  let deny!: (response: Response) => void;
  const denied = new Promise<Response>((resolve) => {
    deny = resolve;
  });
  const fetchImpl: typeof fetch = async (url) => {
    const numbers = new URL(String(url), "https://example.org").searchParams.get("numbers");
    if (numbers === "51") return denied;
    throw new TypeError("Failed to fetch");
  };
  vi.stubGlobal("fetch", fetchImpl);
  const read = loadSuggestionActivity(
    "birthday-party",
    Array.from({ length: 51 }, (_, index) => index + 1),
    new AbortController().signal,
  );
  const result = read.catch((error: unknown) => error);
  await new Promise((resolve) => setTimeout(resolve, 0));
  deny(
    Object.defineProperties(new Response(), {
      type: { value: "opaqueredirect" },
      status: { value: 0 },
      ok: { value: false },
    }),
  );
  expect(await result).toBeInstanceOf(SuggestionActivityDenied);
});

it("reports a confirmed refusal while another activity batch is still pending", async () => {
  session.set({ name: "Member", admin: false, roles: { "birthday-party": "member" } });
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal("fetch", async (url: string) =>
    new URL(url, "https://example.org").searchParams.get("numbers") === "51" ? pending : new Response(null, { status: 403 }),
  );
  let failure: unknown;
  const read = loadSuggestionActivity(
    "birthday-party",
    Array.from({ length: 51 }, (_, index) => index + 1),
    new AbortController().signal,
  ).catch((error: unknown) => {
    failure = error;
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(failure).toBeInstanceOf(SuggestionActivityDenied);
  } finally {
    finish(Response.json([]));
    await read;
  }
});

it("clears a known account’s private draft when the passage read and identity lookup are both redirected", async () => {
  const owner = "a".repeat(64);
  const key = JSON.stringify([owner, "birthday-party", 1]);
  const drafts = new Map([["librecanon:suggestion-drafts", JSON.stringify({ [key]: { replacement: "Private wording" } })]]);
  vi.stubGlobal("sessionStorage", {
    getItem: (name: string) => drafts.get(name),
    setItem: (name: string, value: string) => drafts.set(name, value),
  });
  await loadSession(async () =>
    Response.json({ name: "Member", admin: false, roles: { "birthday-party": "member" }, activityOwner: owner }),
  );
  vi.stubGlobal("fetch", async () =>
    Object.defineProperties(new Response(), {
      type: { value: "opaqueredirect" },
      status: { value: 0 },
      ok: { value: false },
    }),
  );
  expect(await loadPassages("birthday-party", { number: 1 }, () => true)).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(drafts.get("librecanon:suggestion-drafts")).toBe("{}");
});

it("leaves suggestion drafts in place when the refusal's screen closes during owner lookup", async () => {
  const key = JSON.stringify(["bce8b18db5e37b48d8736954febf0811c3ba039686292e1b634991a777103b17", "birthday-party", 1]);
  const before = JSON.stringify({ [key]: { replacement: "Private wording" } });
  const drafts = new Map([["librecanon:suggestion-drafts", before]]);
  vi.stubGlobal("sessionStorage", {
    getItem: (name: string) => drafts.get(name),
    setItem: (name: string, value: string) => drafts.set(name, value),
  });
  session.set({ name: "Member", admin: false, roles: { "birthday-party": "member" } });
  let reply!: (response: Response) => void;
  let requested!: () => void;
  const started = new Promise<void>((resolve) => {
    requested = resolve;
  });
  const pending = new Promise<Response>((resolve) => {
    reply = resolve;
  });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/whoami") {
      requested();
      return pending;
    }
    return new Response(null, { status: 403 });
  });
  let wanted = true;
  expect(await loadPassages("birthday-party", { number: 1 }, () => wanted)).toBeNull();
  await started;
  wanted = false;
  const resolved = activityOwner(session.get());
  reply(Response.json({ email: "e2e@example.org" }));
  await resolved;
  expect(drafts.get("librecanon:suggestion-drafts")).toBe(before);
});

// Another person signed in at Access in a second tab: this tab's read can be refused before its session check answers.
it("a refusal that arrives while the session is being re-checked leaves the previous person's drafts alone when someone else answers", async () => {
  const owner = "a".repeat(64);
  const before = JSON.stringify({ [JSON.stringify([owner, "birthday-party", 1])]: { replacement: "Private wording" } });
  const drafts = new Map([["librecanon:suggestion-drafts", before]]);
  vi.stubGlobal("sessionStorage", {
    getItem: (name: string) => drafts.get(name),
    setItem: (name: string, value: string) => drafts.set(name, value),
  });
  const member = { name: "Member", admin: false, roles: { "birthday-party": "member" }, activityOwner: owner };
  for (const read of [
    () => loadPassages("birthday-party", { number: 1 }, () => true),
    () => loadSuggestionActivity("birthday-party", [1], new AbortController().signal),
  ]) {
    await loadSession(async () => Response.json(member));
    let answer!: (response: Response) => void;
    const checking = loadSession(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    vi.stubGlobal("fetch", async () => new Response(null, { status: 403 }));
    const result = read();
    await new Promise((resolve) => setTimeout(resolve, 0));
    answer(Response.json({ name: "Other", admin: false, roles: {}, activityOwner: "b".repeat(64) }));
    await checking;
    expect(await result).toBeFalsy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(drafts.get("librecanon:suggestion-drafts")).toBe(before);
  }
});

// No focus, so no check in flight: another window changed who Access says is here, and this tab's next poll is refused.
it("a refusal with no session check running asks who is here, and leaves the previous person's drafts alone when it is someone else", async () => {
  const owner = "a".repeat(64);
  const before = JSON.stringify({ [JSON.stringify([owner, "birthday-party", 1])]: { replacement: "Private wording" } });
  const drafts = new Map([["librecanon:suggestion-drafts", before]]);
  vi.stubGlobal("sessionStorage", {
    getItem: (name: string) => drafts.get(name),
    setItem: (name: string, value: string) => drafts.set(name, value),
  });
  for (const read of [
    () => loadPassages("birthday-party", { number: 1 }, () => true),
    () => loadSuggestionActivity("birthday-party", [1], new AbortController().signal),
  ]) {
    await loadSession(async () =>
      Response.json({ name: "Member", admin: false, roles: { "birthday-party": "member" }, activityOwner: owner }),
    );
    vi.stubGlobal("fetch", async (url: string) =>
      url === "/api/session"
        ? Response.json({ name: "Other", admin: false, roles: {}, activityOwner: "b".repeat(64) })
        : new Response(null, { status: 403 }),
    );
    expect(await read()).toBeFalsy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(drafts.get("librecanon:suggestion-drafts")).toBe(before);
    await settleSession();
    expect(session.get()?.name).toBe("Other");
  }
});
