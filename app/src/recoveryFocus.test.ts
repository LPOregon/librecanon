import { beforeEach, describe, expect, it, vi } from "vitest";
import { recoveryFocus } from "./recoveryFocus";

const button = () => ({ focus: vi.fn(), }) as unknown as HTMLElement;

describe("recoveryFocus", () => {
  beforeEach(() => vi.stubGlobal("document", { querySelector: () => null }));
  it("focuses once when a recovery first appears and the screen is idle", () => {
    const f = recoveryFocus(null);
    const b = button();
    f("pending", b, true);
    f("uncertain", b, true);
    expect(b.focus).not.toHaveBeenCalled(); // busy
    f("uncertain", b, false);
    f("uncertain", b, false);
    expect(b.focus).toHaveBeenCalledTimes(1);
  });
  it("does not steal focus on a remount that starts mid-recovery, but does after a new one", () => {
    const f = recoveryFocus("uncertain");
    const b = button();
    f("uncertain", b, false);
    expect(b.focus).not.toHaveBeenCalled();
    f(null, undefined, false);
    f("refresh", b, false);
    expect(b.focus).toHaveBeenCalledTimes(1);
  });
  it("leaves the focus to the open sheet when its button is behind it", () => {
    vi.stubGlobal("document", { querySelector: () => ({ contains: () => false }) });
    const f = recoveryFocus(null);
    const b = button();
    f("uncertain", b, false);
    expect(b.focus).not.toHaveBeenCalled();
  });
});
