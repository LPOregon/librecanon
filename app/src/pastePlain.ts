// Rule text is pasted as plain text only (SPEC §20): pasted HTML is never read, and invisible characters never reach the wording.
import { oneLine } from "../core/edit/inline";
import { pastedWording } from "../core/edit/paste";

export const PASTE_NOTE = "Pasted as plain text. Check the paragraph breaks.";

/**
 * Puts the clipboard's plain text in the field. True when what went in differs from what was on the clipboard, undefined when
 * the paste was left to the browser. `single`: a one-line field, where a line break becomes a space.
 */
export function pastePlain(
  e: ClipboardEvent & { currentTarget: HTMLTextAreaElement | HTMLInputElement },
  single = false,
): boolean | undefined {
  const el = e.currentTarget;
  const raw = e.clipboardData?.getData("text/plain");
  if (el.readOnly || !raw) return; // an image- or HTML-only clipboard pastes nothing, as a plain textarea would
  e.preventDefault();
  const text = single ? oneLine(pastedWording(raw)) : pastedWording(raw);
  // execCommand is deprecated but is the only insertion that keeps the field's undo history
  if (!document.execCommand("insertText", false, text)) {
    el.setRangeText(text, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return text !== raw;
}
