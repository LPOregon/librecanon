import { INVISIBLE } from "../core/edit/paste";

/**
 * What a field now holds without the characters nobody can see (SPEC §20), typed, pasted or dropped: called as it changes. They are taken
 * out in place, so the caret stays where the person left it, and a clean text is not touched.
 */
export function visible(box: HTMLInputElement | HTMLTextAreaElement): string {
  const clean = box.value.replace(INVISIBLE, "");
  if (clean !== box.value) {
    const at = box.value.slice(0, box.selectionStart ?? undefined).replace(INVISIBLE, "").length;
    box.value = clean;
    box.setSelectionRange(at, at);
  }
  return clean;
}
