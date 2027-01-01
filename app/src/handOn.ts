// A control that removes itself hands the focus on (DESIGN.md section 7): a press by keyboard must leave the reader somewhere.
import { tick } from "svelte";

/** Once the press has been drawn: the first `to` in the pressed control's comment, or that comment itself. */
export async function handOnInComment(pressed: HTMLElement, to?: string): Promise<void> {
  const comment = pressed.closest<HTMLElement>("article");
  await tick();
  ((to && comment?.querySelector<HTMLElement>(to)) || comment)?.focus({ preventScroll: true });
}
