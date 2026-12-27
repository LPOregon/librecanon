import { expect, test, vi } from "vitest";
import { noBreak, typedTitle } from "./titleBox";

const boxed = (value: string, caret: number) => {
  const box = { value, selectionStart: caret, setSelectionRange: vi.fn() };
  return { box, title: typedTitle(box as unknown as HTMLTextAreaElement) };
};

test("a pasted break leaves no space at the end and does not move the caret", () => {
  expect(boxed("A title\r\n", 9).title).toBe("A title");
  const middle = boxed("A pasted\nbreak in a title", 9); // the caret stands right after the break
  expect(middle.title).toBe("A pasted break in a title");
  expect(middle.box.value).toBe(middle.title);
  expect(middle.box.setSelectionRange).toHaveBeenCalledWith(9, 9);
});

test("typing without a break leaves the box alone, a space at the end included", () => {
  const typed = boxed("Two words ", 10);
  expect(typed.title).toBe("Two words ");
  expect(typed.box.setSelectionRange).not.toHaveBeenCalled();
});

test("Enter makes no line, but ends an input method's composition", () => {
  const press = (key: string, isComposing: boolean) => {
    const preventDefault = vi.fn();
    noBreak({ key, isComposing, preventDefault } as unknown as KeyboardEvent);
    return preventDefault.mock.calls.length;
  };
  expect([press("Enter", false), press("Enter", true), press("a", false)]).toEqual([1, 0, 0]);
});
