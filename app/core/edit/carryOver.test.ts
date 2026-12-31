import { describe, expect, it } from "vitest";
import { carryOver } from "./carryOver";
import { spliceRange } from "./split";

const old = ["# T", "", "## A", "", "One.", "Two.", "", "## B", "", "Three.", "Four."];
const put = (now: string[], { start, end, text }: { start: number; end: number; text: string }) => spliceRange(now, start, end, text);

describe("carryOver", () => {
  it("moves the words with their passage when the text changed elsewhere", () => {
    const now = [...old.slice(0, 4), "Zero.", ...old.slice(4)];
    const got = carryOver(old, now, { start: 9, end: 11, text: "Three. Five." });
    expect(got).toEqual({ start: 10, end: 12, text: "Three. Five.", fits: true });
    expect(put(now, got).slice(-2)).toEqual(["Three.", "Five."]);
  });
  it("takes in what changed beside the typed words", () => {
    const now = old.with(9, "Three and more.");
    expect(carryOver(old, now, { start: 9, end: 11, text: "Three. Five." })).toEqual({
      start: 9,
      end: 11,
      text: "Three and more. Five.",
      fits: true,
    });
  });
  it("keeps the typed words whole where the same words changed, and says so", () => {
    const now = old.with(10, "Six.");
    expect(carryOver(old, now, { start: 9, end: 11, text: "Three. Five." })).toEqual({
      start: 9,
      end: 11,
      text: "Three. Five.",
      fits: false,
    });
  });
  it("grows over a change that crosses the passage's edge, so nothing beside it is lost", () => {
    const now = [...old.slice(0, 9), "All of it.", "And more."];
    const got = carryOver(old, now, { start: 10, end: 11, text: "Five." });
    expect(got).toMatchObject({ start: 9, end: 11, text: "Three. Five.", fits: false });
  });
  it("keeps a new section an insertion where the lines around its place were rewritten as one, and says so", () => {
    // Between "Two." and "## B": both, and the blank lines, became one sentence.
    const now = [...old.slice(0, 5), "A new adopted sentence.", ...old.slice(9)];
    const got = carryOver(old, now, { start: 7, end: 7, text: "" });
    // After the whole paragraph the new sentence is in, never between its sentences.
    const end = now.findIndex((line, i) => i > 5 && !line.trim());
    expect(got).toEqual({ start: end < 0 ? now.length : end, end: end < 0 ? now.length : end, text: "", fits: false });
    const placed = put(now, { ...got, text: "### New\n\nMy section." });
    for (const line of now) expect(placed).toContain(line);
    expect(placed.indexOf("### New")).toBeGreaterThan(placed.indexOf("One."));
  });
  it("keeps a new section at its place, and a passage struck by the text that is gone", () => {
    const now = ["# T", "", "## B", "", "Three.", "Four."];
    expect(carryOver(old, now, { start: 11, end: 11, text: "" })).toMatchObject({ start: 6, end: 6 });
    expect(carryOver(old, now, { start: 4, end: 6, text: "One. Seven." })).toMatchObject({ start: 1, end: 1, fits: false });
  });
});
