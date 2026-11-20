import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ loadVersion: vi.fn(), checkVersion: vi.fn(), refreshSnapshot: vi.fn() }));
vi.mock("./snapshot", () => ({ loadVersion: mocks.loadVersion, checkVersion: mocks.checkVersion }));
vi.mock("./state", async (original) => ({ ...(await original<typeof import("./state")>()), refreshSnapshot: mocks.refreshSnapshot }));

import { writeRecovery } from "./state";
import { loadRoster, refusalText, saveWrite, send, WriteUncertain, type Outcome } from "./client";

const answer = (status: number, body: unknown, over: Partial<{ redirected: boolean; type: string }> = {}) =>
  (async () => {
    const res = new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": over.type ?? "application/json" } });
    if (over.redirected) Object.defineProperty(res, "redirected", { value: true });
    return res;
  }) as typeof fetch;

describe("send", () => {
  it("posts JSON and returns what a 2xx says", async () => {
    let seen: RequestInit | undefined;
    const out = await send("/api/comment", { set: "lpo", number: 7, body: "hi" }, (async (_u, init) => {
      seen = init;
      return new Response(JSON.stringify({ ok: true, dataVersion: 4 }), { status: 201, headers: { "content-type": "application/json" } });
    }) as typeof fetch);
    expect(out).toEqual({ ok: true, status: 201, data: { ok: true, dataVersion: 4 } });
    expect(seen?.method).toBe("POST");
    expect(JSON.parse(String(seen?.body))).toEqual({ set: "lpo", number: 7, body: "hi" });
  });
  it("returns a 4xx as a refusal with its code and problems, never as an error", async () => {
    const out = await send("/api/x", {}, answer(409, { error: "stale-revision" }));
    expect(out).toEqual({ ok: false, refusal: { status: 409, error: "stale-revision" } });
    const list = await send("/api/x", {}, answer(400, { error: "invalid-set", problems: ["a", 3, "b"] }));
    expect(list).toEqual({ ok: false, refusal: { status: 400, error: "invalid-set", problems: ["a", "b"] } });
  });
  it("treats a 503 that says nothing was attempted as a refusal, and any other 503 as unknown", async () => {
    expect(await send("/api/members", {}, answer(503, { error: "access-not-configured" }))).toEqual({ ok: false, refusal: { status: 503, error: "access-not-configured" } });
    await expect(send("/api/members", {}, answer(503, { error: "unavailable" }))).rejects.toBeInstanceOf(WriteUncertain);
  });
  it("throws WriteUncertain when the result cannot be known: network, 5xx, redirect, not JSON", async () => {
    await expect(send("/api/x", {}, (async () => { throw new Error("offline"); }) as typeof fetch)).rejects.toBeInstanceOf(WriteUncertain);
    await expect(send("/api/x", {}, answer(503, { error: "unavailable" }))).rejects.toBeInstanceOf(WriteUncertain);
    await expect(send("/api/x", {}, answer(200, { ok: true }, { redirected: true }))).rejects.toBeInstanceOf(WriteUncertain);
    await expect(send("/api/x", {}, answer(200, "<html>login</html>", { type: "text/html" }))).rejects.toBeInstanceOf(WriteUncertain);
    await expect(send("/api/x", {}, answer(201, "[]"))).rejects.toBeInstanceOf(WriteUncertain);
  });
  it("reads the Worker's own 401 as signed out, whatever its code", async () => {
    expect(await send("/api/x", {}, answer(401, { error: "expired" }))).toEqual({ ok: false, refusal: { status: 401, error: "signed-out" } });
  });
  it("reads a non-JSON 401 or 403 as the person being signed out, which is a refusal and keeps the draft", async () => {
    expect(await send("/api/x", {}, answer(401, "no", { type: "text/plain" }))).toEqual({ ok: false, refusal: { status: 401, error: "signed-out" } });
  });
});

describe("loadRoster", () => {
  it("asks for the set, uncached, and returns the people the Worker lists", async () => {
    let seen = "";
    const out = await loadRoster("my set/1", (async (u) => {
      seen = String(u);
      return new Response(JSON.stringify({ people: [{ id: 3, name: "Pat", admin: false, role: "member" }, { id: 4, name: "Sam", admin: true, role: null }, { id: "x", name: "Bad" }, "junk"] }), { headers: { "content-type": "application/json" } });
    }) as typeof fetch);
    expect(seen).toBe("/api/members?set=my%20set%2F1");
    expect(out).toEqual({ ok: true, people: [{ id: 3, name: "Pat", admin: false, role: "member" }, { id: 4, name: "Sam", admin: true, role: null }] });
  });
  it("reports a refusal with its code, a login redirect as signed out, and anything it cannot read as no answer", async () => {
    expect(await loadRoster("s", answer(403, { error: "forbidden" }))).toEqual({ ok: false, refusal: { status: 403, error: "forbidden" } });
    expect(await loadRoster("s", answer(200, "<html>", { redirected: true, type: "text/html" }))).toEqual({ ok: false, refusal: { status: 401, error: "signed-out" } });
    expect(await loadRoster("s", answer(200, "<html>", { type: "text/html" }))).toEqual({ ok: false, refusal: null });
    expect(await loadRoster("s", answer(200, { nope: 1 }))).toEqual({ ok: false, refusal: null });
    expect(await loadRoster("s", (async () => { throw new Error("offline"); }) as typeof fetch)).toEqual({ ok: false, refusal: null });
  });
});

describe("refusalText", () => {
  it("speaks plainly for a known code and never repeats an unknown one", () => {
    expect(refusalText({ status: 409, error: "locked" })).toMatch(/consideration/);
    expect(refusalText({ status: 418, error: "<script>" })).toBe("The change was refused (418).");
  });
});

describe("saveWrite", () => {
  const ok: Outcome = { ok: true, status: 200, data: { id: "7" } };
  beforeEach(() => {
    mocks.loadVersion.mockReset().mockResolvedValue({});
    mocks.checkVersion.mockReset().mockReturnValue(true);
    mocks.refreshSnapshot.mockReset().mockResolvedValue({});
    writeRecovery.set(null);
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
  it("holds writeRecovery at pending while in flight and clears it after a confirmed, read save", async () => {
    let during: unknown;
    expect(await saveWrite(async () => { during = writeRecovery.get(); return ok; })).toMatchObject({ kind: "saved" });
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
    await expect(saveWrite(async () => { throw new Error("prep"); })).rejects.toThrow("prep");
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
    const request = vi.fn(async (): Promise<Outcome> => { throw new WriteUncertain(); });
    const onConfirmed = vi.fn();
    expect(await saveWrite(request, onConfirmed)).toEqual({ kind: "uncertain" });
    expect(writeRecovery.get()).toBe("uncertain");
    expect(request).toHaveBeenCalledTimes(1);
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
  });
  it("lets a preparation error reach the caller, with no read and no confirmation", async () => {
    const onConfirmed = vi.fn();
    await expect(saveWrite(async () => { throw new Error("Write at least one section."); }, onConfirmed)).rejects.toThrow("Write at least one section.");
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
  });
  it("still reports a confirmed save when the confirmation callback throws", async () => {
    expect(await saveWrite(async () => ok, () => { throw new Error("boom"); })).toEqual({ kind: "saved", data: { id: "7" } });
    expect(mocks.refreshSnapshot).toHaveBeenCalledTimes(1);
  });
  it("confirms once before one refresh, whether the refresh succeeds or fails", async () => {
    const order: string[] = [];
    mocks.refreshSnapshot.mockImplementation(async () => { order.push("refresh"); });
    const request = vi.fn(async () => ok);
    expect(await saveWrite(request, () => order.push("confirmed"))).toEqual({ kind: "saved", data: { id: "7" } });
    expect(order).toEqual(["confirmed", "refresh"]);
    expect(request).toHaveBeenCalledTimes(1);

    order.length = 0;
    mocks.refreshSnapshot.mockImplementation(async () => { order.push("refresh"); throw new Error("down"); });
    expect(await saveWrite(request, () => order.push("confirmed"))).toEqual({ kind: "saved-refresh-failed", data: { id: "7" } });
    expect(order).toEqual(["confirmed", "refresh"]);
    expect(writeRecovery.get()).toBe("refresh");
    expect(mocks.refreshSnapshot).toHaveBeenCalledTimes(2);
  });
});
