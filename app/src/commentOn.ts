// "Comment on #x" from a selection: go to the proposal and put the selected wording in its comment field as a Markdown quote (SPEC §9).
import { session } from "../core/session";
import { getCommentForm, navigate, patchCommentForm, restoreCommentDraft } from "../core/state";
import type { SetSnapshot, SnapProposal } from "../core/snapshot";

/** The comment body for a quoted passage: each line quoted, then a blank line for the person's own words. */
const quotedBody = (existing: string, quote: string): string => {
  const quoted = quote
    .split("\n")
    .map((l) => `> ${l}`.trimEnd())
    .join("\n");
  return `${existing.trim() ? `${existing.trimEnd()}\n\n` : ""}${quoted}\n\n`;
};

export function commentOn(set: SetSnapshot, p: SnapProposal, quote: string): void {
  // Words typed before a reload are only in this tab's storage until a form reads them.
  restoreCommentDraft(session.get()?.activityOwner, set.id, p.number);
  patchCommentForm(set.id, p.number, { body: quotedBody(getCommentForm(set.id, p.number).body, quote) });
  navigate({ kind: "proposal", set: set.id, id: p.id });
  // The proposal screen mounts after the route changes (inside a view transition): wait for its comment field, then take focus.
  let tries = 0;
  const focus = () => {
    const field = document.getElementById("comment-field") as HTMLTextAreaElement | null;
    if (field) {
      field.scrollIntoView({ block: "center" });
      field.focus({ preventScroll: true });
      field.setSelectionRange(field.value.length, field.value.length);
    } else if (++tries < 40) requestAnimationFrame(focus);
  };
  requestAnimationFrame(focus);
}
