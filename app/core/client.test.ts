import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ loadVersion: vi.fn(), checkVersion: vi.fn(), refreshSnapshot: vi.fn() }));
vi.mock("./snapshot", () => ({
  loadVersion: mocks.loadVersion,
  loadSnapshot: () => Promise.reject(new Error("offline")),
  checkVersion: mocks.checkVersion,
}));
vi.mock("./state", async (original) => ({ ...(await original<typeof import("./state")>()), refreshSnapshot: mocks.refreshSnapshot }));

import { accessRefused, writeRecovery } from "./state";
import { clearBrowserSession, session } from "./session";
import {
  acceptRationale,
  declineRationale,
  loadRationales,
  loadReview,
  loadReviewConfig,
  loadCommittee,
  loadRoster,
  readFiling,
  refusalText,
  requestReview,
  saveWrite,
  send,
  submitRationale,
  testReviewConnection,
  writeNamed,
  WriteUncertain,
  type Outcome,
} from "./client";
import { RECOMMEND_A_REPORT } from "./decision";

const answer = (status: number, body: unknown, over: Partial<{ type: string }> = {}) =>
  (async () => {
    const res = new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": over.type ?? "application/json" },
    });
    return res;
  }) as typeof fetch;

const accessRedirect: typeof fetch = async (_url, init) => {
  expect(init?.redirect).toBe("manual");
  return Object.defineProperties(new Response(), {
    type: { value: "opaqueredirect" },
    status: { value: 0 },
    ok: { value: false },
  });
};

it("only treats a valid empty filing check as absent", async () => {
  const read = (reply: typeof fetch) => readFiling("mini", "key", "owner", reply);
  for (const reply of [answer(503, {}), accessRedirect, answer(200, "{"), answer(200, {}), answer(200, { filing: { number: -1 } })])
    await expect(read(reply)).rejects.toThrow();
  await expect(
    read(async (url, init) => {
      expect(url).toBe("/api/filing?set=mini");
      expect(new Headers(init?.headers).get("x-librecanon-filing-key")).toBe("key");
      return answer(200, { filing: null })(url, init);
    }),
  ).resolves.toBeNull();
});

// Every request here is a signed-in person's, unless its test says otherwise.
beforeEach(() => session.set({ name: "A", roles: {}, admin: true, activityOwner: "a".repeat(64) }));
afterEach(() => session.set(null));

describe("send", () => {
  it("asks for nothing with no session held", async () => {
    session.set(null);
    const fetched = vi.fn<typeof fetch>();
    expect(await send("/api/x", {}, fetched)).toEqual({ ok: false, refusal: { status: 401, error: "signed-out" } });
    expect(await requestReview("birthday-party", 1, 2, fetched)).toMatchObject({ ok: false });
    expect(await testReviewConnection("m", fetched)).toMatchObject({ ok: false });
    expect(fetched).not.toHaveBeenCalled();
  });
  it("posts JSON and returns what a 2xx says", async () => {
    let seen: RequestInit | undefined;
    const out = await send("/api/comment", { set: "birthday-party", number: 7, body: "hi" }, (async (_u, init) => {
      seen = init;
      return new Response(JSON.stringify({ ok: true, dataVersion: 4 }), { status: 201, headers: { "content-type": "application/json" } });
    }) as typeof fetch);
    expect(out).toEqual({ ok: true, status: 201, data: { ok: true, dataVersion: 4 } });
    expect(seen?.method).toBe("POST");
    expect(seen?.redirect).toBe("manual");
    expect(JSON.parse(String(seen?.body))).toEqual({ set: "birthday-party", number: 7, body: "hi" });
  });
  it("returns a 4xx as a refusal with its code and problems, never as an error", async () => {
    const out = await send("/api/x", {}, answer(409, { error: "stale-revision" }));
    expect(out).toEqual({ ok: false, refusal: { status: 409, error: "stale-revision" } });
    const list = await send("/api/x", {}, answer(400, { error: "invalid-set", problems: ["a", 3, "b"] }));
    expect(list).toEqual({ ok: false, refusal: { status: 400, error: "invalid-set", problems: ["a", "b"] } });
  });
  it("treats a 503 that says nothing was attempted as a refusal, and any other 503 as unknown", async () => {
    expect(await send("/api/members", {}, answer(503, { error: "access-not-configured" }))).toEqual({
      ok: false,
      refusal: { status: 503, error: "access-not-configured" },
    });
    await expect(send("/api/members", {}, answer(503, { error: "unavailable" }))).rejects.toBeInstanceOf(WriteUncertain);
  });
  it("throws WriteUncertain when the result cannot be known: network, 5xx, not JSON", async () => {
    await expect(
      send("/api/x", {}, (async () => {
        throw new Error("offline");
      }) as typeof fetch),
    ).rejects.toBeInstanceOf(WriteUncertain);
    await expect(send("/api/x", {}, answer(503, { error: "unavailable" }))).rejects.toBeInstanceOf(WriteUncertain);
    await expect(send("/api/x", {}, answer(200, "<html>login</html>", { type: "text/html" }))).rejects.toBeInstanceOf(WriteUncertain);
    await expect(send("/api/x", {}, answer(201, "[]"))).rejects.toBeInstanceOf(WriteUncertain);
  });
  it("reads the Worker's own 401 as signed out, whatever its code", async () => {
    expect(await send("/api/x", {}, answer(401, { error: "expired" }))).toEqual({
      ok: false,
      refusal: { status: 401, error: "signed-out" },
    });
  });
  it("reads a non-JSON 401 or 403 as the person being signed out, which is a refusal and keeps the draft", async () => {
    expect(await send("/api/x", {}, answer(401, "no", { type: "text/plain" }))).toEqual({
      ok: false,
      refusal: { status: 401, error: "signed-out" },
    });
  });
});

describe("loadCommittee", () => {
  it("keeps name and role of the people with a role, from the full or the reduced roster, and is null when refused", async () => {
    const reply = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as typeof fetch;
    const full = {
      people: [{ id: 1, name: "Chris", admin: true, role: "chair" }, { id: 2, name: "Sam", admin: true, role: null }, "junk"],
    };
    expect(await loadCommittee("mini", reply(200, full))).toEqual([{ name: "Chris", role: "chair" }]);
    expect(await loadCommittee("mini", reply(200, { people: [{ name: "Pat", role: "member" }] }))).toEqual([
      { name: "Pat", role: "member" },
    ]);
    expect(await loadCommittee("mini", reply(403, { error: "forbidden" }))).toBeNull();
    expect(await loadCommittee("mini", reply(200, { nope: 1 }))).toBeNull();
  });
});

describe("loadRoster", () => {
  it("asks for the whole instance when there is no set", async () => {
    let seen = "";
    await loadRoster("", (async (u) => {
      seen = String(u);
      return new Response(JSON.stringify({ people: [] }), { headers: { "content-type": "application/json" } });
    }) as typeof fetch);
    expect(seen).toBe("/api/members");
  });

  it("asks for the set, uncached, and returns the people the Worker lists", async () => {
    let seen = "";
    const out = await loadRoster("my set/1", (async (u) => {
      seen = String(u);
      return new Response(
        JSON.stringify({
          people: [
            { id: 3, name: "Pat", admin: false, role: "member" },
            { id: 4, name: "Sam", admin: true, role: null },
            { id: "x", name: "Bad" },
            "junk",
          ],
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch);
    expect(seen).toBe("/api/members?set=my%20set%2F1");
    expect(out).toEqual({
      ok: true,
      people: [
        { id: 3, name: "Pat", admin: false, role: "member" },
        { id: 4, name: "Sam", admin: true, role: null },
      ],
      drift: null,
    });
  });
  it("passes on the sign-in list's out-of-step marker, and drops one it cannot read while keeping the people", async () => {
    const pat = { id: 3, name: "Pat", admin: false, role: "member" };
    expect(await loadRoster("s", answer(200, { people: [pat], drift: { since: "2026-11-01T00:00:00.000Z", step: "missing" } }))).toEqual({
      ok: true,
      people: [pat],
      drift: { since: "2026-11-01T00:00:00.000Z", step: "missing" },
    });
    for (const drift of [
      { since: 3, step: "missing" },
      { since: "2026-11-01T00:00:00.000Z" },
      "junk",
      { since: "not a date", step: "tidy" },
    ])
      expect(await loadRoster("s", answer(200, { people: [pat], drift }))).toEqual({ ok: true, people: [pat], drift: null });
  });
  it("passes on the updater's notice, and drops one it cannot read while keeping the people", async () => {
    const pat = { id: 3, name: "Pat", admin: false, role: "member" };
    const update = { notice: "rolled back", version: "v1.2.0", at: "2026-12-08T04:00:00.000Z" };
    expect(await loadRoster("s", answer(200, { people: [pat], drift: null, update }))).toEqual({
      ok: true,
      people: [pat],
      drift: null,
      update,
    });
    const noVersion = { ...update, notice: "failing", version: null };
    expect(await loadRoster("s", answer(200, { people: [pat], update: noVersion }))).toEqual({
      ok: true,
      people: [pat],
      drift: null,
      update: noVersion,
    });
    const stopped = { ...update, notice: "stopped" };
    expect(await loadRoster("s", answer(200, { people: [pat], update: stopped }))).toMatchObject({ update: stopped });
    for (const bad of [
      null,
      "junk",
      { ...update, notice: "other" },
      { ...update, at: 3 },
      { ...update, at: "yesterday" },
      { ...update, version: 3 },
    ])
      expect(await loadRoster("s", answer(200, { people: [pat], update: bad }))).toEqual({ ok: true, people: [pat], drift: null });
    // only the three fields come through: a key the Worker does not send is never kept
    expect(await loadRoster("s", answer(200, { people: [pat], update: { ...update, extra: "<b>x</b>" } }))).toEqual({
      ok: true,
      people: [pat],
      drift: null,
      update,
    });
  });
  it("reports a refusal with its code, a login redirect as signed out, and anything it cannot read as no answer", async () => {
    expect(await loadRoster("s", answer(403, { error: "forbidden" }))).toEqual({ ok: false, refusal: { status: 403, error: "forbidden" } });
    expect(await loadRoster("s", answer(403, "<html>Denied</html>", { type: "text/html" }))).toEqual({
      ok: false,
      refusal: { status: 403, error: "forbidden" },
    });
    expect(await loadRoster("s", accessRedirect)).toEqual({ ok: false, refusal: { status: 401, error: "signed-out" } });
    expect(await loadRoster("s", answer(200, "<html>", { type: "text/html" }))).toEqual({ ok: false, refusal: null });
    expect(await loadRoster("s", answer(200, { nope: 1 }))).toEqual({ ok: false, refusal: null });
    expect(
      await loadRoster("s", (async () => {
        throw new Error("offline");
      }) as typeof fetch),
    ).toEqual({ ok: false, refusal: null });
  });
});

describe("report rationales", () => {
  const view = {
    dataVersion: 3,
    decision: "7",
    revision: 2,
    headings: ["Justification"],
    current: { Justification: "4" },
    canSubmit: true,
    canAccept: false,
    rationales: [],
  };
  it("reads the committee view, and treats signed out, no role and gone as nothing to show", async () => {
    let seen = "";
    expect(
      await loadRationales(
        "birthday-party",
        12,
        (async (u) => (
          (seen = String(u)),
          new Response(JSON.stringify(view), { headers: { "content-type": "application/json" } })
        )) as typeof fetch,
      ),
    ).toEqual(view);
    expect(seen).toBe("/api/report-rationales?set=birthday-party&number=12");
    for (const status of [401, 403, 404]) expect(await loadRationales("birthday-party", 12, answer(status, { error: "x" }))).toBeNull();
    expect(await loadRationales("birthday-party", 12, accessRedirect)).toBeNull();
    await expect(loadRationales("birthday-party", 12, answer(503, { error: "unavailable" }))).rejects.toThrow();
    await expect(loadRationales("birthday-party", 12, answer(200, { nope: 1 }))).rejects.toThrow();
  });
  it("binds a submission to the decision, revision and acceptance it was written against, and an acceptance to what was reviewed", async () => {
    const bodies: unknown[] = [];
    const capture = (async (_u: unknown, init?: RequestInit) => (
      bodies.push(JSON.parse(String(init?.body))),
      new Response("{}", { status: 201, headers: { "content-type": "application/json" } })
    )) as typeof fetch;
    const real = globalThis.fetch;
    globalThis.fetch = capture;
    try {
      await submitRationale("birthday-party", 12, view, "Justification", "Because.");
      await acceptRationale("birthday-party", 12, {
        id: "9",
        heading: "Justification",
        text: "Because.",
        decision: "7",
        revision: 2,
        submittedBy: "Sam",
        submittedAt: "t",
        state: "pending",
      });
      await declineRationale("birthday-party", 12, {
        id: "10",
        heading: "Justification",
        text: "Not this.",
        decision: "7",
        revision: 2,
        submittedBy: "Sam",
        submittedAt: "t",
        state: "pending",
      });
    } finally {
      globalThis.fetch = real;
    }
    expect(bodies).toEqual([
      { set: "birthday-party", decision: 7, revision: 2, heading: "Justification", expected: 4, text: "Because." },
      { set: "birthday-party", id: 9, decision: 7, revision: 2 },
      { set: "birthday-party", id: 10, decision: 7, revision: 2 },
    ]);
  });
});

describe("machine review", () => {
  const view = { state: "done", model: "m", revs: { "1": 2 }, text: "ok", reason: null, startedAt: "t", finishedAt: "t" };
  it("reads a review, and treats signed out, no role, gone and an Access redirect as nothing to show", async () => {
    let seen = "";
    const read = { enabled: true, runnable: true, review: view, stale: false };
    expect(
      await loadReview(
        "birthday-party",
        3,
        (async (u) => (
          (seen = String(u)),
          new Response(JSON.stringify(read), { headers: { "content-type": "application/json" } })
        )) as typeof fetch,
      ),
    ).toEqual(read);
    expect(seen).toBe("/api/review?set=birthday-party&number=3");
    for (const status of [401, 403, 404]) expect(await loadReview("birthday-party", 3, answer(status, { error: "x" }))).toBeNull();
    expect(await loadReview("birthday-party", 3, accessRedirect)).toBeNull();
    await expect(loadReview("birthday-party", 3, answer(200, "<html>", { type: "text/html" }))).rejects.toThrow();
  });
  it("runs a review with the revisions seen, and says plainly what refused it", async () => {
    let body: unknown;
    const ok = (async (_u: unknown, init?: RequestInit) => (
      (body = JSON.parse(String(init?.body))),
      new Response(JSON.stringify({ ok: true, review: view }), { status: 201, headers: { "content-type": "application/json" } })
    )) as typeof fetch;
    expect(await requestReview("birthday-party", 1, 2, ok)).toEqual({ ok: true, review: view });
    expect(body).toEqual({ set: "birthday-party", number: 1, expectedRev: 2 });
    expect(await requestReview("birthday-party", 1, 2, accessRedirect)).toEqual({
      ok: false,
      message: "You are signed out. Sign in again.",
    });
    expect(await requestReview("birthday-party", 1, 2, answer(429, { error: "review-person-limit" }))).toEqual({
      ok: false,
      message: "You have reached your hourly review limit.",
    });
    expect(await requestReview("birthday-party", 1, 2, answer(413, { error: "review-too-large", chars: 212345, max: 200000 }))).toEqual({
      ok: false,
      message: "Too much text to review at once (212,345 of 200,000 characters).",
    });
    expect(await requestReview("birthday-party", 1, 2, answer(503, { error: "unavailable" }))).toMatchObject({ ok: false, reread: true });
  });
  it("names the signed-in person on the review POST, so the Worker can refuse a changed identity", async () => {
    const { session } = await import("./session");
    const owner = "c".repeat(64);
    session.set({ name: "Member", admin: false, roles: { "birthday-party": "member" }, activityOwner: owner });
    let headers: Record<string, string> | undefined;
    const seen = (async (_u: unknown, init?: RequestInit) => (
      (headers = init?.headers as Record<string, string>),
      new Response(JSON.stringify({ ok: true, review: view }), { status: 201, headers: { "content-type": "application/json" } })
    )) as typeof fetch;
    expect(await requestReview("birthday-party", 1, 2, seen)).toEqual({ ok: true, review: view });
    expect(headers?.["x-librecanon-owner"]).toBe(owner);
    session.set(null);
  });
  it("tests the connection outside the write path, and reads an Access redirect as signed out", async () => {
    expect(await testReviewConnection("m", answer(201, { ok: true, connected: false, reason: "refused-key", status: 401 }))).toEqual({
      ok: true,
      connected: false,
      reason: "refused-key",
      status: 401,
    });
    expect(await testReviewConnection("m", answer(201, { ok: true, connected: false, reason: "made-up" }))).toMatchObject({ ok: false });
    expect(await testReviewConnection("m", accessRedirect)).toEqual({
      ok: false,
      message: refusalText({ status: 401, error: "signed-out" }),
    });
    expect(writeRecovery.get()).toBeNull();
    expect(await loadReviewConfig(accessRedirect)).toBeNull();
  });
});

describe("refusalText", () => {
  it("speaks plainly for a known code and never repeats an unknown one", () => {
    expect(refusalText({ status: 409, error: "locked" })).toMatch(/vote is open/);
    expect(refusalText({ status: 409, error: "idea-behind" })).not.toMatch(/proposal|updated/);
    expect(refusalText({ status: 409, error: "target-behind" })).toBe(
      "This proposal is on an earlier text. It must be updated before wording can be suggested.",
    );
    expect(refusalText({ status: 409, error: "sign-in-busy" })).toBe(
      "Another change to the sign-in list is still running. Try again in a minute.",
    );
    expect(refusalText({ status: 400, error: "bad-yaml" })).toMatch(/aliases/);
    expect(refusalText({ status: 400, error: "bad-request" })).toMatch(/text-direction/);
    expect(refusalText({ status: 400, error: "bad-date" })).toMatch(/date.*clock/s);
    expect(refusalText({ status: 418, error: "<script>" })).toBe("The change was refused (418).");
  });
});

it("says why a minority report cannot be recommended, and keeps the other words for its other refusals", async () => {
  const said = async (path: string) => {
    const out = await send(path, {}, answer(409, { error: "minority-report" }));
    return out.ok ? "" : refusalText(out.refusal);
  };
  expect(await said("/api/status")).toBe(RECOMMEND_A_REPORT);
  expect(await said("/api/proposal/2/fold")).toBe("A minority report keeps the words its signers signed.");
});

describe("saveWrite", () => {
  const ok: Outcome = { ok: true, status: 200, data: { id: "7" } };
  beforeEach(() => {
    mocks.loadVersion.mockReset().mockResolvedValue({});
    mocks.checkVersion.mockReset().mockReturnValue(true);
    mocks.refreshSnapshot.mockReset().mockResolvedValue({});
    writeRecovery.set(null);
  });

  it("sends nothing with no session held: the Worker would record it as whoever Access names now", async () => {
    session.set(null);
    const request = vi.fn(async () => ok);
    expect(await saveWrite(request)).toEqual({ kind: "preflight-failed", message: "You are not signed in here. Sign in again to save." });
    expect(request).not.toHaveBeenCalled();
    expect(mocks.loadVersion).not.toHaveBeenCalled();
    expect(writeRecovery.get()).toBeNull();
  });

  it("sends no POST, confirms nothing and reads no snapshot when the version is incompatible, unavailable or rejected", async () => {
    const cases: Array<[() => void, string]> = [
      [() => mocks.checkVersion.mockReturnValue(false), "A newer version of this site is available — reload before saving."],
      [() => mocks.loadVersion.mockResolvedValue(null), "Couldn't check the current version. Try again."],
      [() => mocks.loadVersion.mockRejectedValue(new Error("offline")), "Couldn't check the current version. Try again."],
    ];
    for (const [arrange, message] of cases) {
      mocks.loadVersion.mockReset().mockResolvedValue({});
      mocks.checkVersion.mockReset().mockReturnValue(true);
      arrange();
      const request = vi.fn(async () => ok);
      const onConfirmed = vi.fn();
      expect(await saveWrite(request, onConfirmed)).toEqual({ kind: "preflight-failed", message });
      expect(request).not.toHaveBeenCalled();
      expect(onConfirmed).not.toHaveBeenCalled();
      expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
    }
  });
  it("treats an Access redirect between the version check and POST as a definite signed-out refusal", async () => {
    const onConfirmed = vi.fn();
    await expect(saveWrite(() => send("/api/comment", {}, accessRedirect), onConfirmed)).resolves.toEqual({
      kind: "refused",
      refusal: { status: 401, error: "signed-out" },
    });
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
    expect(writeRecovery.get()).toBeNull();
  });

  it("sends no POST when the version read is redirected or refused, and says the session ended only when the record read confirms it", async () => {
    const { SnapshotRefused } = await import("./snapshotRefused");
    for (const [status, confirmed, message] of [
      [0, true, "Your session has ended. Sign in again to save."],
      [403, true, "Your session has ended. Sign in again to save."],
      [0, false, "Couldn't check the current version. Try again."],
    ] as const) {
      accessRefused.set(false);
      mocks.refreshSnapshot.mockReset().mockImplementation(async () => {
        if (confirmed) accessRefused.set(true);
        return {};
      });
      mocks.loadVersion.mockReset().mockRejectedValue(new SnapshotRefused(status));
      const request = vi.fn(async () => ok);
      expect(await saveWrite(request)).toEqual({ kind: "preflight-failed", message });
      expect(request).not.toHaveBeenCalled();
      expect(mocks.refreshSnapshot).toHaveBeenCalledTimes(1);
      expect(writeRecovery.get()).toBeNull();
    }
    accessRefused.set(false);
  });
  it("holds writeRecovery at pending while in flight and clears it after a confirmed, read save", async () => {
    let during: unknown;
    expect(
      await saveWrite(async () => {
        during = writeRecovery.get();
        return ok;
      }),
    ).toMatchObject({ kind: "saved" });
    expect(during).toBe("pending");
    expect(writeRecovery.get()).toBeNull();
  });
  it("refuses to start a write while another is in flight or a recovery is open, and leaves the recovery as it was", async () => {
    for (const state of ["pending", "uncertain", "refresh"] as const) {
      writeRecovery.set(state);
      const request = vi.fn(async () => ok);
      expect((await saveWrite(request)).kind).toBe("preflight-failed");
      expect(request).not.toHaveBeenCalled();
      expect(writeRecovery.get()).toBe(state);
    }
  });
  it("returns writeRecovery to null when a write is refused, fails preflight or fails in preparation", async () => {
    await saveWrite(async (): Promise<Outcome> => ({ ok: false, refusal: { status: 409, error: "locked" } }));
    expect(writeRecovery.get()).toBeNull();
    await expect(
      saveWrite(async () => {
        throw new Error("prep");
      }),
    ).rejects.toThrow("prep");
    expect(writeRecovery.get()).toBeNull();
    mocks.checkVersion.mockReturnValue(false);
    await saveWrite(async () => ok);
    expect(writeRecovery.get()).toBeNull();
  });
  it("keeps a refusal's details and reads nothing", async () => {
    const refusal = { status: 400, error: "invalid-set", problems: ["a"] };
    const request = vi.fn(async (): Promise<Outcome> => ({ ok: false, refusal }));
    const onConfirmed = vi.fn();
    expect(await saveWrite(request, onConfirmed)).toEqual({ kind: "refused", refusal });
    expect(request).toHaveBeenCalledTimes(1);
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
  });
  it("reports an uncertain write without a second POST, a confirmation or a read", async () => {
    const request = vi.fn(async (): Promise<Outcome> => {
      throw new WriteUncertain();
    });
    const onConfirmed = vi.fn();
    expect(await saveWrite(request, onConfirmed)).toEqual({ kind: "uncertain" });
    expect(writeRecovery.get()).toBe("uncertain");
    expect(request).toHaveBeenCalledTimes(1);
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
  });
  it("names the proposal and the action of a write with no answer", () => {
    expect(writeNamed("/api/proposal/6/assign", { set: "s", to: "1" })).toEqual({ set: "s", number: 6, doing: "Assigning" });
    expect(writeNamed("/api/proposal/6/withdraw", { set: "s", action: "restore" })?.doing).toBe("Restoring");
    expect(writeNamed("/api/status", { set: "s", number: 6, event: "consider" })?.doing).toBe("Opening the vote on");
    expect(writeNamed("/api/comment", { set: "s", number: 6 })?.doing).toBe("Posting your comment on");
    expect(writeNamed("/api/comment/withdraw", { set: "s", id: 3 })).toBeNull();
    expect(writeNamed("/api/proposals", { set: "s" })).toBeNull();
  });
  it("lets a preparation error reach the caller, with no read and no confirmation", async () => {
    const onConfirmed = vi.fn();
    await expect(
      saveWrite(async () => {
        throw new Error("Write at least one section.");
      }, onConfirmed),
    ).rejects.toThrow("Write at least one section.");
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
  });
  it("still reports a confirmed save when the confirmation callback throws", async () => {
    expect(
      await saveWrite(
        async () => ok,
        () => {
          throw new Error("boom");
        },
      ),
    ).toEqual({ kind: "saved", data: { id: "7" } });
    expect(mocks.refreshSnapshot).toHaveBeenCalledTimes(1);
  });
  it("confirms once before one refresh, whether the refresh succeeds or fails", async () => {
    const order: string[] = [];
    mocks.refreshSnapshot.mockImplementation(async () => {
      order.push("refresh");
    });
    const request = vi.fn(async () => ok);
    expect(await saveWrite(request, () => order.push("confirmed"))).toEqual({ kind: "saved", data: { id: "7" } });
    expect(order).toEqual(["confirmed", "refresh"]);
    expect(request).toHaveBeenCalledTimes(1);

    order.length = 0;
    mocks.refreshSnapshot.mockImplementation(async () => {
      order.push("refresh");
      throw new Error("down");
    });
    expect(await saveWrite(request, () => order.push("confirmed"))).toEqual({ kind: "saved-refresh-failed", data: { id: "7" } });
    expect(order).toEqual(["confirmed", "refresh"]);
    expect(writeRecovery.get()).toBe("refresh");
    expect(mocks.refreshSnapshot).toHaveBeenCalledTimes(2);
  });

  it("keeps the first save's owner when a competing save is refused", async () => {
    const owner = "a".repeat(64);
    session.set({ name: "A", roles: {}, admin: true, activityOwner: owner });
    const fetchImpl: typeof fetch = async (_path, init) => {
      expect(new Headers(init?.headers).get("x-librecanon-owner")).toBe(owner);
      return Response.json({ id: "7" });
    };
    try {
      let finishVersion!: (value: object) => void;
      mocks.loadVersion.mockReturnValueOnce(
        new Promise<object>((resolve) => {
          finishVersion = resolve;
        }),
      );
      const first = saveWrite((post = send) => post("/api/comment", {}, fetchImpl));
      expect((await saveWrite(async () => ok)).kind).toBe("preflight-failed");
      session.set({ name: "B", roles: {}, admin: true, activityOwner: "b".repeat(64) });
      finishVersion({});
      expect((await first).kind).toBe("saved");
    } finally {
      session.set(null);
    }
  });

  it.each([false, true])("leaves the next session alone after a refresh with failure=%s", async (fails) => {
    mocks.refreshSnapshot.mockImplementationOnce(async () => {
      clearBrowserSession();
      writeRecovery.set("pending");
      if (fails) throw new Error("discarded read");
    });
    expect((await saveWrite(async () => ok)).kind).toBe("preflight-failed");
    expect(writeRecovery.get()).toBe("pending");
  });
});

describe("a save that outlives its session", () => {
  it("never frees the next session's lock or opens its recovery", async () => {
    const { clearBrowserSession } = await import("./session");
    mocks.loadVersion.mockResolvedValue({});
    mocks.checkVersion.mockReturnValue(true);
    writeRecovery.set(null);
    const out = await saveWrite(async () => {
      clearBrowserSession(undefined, undefined);
      writeRecovery.set("pending"); // the next session's own save
      throw new WriteUncertain();
    });
    expect(out.kind).toBe("preflight-failed");
    expect(writeRecovery.get()).toBe("pending");
    writeRecovery.set(null);
  });
});
