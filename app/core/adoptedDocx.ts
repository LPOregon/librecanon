import { markdownToDocx } from "./docx";
import { bodyStart } from "./redline";

/** A list item, a table row or a quoted line: each a paragraph by itself. */
const OWN_BLOCK = /^(- |\s*(\d+|[A-Za-z]|[ivxlc]+)[.)] |\s*\(([a-z0-9]+|[A-Z])\) |\s*[|>])/;

/** The adopted text of one document as Markdown `markdownToDocx` reads: no front matter, each heading and list item its own block. */
export function adoptedMarkdown(title: string, text: string): string {
  const lines = text.split("\n");
  const blocks: string[] = [];
  for (const line of lines.slice(bodyStart(lines))) {
    const l = line.replace(/^\s+- /, "- ");
    if (/^#{1,5} /.test(l)) blocks.push("", l, "");
    else if (OWN_BLOCK.test(l)) blocks.push("", l);
    // The Word writer reads a list only where every line is an item, so an item's further lines join it.
    else if (l.trim() && blocks.at(-1)?.startsWith("- ")) blocks.push(`${blocks.pop()} ${l.trim()}`);
    else blocks.push(l);
  }
  const body = blocks
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return body.startsWith("# ") ? body : `# ${title}\n\n${body}`;
}

/** The date is in the text under the title as well as in the page header: a reader that shows only the text has it too. */
export const adoptedDocx = (title: string, text: string, adopted?: string) => {
  const line = adopted ? `Adopted ${adopted}` : "";
  const markdown = adoptedMarkdown(title, text);
  return markdownToDocx(line ? markdown.replace(/^(# .*)/, (heading) => `${heading}\n\n${line}`) : markdown, { header: line });
};
