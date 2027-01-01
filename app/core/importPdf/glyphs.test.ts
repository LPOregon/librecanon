import { expect, it } from "vitest";
import { withHyphens } from "./glyphs";

const drawn = (text: string) => [...text];

it("puts back the hyphens a page draws as soft ones", () => {
  expect(
    withHyphens(
      ["The party's organi", "zation needs a twothirds vote."],
      drawn("The party's organi\u00ADzation needs a two\u00ADthirds vote."),
    ),
  ).toEqual(["The party's organi-", "zation needs a two-thirds vote."]);
  expect(withHyphens([" ", "a"], drawn("\u00ADa"))).toEqual(["- ", "a"]);
});

it("leaves a page that has none as it is, whatever its spaces, ligatures and invisible marks", () => {
  expect(withHyphens(["The office", " ", "of A"], ["T", "h", "e", "o", "ﬃ", "c", "e\u200B", "o", "f", " ", "A"])).toEqual([
    "The office",
    " ",
    "of A",
  ]);
  expect(withHyphens([], [])).toEqual([]);
});

it("says nothing of a page whose text is not what it draws", () => {
  expect(withHyphens(["not may"], drawn("may not"))).toBeNull();
  expect(withHyphens(["may"], drawn("may not"))).toBeNull();
  expect(withHyphens(["may not"], drawn("may"))).toBeNull();
});
