import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchPassage, type WatchEnv } from "./passageUpdates";

function env() {
  let visible = true;
  let online = true;
  const wake = new Set<() => void>();
  const e: WatchEnv = { visible: () => visible, online: () => online, listen: (fn) => (wake.add(fn), () => wake.delete(fn)) };
  return { e, set: (v: boolean, o: boolean) => { visible = v; online = o; wake.forEach((f) => f()); }, listeners: () => wake.size };
}
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("watchPassage", () => {
  it("reads nothing before 10 s, then once", async () => {
    const read = vi.fn(async () => {});
    const { e } = env();
    watchPassage(read, e);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("never has two reads in flight: a tick, a visibility change and a reconnect during one read coalesce", async () => {
    const slow = deferred();
    const read = vi.fn(() => slow.promise);
    const { e, set } = env();
    watchPassage(read, e);
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(30_000);
    set(true, true);
    expect(read).toHaveBeenCalledTimes(1);
    slow.resolve();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("pauses when hidden or offline and catches up at once on return", async () => {
    const read = vi.fn(async () => {});
    const { e, set } = env();
    watchPassage(read, e);
    set(false, true);
    await vi.advanceTimersByTimeAsync(60_000);
    set(true, false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).not.toHaveBeenCalled();
    set(true, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("a failed read is retried on the next schedule, without a reload", async () => {
    const read = vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue(undefined);
    const { e } = env();
    watchPassage(read, e);
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("closing mid-read stops the timer and the listeners, and the late response is told it is no longer wanted", async () => {
    const slow = deferred();
    let alive: () => boolean = () => true;
    const read = vi.fn((a: () => boolean) => { alive = a; return slow.promise; });
    const { e, listeners } = env();
    const stop = watchPassage(read, e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(alive()).toBe(true);
    stop();
    expect(alive()).toBe(false);
    expect(listeners()).toBe(0);
    slow.resolve();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("closing and reopening leaves exactly one timer running", async () => {
    const read = vi.fn(async () => {});
    const { e } = env();
    watchPassage(read, e)();
    watchPassage(read, e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
