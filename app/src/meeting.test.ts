import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../core/snapshot", async (actual) => ({ ...(await actual<object>()), isWorkerSnapshot: () => true }));
const send = vi.hoisted(() => vi.fn());
vi.mock("../core/client", () => ({ send }));

const { echoMeeting, keepMeeting } = await import("./meeting");
const KEY = "librecanon/meeting/owner/mini";
const kept = (cur: string, until?: number) => JSON.stringify({ since: 1, items: [cur], cur, ...(until && { until }) });
const sent = () => send.mock.calls.map((c) => (c[1] as { item: string | null }).item);
const stored = new Map<string, string>();

beforeEach(() => {
  vi.useFakeTimers();
  stored.clear();
  send.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("echoMeeting", () => {
  it("sends only where the chair settles, and an End at once", async () => {
    stored.set(KEY, kept("A"));
    echoMeeting(KEY, "A");
    stored.set(KEY, kept("B"));
    echoMeeting(KEY, "B");
    await vi.advanceTimersByTimeAsync(1000);
    stored.set(KEY, kept("B", 9));
    echoMeeting(KEY, null);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent()).toEqual(["B", null]);
  });
  it("does not undo an End another tab made while it waited", async () => {
    echoMeeting(KEY, "A");
    stored.set(KEY, kept("A", 9));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent()).toEqual([null]);
  });
  it("holds a second send until a slow first one is done", async () => {
    let done!: (v: { ok: boolean }) => void;
    send.mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    stored.set(KEY, kept("A"));
    echoMeeting(KEY, "A");
    await vi.advanceTimersByTimeAsync(1000);
    stored.set(KEY, kept("A", 9));
    echoMeeting(KEY, null);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent()).toEqual(["A"]);
    done({ ok: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent()).toEqual(["A", null]);
  });
  it("retries with what is kept by then", async () => {
    send.mockRejectedValueOnce(new Error("offline"));
    stored.set(KEY, kept("A"));
    echoMeeting(KEY, "A");
    await vi.advanceTimersByTimeAsync(1000);
    stored.set(KEY, kept("B"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent()).toEqual(["A", "B"]);
  });
  it("tries a failed send once more, and no more", async () => {
    send.mockRejectedValue(new Error("offline"));
    echoMeeting(KEY, null);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent()).toEqual([null, null]);
  });
  it("sends what is held in memory when storage refuses it", async () => {
    stored.set(KEY, kept("A"));
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: () => {
        throw new Error("full");
      },
    });
    keepMeeting(KEY, { since: 1, items: ["B"], cur: "B", day: "2026-01-01" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent()).toEqual(["B"]);
  });
});
