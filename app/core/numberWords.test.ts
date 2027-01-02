import { expect, it } from "vitest";
import { numberWord, SPELLED, wordNumber } from "./numberWords";

it("writes and reads 1 to 99, in capitals too, and nothing else", () => {
  const whole = new RegExp(`^(?:${SPELLED})$`);
  for (let n = 1; n < 100; n++)
    for (const word of [numberWord(n), numberWord(n).toUpperCase()])
      expect([word, wordNumber(word), whole.test(word)]).toEqual([word, n, true]);
  expect([1, 20, 21, 99].map(numberWord)).toEqual(["One", "Twenty", "Twenty-One", "Ninety-Nine"]);
  expect([0, 100].map(numberWord)).toEqual(["", ""]);
  expect(wordNumber("Twenty-one")).toBe(21);
  for (const not of ["one", "Once", "Twenty-Ten", "Ten-One", ""]) expect([not, whole.test(not)]).toEqual([not, false]);
});
