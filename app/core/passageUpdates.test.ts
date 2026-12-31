import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { meetingOn, noteVersion, watchPassage, type WatchEnv } from "./passageUpdates";

function env() {
  let visible = true;
  let online = true;
  const wake = new Set<() => void>();
  const focused = new Set<() => void>();
  const e: WatchEnv = {
    visible: () => visible,
    online: () => online,
    listen: (back, focus) => (wake.add(back), focused.add(focus), () => void (wake.delete(back), focused.delete(focus))),
  };
  return {
    e,
    set: (v: boolean, o: boolean) => {
      visible = v;
      online = o;
      wake.forEach((f) => f());
    },
    focus: () => focused.forEach((f) => f()),
    listeners: () => wake.size + focused.size,
  };
}
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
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
    const read = vi.fn((a: () => boolean) => {
      alive = a;
      return slow.promise;
    });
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

  it("keeps the 10 s pace while a meeting is on, and slows only when it has been over for a while", async () => {
    const read = vi.fn(async () => {});
    const stop = watchPassage(read, env().e);
    await vi.advanceTimersByTimeAsync(900_000);
    read.mockClear();
    meetingOn(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_800_000);
    expect(read).toHaveBeenCalledTimes(181);
    read.mockClear();
    meetingOn(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(600_000);
    read.mockClear();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(read).toHaveBeenCalledTimes(5);
    stop();
  });

  it("focus on the window brings a backed-off watcher to 10 s without reading at once", async () => {
    const read = vi.fn(async () => {});
    const { e, focus } = env();
    const stop = watchPassage(read, e);
    await vi.advanceTimersByTimeAsync(900_000);
    read.mockClear();
    focus();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(1);
    // At 10 s already: focus does not put the next read off.
    await vi.advanceTimersByTimeAsync(5_000);
    focus();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });

  it("backs off after five quiet minutes, doubling to 60 s, and a newer data_version or a return brings 10 s back", async () => {
    const read = vi.fn(async () => {});
    const { e, set } = env();
    const stop = watchPassage(read, e);
    const readsAfter = async (ms: number) => {
      read.mockClear();
      await vi.advanceTimersByTimeAsync(ms);
      return read.mock.calls.length;
    };
    expect(await readsAfter(300_000)).toBe(30);
    expect(await readsAfter(20_000)).toBe(1);
    expect(await readsAfter(40_000)).toBe(1);
    expect(await readsAfter(60_000)).toBe(1);
    expect(await readsAfter(600_000)).toBe(10);
    // A newer version cuts the long wait short; the same or an older one does not.
    noteVersion(7);
    expect(await readsAfter(10_000)).toBe(1);
    await vi.advanceTimersByTimeAsync(900_000);
    noteVersion(7);
    noteVersion(6);
    expect(await readsAfter(10_000)).toBe(0);
    // A return to the tab reads at once and polls at 10 s again.
    read.mockClear();
    set(true, true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });
});
