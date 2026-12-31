import { describe, expect, it } from "vitest";
import { mergeEdits, type Edit } from "./merge/merge";
import { newHeadings, withNumbers } from "./newHeadings";

const base = ["## Article IV Money", "", "### Sec. 1. Dues", "", "Dues.", "", "### Sec. 2. Spending", "", "Spending.", ""];
const add = (at: number, name: string): Edit => [at, at, [`### ${name}`, "", "Words.", ""]];

describe("newHeadings", () => {
  it("gives an added section the number it would take", () => {
    expect([...newHeadings(base, undefined, [add(10, "Paying Late")])]).toEqual([["### Paying Late", "### Sec. 3. Paying Late"]]);
    expect([...newHeadings(base, undefined, [add(6, "Paying Late")])]).toEqual([["### Paying Late", "### Sec. 2. Paying Late"]]);
  });
  it("numbers nothing else: a heading typed with a number, words, or a section struck", () => {
    expect(newHeadings(base, undefined, [add(10, "Sec. 3. Paying Late")]).size).toBe(0);
    expect(newHeadings(base, undefined, [[4, 5, ["More dues."]]]).size).toBe(0);
    expect(newHeadings(base, undefined, [[2, 6, []]]).size).toBe(0);
  });
  it("leaves two new sections of one name as they are written", () => {
    expect(newHeadings(base, undefined, [add(6, "Late"), add(10, "Late")]).size).toBe(0);
  });
});

it("numbers what each proposal adds, competing versions too, and leaves the segments given alone", () => {
  const mine = [add(10, "Paying Late")];
  const theirs = [add(10, "Hardship")];
  const numbers = new Map([
    ["T", newHeadings(base, undefined, mine)],
    ["U", newHeadings(base, undefined, theirs)],
  ]);
  const { segments } = mergeEdits(base, [
    ["T", mine],
    ["U", theirs],
  ]);
  const before = structuredClone(segments);
  const drawn = JSON.stringify(withNumbers(segments, (id) => numbers.get(id)));
  expect(drawn).toContain("### Sec. 3. Paying Late");
  expect(drawn).toContain("### Sec. 3. Hardship");
  expect(segments).toEqual(before);
});
