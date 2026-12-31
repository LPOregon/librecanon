import { describe, expect, it } from "vitest";
import type { RationaleRecord } from "../../core/snapshot";
import { boxText, changedUnder, mayStillHold, nothingToSend, ownWaiting } from "./rationaleBox";

const record = (over: Partial<RationaleRecord>): RationaleRecord => ({
  id: "1",
  heading: "Why",
  text: "Because.",
  decision: "1",
  revision: 1,
  submittedBy: "Pat",
  submittedAt: "2026-03-03T00:00:00Z",
  state: "pending",
  ...over,
});

describe("the report explanation box", () => {
  const voted = "Two thousand was set in 2009.";

  it("has nothing to send while it holds what prints, so the voted reason is never filed as a new text", () => {
    expect(boxText(undefined, undefined, voted)).toBe(voted);
    expect(nothingToSend(voted, undefined, voted)).toBe(true);
    expect(nothingToSend(`${voted}\n`, undefined, voted)).toBe(true);
    expect(nothingToSend(" ", undefined, voted)).toBe(true);
    expect(nothingToSend(`${voted} It is higher now.`, undefined, voted)).toBe(false);
  });

  it("opens on one's own waiting text after a send, which a second press does not replace with the old reason", () => {
    const own = ownWaiting([record({ text: "A new reason." })], "Why", "Pat");
    expect(own).toBe("A new reason.");
    expect(boxText(undefined, own, voted)).toBe("A new reason.");
    expect(nothingToSend("A new reason.", own, voted)).toBe(true);
    expect(nothingToSend(voted, own, voted)).toBe(true);
    expect(nothingToSend("A better reason.", own, voted)).toBe(false);
  });

  it("lets the chair send the printed text unchanged where the wording changed after it was written", () => {
    expect(nothingToSend(voted, undefined, voted, true)).toBe(false);
    expect(nothingToSend(voted, undefined, voted, false)).toBe(true);
    expect(nothingToSend(" ", undefined, voted, true)).toBe(true);
    expect(nothingToSend("A new reason.", "A new reason.", voted, true)).toBe(true);
  });

  it("offers that to nobody who cannot accept, over nobody's own waiting text, and only while the item is listed", () => {
    expect(mayStillHold(true, undefined, true)).toBe(true);
    expect(mayStillHold(false, undefined, true)).toBe(false);
    expect(mayStillHold(undefined, undefined, true)).toBe(false);
    expect(mayStillHold(true, "A new reason.", true)).toBe(false);
    expect(mayStillHold(true, undefined, false)).toBe(false);
  });

  it("opens on nobody else's text, nor on one no longer waiting or under another heading", () => {
    const others = [
      record({ submittedBy: "Sam" }),
      record({ state: "accepted" }),
      record({ state: "stale" }),
      record({ state: "declined" }),
      record({ heading: "How" }),
    ];
    expect(ownWaiting(others, "Why", "Pat")).toBeUndefined();
    expect(ownWaiting([record({})], "Why", undefined)).toBeUndefined();
  });

  it("says when the text above changed under words being typed", () => {
    expect(changedUnder("My note.", voted, voted)).toBe(false);
    expect(changedUnder("My note.", voted, "Another accepted reason.")).toBe(true);
    // A box nobody has typed in follows the record, and a sent draft is gone.
    expect(changedUnder(undefined, voted, "Another accepted reason.")).toBe(false);
    expect(boxText(undefined, undefined, "Another accepted reason.")).toBe("Another accepted reason.");
    expect(boxText("My note.", undefined, "Another accepted reason.")).toBe("My note.");
  });
});
