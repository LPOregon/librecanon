import { describe, expect, it } from "vitest";
import { refusalText, send, WriteUncertain } from "./client";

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

describe("refusalText", () => {
  it("speaks plainly for a known code and never repeats an unknown one", () => {
    expect(refusalText({ status: 409, error: "locked" })).toMatch(/consideration/);
    expect(refusalText({ status: 418, error: "<script>" })).toBe("The change was refused (418).");
  });
});
