// The comment text with its name marker (SPEC.md §10, Identity). No imports, so the Worker can use it.

/** A name safe to put in a marker the reader trusts: no markup, no control characters or line breaks. */
export const isSafeName = (s: unknown): s is string => typeof s === "string" && s === s.trim() && /^[^\p{C}<>]{1,100}$/u.test(s);

export function buildIssueComment(by: string, quote: string | undefined, body: string): string {
  if (!isSafeName(by)) throw new Error("unsafe name");
  const q = quote ? `> ${quote.split("\n").join("\n> ")}\n\n` : "";
  return `<!-- by: ${by} -->\n${q}${body}\n`;
}
