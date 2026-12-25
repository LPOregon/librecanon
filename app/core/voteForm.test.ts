import { expect, test } from "vitest";
import { countOk, countReason, dateProblem, noVotes, voteCount } from "./voteForm";

const c = (yes: string, no: string, abs = "") => ({ yes, no, abs });

test("a count needs whole yes and no; abstain may stay blank", () => {
  expect(countOk(c("7", "3"))).toBe(true);
  expect(countOk(c("7", "3", "1"))).toBe(true);
  expect(countOk(c("7", ""))).toBe(false);
  expect(countOk(c("7", "3", "x"))).toBe(false);
  expect(countOk(c("-1", "3"))).toBe(false);
});

test("a blank count is only an error once it is needed and touched", () => {
  expect(countReason("", true, false)).toBeNull();
  expect(countReason("", true, true)).toBe("Enter a whole number.");
  expect(countReason("", false, true)).toBeNull();
  expect(countReason("7.5", false, false)).toBe("Use a whole number, such as 7.");
});

test("a count of zeros or a roll of only absences is no vote", () => {
  expect(noVotes("tally", c("0", "0"), [])).toBe(true);
  expect(noVotes("tally", c("0", "1"), [])).toBe(false);
  expect(noVotes("tally", c("", ""), [])).toBe(false);
  expect(noVotes("roll", c("", ""), [{ vote: "absent" }])).toBe(true);
  expect(noVotes("roll", c("", ""), [{ vote: "absent" }, { vote: "yes" }])).toBe(false);
  expect(noVotes("consensus", c("", ""), [])).toBe(false);
});

test("one manner is sent per decision", () => {
  expect(voteCount("consensus", c("1", "1"), [])).toEqual({ consensus: true });
  expect(voteCount("consent", c("1", "1"), [])).toEqual({ withoutObjection: true });
  expect(voteCount("roll", c("1", "1"), [{ member: "A", vote: "yes" }])).toEqual({ roll: [{ member: "A", vote: "yes" }] });
  expect(voteCount("tally", c("7", "3"), [])).toEqual({ tally: { yes: 7, no: 3, abstain: 0 } });
});

test("a date is between 2000-01-01 and today, and written in full", () => {
  expect(dateProblem("2026-12-24", "2026-12-24")).toBeNull();
  expect(dateProblem("2000-01-01", "2026-12-24")).toBeNull();
  for (const bad of ["", "1999-12-31", "2026-12-25", "2026-1-1"])
    expect(dateProblem(bad, "2026-12-24")).toBe("must be between 2000-01-01 and today");
});
