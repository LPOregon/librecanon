// The comment text with its name marker (SPEC.md §10, Identity). No imports, so the Worker can use it.
export function buildIssueComment(by: string, quote: string | undefined, body: string): string {
  const q = quote ? `> ${quote.split("\n").join("\n> ")}\n\n` : "";
  return `<!-- by: ${by} -->\n${q}${body}\n`;
}
