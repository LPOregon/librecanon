// The handlers of a title box, a textarea so that a long title wraps: it takes no line break (SPEC §5).
import { oneLine } from "../core/edit/inline";

/** Enter makes no line; one that ends an input method's composition is left to it. */
export function noBreak(e: KeyboardEvent): void {
  if (e.key === "Enter" && !e.isComposing) e.preventDefault();
}

/** What the box now holds. A pasted break is taken out in place, so the caret stays where the person left it. */
export function typedTitle(box: HTMLTextAreaElement): string {
  const title = oneLine(box.value);
  if (title !== box.value) {
    const at = oneLine(box.value.slice(0, box.selectionStart) + "x").length - 1;
    box.value = title;
    box.setSelectionRange(at, at);
  }
  return title;
}
