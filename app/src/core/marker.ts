// The comment text with its name marker (SPEC.md §10, Identity). No imports, so the Worker can use it.

/** A name safe to put in a marker the reader trusts: no markup, no control characters or line breaks. */
import { isSafeName } from "./members";
export { isSafeName };

export function buildIssueComment(by: string, quote: string | undefined, body: string): string {
  if (!isSafeName(by)) throw new Error("unsafe name");
  const q = quote ? `> ${quote.split("\n").join("\n> ")}\n\n` : "";
  return `<!-- by: ${by} -->\n${q}${body}\n`;
}
