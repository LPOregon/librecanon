import { expect, test } from "vitest";
import { chosenLine } from "./chosen";
import type { SnapProposal } from "./snapshot";

const wording = (lines: string[], blanks = {}) => ({
  boundRev: 1,
  baseShas: {},
  blanks,
  edits: { d: { baseSha: "s", edits: [[4, 5, lines]] } },
});
const DAYS = { label: "Days before towing", candidates: ["14", "21", "30"] };
const OPEN = wording(["A car may be towed after [[n]] days (notice is given)."], { n: DAYS });
const after = (days: string) => `A car may be towed after ${days} days (notice is given).`;
type From = ReturnType<typeof wording>;
/** Agreed from each of `froms` in turn; `now` is the wording that stands. */
const proposal = (froms: From[], now: string) =>
  ({
    id: "U",
    edits: { d: [[4, 5, [now]]] },
    considerationHistory: froms.map((fromWording, i) => ({ id: String(i), action: "agree", boundRev: i + 2, fromRev: i + 1, fromWording })),
  }) as unknown as SnapProposal;

test("says which of a blank's options stands in the wording", () => {
  expect(chosenLine(proposal([OPEN], after("21")))).toBe("The committee chose 21 of: 14, 21, 30.");
  // Another value, other words, or a blank left open: none of these was chosen.
  for (const now of [after("25"), "A car is never towed.", after("[[n]]")]) expect(chosenLine(proposal([OPEN], now))).toBeUndefined();
  expect(chosenLine(proposal([], after("21")))).toBeUndefined();
});

test("follows a later agreement or edit, and never keeps a choice that was changed", () => {
  const then = [OPEN, wording([after("21")])];
  expect(chosenLine(proposal(then, after("30")))).toBe("The committee chose 30 of: 14, 21, 30.");
  for (const now of ["25", "45"]) expect(chosenLine(proposal(then, after(now)))).toBeUndefined();
});

test("names each blank where there are several, also on one line", () => {
  const from = wording(["After [[n]] days the fee is [[fee]]."], { n: DAYS, fee: { label: "Fee", candidates: ["$10", "$$20", "$$20"] } });
  expect(chosenLine(proposal([from], "After 14 days the fee is $$20."))).toBe(
    "Days before towing: the committee chose 14 of: 14, 21, 30. Fee: the committee chose $$20 of: $10, $$20.",
  );
  // One option is no choice.
  expect(chosenLine(proposal([wording(["[[n]] days"], { n: { label: "Days", candidates: ["21"] } })], "21 days"))).toBeUndefined();
});

test("a line of many blanks against long prose is read at once", () => {
  const from = wording([`[[n]]${" [[x]]".repeat(40)} end`], { n: DAYS });
  const started = performance.now();
  expect(chosenLine(proposal([from], `14${" ".repeat(20_000)}`))).toBeUndefined();
  expect(performance.now() - started).toBeLessThan(500);
});
