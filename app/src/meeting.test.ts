import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, test, vi } from "vitest";
import type { Snapshot } from "../core/snapshot";

vi.mock("../core/snapshot", async (actual) => ({ ...(await actual<object>()), isWorkerSnapshot: () => true }));
const send = vi.hoisted(() => vi.fn());
vi.mock("../core/client", () => ({ send }));

const { echoMeeting, keepMeeting, keepPresent, keptMeetings, newMeeting, presentIn, withPresent } = await import("./meeting");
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

describe("who was present", () => {
  const meeting = { since: 1, items: ["A"], cur: "A", day: "2026-12-30" };
  const set = { id: "mini", config: { statuses: [], documents: [] }, documents: [], proposals: [] } as unknown as Parameters<
    typeof newMeeting
  >[0];
  const line = () => presentIn(keptMeetings.get()[KEY]);
  beforeEach(() => {
    keptMeetings.set({});
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
      removeItem: (k: string) => void stored.delete(k),
    });
  });

  it("is kept with the meeting, through Resume, and goes with it", () => {
    keepMeeting(KEY, { ...meeting, cur: null, until: 9 });
    keepPresent(KEY, "Ruth, Dev in the chair");
    expect(presentIn(stored.get(KEY))).toBe("Ruth, Dev in the chair");
    keepMeeting(KEY, meeting); // Resume hands back what `readMeeting` gave it, which has no such line
    keepMeeting(KEY, { ...meeting, cur: null, until: 12 });
    expect(line()).toBe("Ruth, Dev in the chair");
    keepMeeting(KEY, null);
    expect(stored.has(KEY)).toBe(false);
    keepPresent(KEY, "typed in a tab that had not heard"); // dismissed in another tab
    expect(stored.has(KEY)).toBe(false);
  });
  it("starts empty with a new meeting", () => {
    keepMeeting(KEY, { ...meeting, cur: null, until: 9 });
    keepPresent(KEY, "Ruth");
    keepMeeting(KEY, newMeeting(set, "2026-12-31"));
    expect(line()).toBe("");
  });
  it("is plain text of 500 characters at most, whatever the browser holds", () => {
    expect(presentIn(JSON.stringify({ present: "Ru\u200bth\u202e" }))).toBe("Ruth");
    expect(presentIn(JSON.stringify({ present: "x".repeat(900) }))).toHaveLength(500);
    for (const raw of [null, undefined, "", "{", "null", "[]", JSON.stringify({ present: 7 })]) expect(presentIn(raw)).toBe("");
  });
  it("goes under the heading of the copied minutes, before the items", () => {
    expect(withPresent("For the minutes, 30 Dec 2026\n#A One: Recommended", " Ruth, Dev ")).toBe(
      "For the minutes, 30 Dec 2026\nPresent: Ruth, Dev\n#A One: Recommended",
    );
    for (const typed of ["present: Ruth", "Present were Ruth", "Ruth"])
      expect(withPresent("For the minutes", typed)).toBe("For the minutes\nPresent: Ruth");
    expect(withPresent("For the minutes", "present:")).toBe("For the minutes");
    expect(withPresent("For the minutes\n#A One", "  ")).toBe("For the minutes\n#A One");
  });
});

test("a meeting begins on no item, or on the one it was started on, with the agenda as it stands", () => {
  const file = new URL("../public/data/snapshot.json", import.meta.url);
  const set = (JSON.parse(readFileSync(file, "utf8")) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  const plain = newMeeting(set, "2026-12-30");
  expect(plain.cur).toBeNull();
  const third = plain.items[2]!;
  expect(newMeeting(set, "2026-12-30", third)).toEqual({ ...plain, cur: third });
  expect(newMeeting(set, "2026-12-30", "gone")).toEqual(plain);
});
