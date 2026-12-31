import { afterEach, expect, it, vi } from "vitest";
import { loadPassages, loadPrivateActivity, loadSuggestionActivity, SuggestionActivityDenied } from "./passageClient";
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
    finish(Response.json({ items: [], ownComments: [] }));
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

const redirected = () =>
  Object.defineProperties(new Response(), { type: { value: "opaqueredirect" }, status: { value: 0 }, ok: { value: false } });
const me = { name: "Member", admin: false, roles: { "birthday-party": "member" }, activityOwner: "a".repeat(64) };
const mark = (number: number) => `librecanon:activity:${me.activityOwner}:birthday-party:${number}`;

/** One account with a mark of each kind on two proposals; returns the store. */
async function marked() {
  const marks = JSON.stringify({ suggestions: ["s"], left: ["s1"] });
  const store = new Map([
    [mark(1), marks],
    [mark(2), marks],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => store.get(name) ?? null,
    setItem: (name: string, value: string) => store.set(name, value),
    removeItem: (name: string) => store.delete(name),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
  await loadSession(async () => Response.json(me));
  return () => [mark(1), mark(2)].map((key) => JSON.parse(store.get(key)!) as unknown);
}
const answer = (read: () => Response, whoami: () => Response) =>
  vi.stubGlobal("fetch", async (url: string) => (url === "/api/session" ? whoami() : read()));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const signedOut = () => new Response(null, { status: 401 });

it.each([
  ["a redirected read and lookup", redirected, redirected],
  ["a 401", signedOut, signedOut],
])("keeps what this account pressed Done or Leave it on when its sign-in has only run out: %s", async (_, read, whoami) => {
  const marks = await marked();
  answer(read, whoami);
  expect(await loadPassages("birthday-party", { number: 1 }, () => true)).toBeNull();
  await settle();
  expect(marks()).toEqual([{ left: ["s1"] }, { left: ["s1"] }]);
});

it.each([
  ["a 403", () => new Response(null, { status: 403 })],
  ["a redirect with the session still found", redirected],
])("drops the Done and Leave it marks with the rest on a real refusal: %s", async (_, read) => {
  const marks = await marked();
  answer(read, () => Response.json(me));
  expect(await loadPassages("birthday-party", { number: 1 }, () => true)).toBeNull();
  await settle();
  expect(marks()).toEqual([{}, {}]);
});

it("drops every mark of the one proposal whose thread is gone, and no other’s", async () => {
  const marks = await marked();
  answer(
    () => new Response(null, { status: 404 }),
    () => Response.json(me),
  );
  expect(await loadPassages("birthday-party", { number: 1 }, () => true)).toBeNull();
  await settle();
  expect(marks()).toEqual([{}, { suggestions: ["s"], left: ["s1"] }]);
});

it.each([
  ["an expired sign-in", redirected, redirected, false],
  ["a 403", () => new Response(null, { status: 403 }), () => Response.json(me), true],
  ["a redirect with the session still found", redirected, () => Response.json(me), true],
])("says whether the suggestion read was really refused: %s", async (_, read, whoami, refused) => {
  await loadSession(async () => Response.json(me));
  answer(read, whoami);
  const failure = await loadSuggestionActivity("birthday-party", [1], new AbortController().signal).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(SuggestionActivityDenied);
  expect((failure as SuggestionActivityDenied).refused).toBe(refused);
});

it("puts the answers of several requests together, and names authorless proposals only where the answer does", async () => {
  session.set({ name: "Chair", admin: false, roles: { "birthday-party": "chair" } });
  const row = { number: 51, suggestionId: "s", open: true, disposition: "open" };
  const answers: { items: object[]; ownComments: number[]; authorless?: number[] }[] = [
    { items: [], ownComments: [7], authorless: [2] },
    { items: [row], ownComments: [9], authorless: [] },
  ];
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(answers[new URL(url, "https://example.org").searchParams.get("numbers") === "51" ? 1 : 0]),
  );
  const numbers = Array.from({ length: 51 }, (_, index) => index + 1);
  const read = () => loadPrivateActivity("birthday-party", numbers, new AbortController().signal);
  const whole = (await read())!;
  expect([...whole.ownComments]).toEqual([7, 9]);
  expect([...whole.authorless!]).toEqual([2]);
  expect(whole.byNumber.get(51)).toEqual([{ id: "s", open: true, disposition: "open" }]);
  expect(await loadSuggestionActivity("birthday-party", numbers, new AbortController().signal)).toEqual(whole.byNumber);
  answers.forEach((a) => delete a.authorless);
  expect(await read()).not.toHaveProperty("authorless");
});
