import { expect, it } from "vitest";
import { visible } from "./stripHidden";
import { typedTitle } from "./titleBox";

const box = (value: string, selectionStart: number) => {
  const at: number[] = [];
  return { box: { value, selectionStart, setSelectionRange: (a: number) => at.push(a) } as unknown as HTMLTextAreaElement, at };
};

it("takes hidden characters out in place and keeps the caret behind the same letter", () => {
  const { box: b, at } = box("Quo\u200Brum\u202E now", 7);
  expect(visible(b)).toBe("Quorum now");
  expect(b.value).toBe("Quorum now");
  expect(at).toEqual([6]);
});
it("leaves a clean field alone", () => {
  const { box: b, at } = box("Quorum", 3);
  expect(visible(b)).toBe("Quorum");
  expect(at).toEqual([]);
});
it("a title box holds neither hidden characters nor line breaks", () => {
  expect(typedTitle(box("Quo\u200Brum\nof ten\u200B", 0).box)).toBe("Quorum of ten");
});
