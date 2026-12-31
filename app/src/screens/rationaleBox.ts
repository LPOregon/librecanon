// What the box for report text holds, and whether there is anything in it to send (ReportRationale.svelte).
import type { RationaleRecord } from "../../core/snapshot";

/**
 * The waiting text of `name`'s own under `heading`: sending another replaces it (one a person, SPEC §5). The committee read says who by
 * name alone, so two members of one name cannot be told apart here.
 */
export const ownWaiting = (rationales: readonly RationaleRecord[], heading: string, name: string | undefined): string | undefined =>
  rationales.findLast((r) => r.heading === heading && r.state === "pending" && r.submittedBy === name)?.text;
/** What the box holds: what was typed, else one's own waiting text, else what the Report prints. */
export const boxText = (draft: string | undefined, own: string | undefined, printed: string): string => draft ?? own ?? printed;
/** Blank, or already what prints or what is waiting: sending it would file the voted reason, or undo nothing but one's own text. */
export const nothingToSend = (text: string, own: string | undefined, printed: string): boolean =>
  !text.trim() || text.trim() === printed.trim() || text.trim() === own?.trim();
/** Words begun on one printed text, with another now above them. */
export const changedUnder = (draft: string | undefined, began: string | undefined, printed: string): boolean =>
  draft !== undefined && began !== undefined && began !== printed;
