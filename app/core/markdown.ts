import type { Nodes, PhrasingContent } from "mdast";

// Shared URL policy for Markdown links.
// Match URL parsing, which removes tabs and newlines and trims ASCII controls.
const normalize = (href: string | undefined) => (href ?? "").replace(/[\t\n\r]/g, "").replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, "");
const http = /^https?:\/\//i;
const networkPath = (href: string) => /^[\\/]{2}/.test(href);
export function isExternalHref(href: string | undefined): boolean {
  const value = normalize(href);
  return networkPath(value) || http.test(value);
}

export function isSafeHref(href: string | undefined): boolean {
  const value = normalize(href);
  if (networkPath(value)) return false;
  if (http.test(value)) return true;
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value);
}

/** Markdown that is downloaded and may be opened elsewhere: each `<` is escaped, so member prose cannot introduce raw HTML. Backslashes before it are doubled, so `\<` cannot turn the escape into a literal backslash. */
export const withoutRawHtml = (text: string): string => text.replace(/(\\*)</g, "$1$1\\<");

/** Lines a member pasted with typographic bullets (•, ◦, ▪, ‣) read as Markdown list items, one per line, as "- " lines do. */
export const typedBullets = (text: string): string => text.replace(/^([ \t]*)[•◦▪‣][ \t]*/gmu, "$1- ");

// One run of characters an address may hold, so the match is linear however long the text. It starts a word or follows opening
// punctuation: anything else before it means it is part of another address.
const bare = /(?<![^\s([{<"'“‘«*_~—…])https:\/\/(?=[\p{L}\p{N}])[^\s<>"`—…]+/giu;
const after = ".,;:!?'”’»";
const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
/** A name before the host (`https://good.example@evil.example`), or a character nobody can see: the reader could not tell where it leads. */
const misleading = /^https:\/\/[^/?#\\]*@|\p{C}/iu;

/** Where the address ends: before the punctuation of the sentence, and before a bracket it did not open. */
function endOf(run: string): number {
  const extra: Record<string, number> = {};
  for (const close in pairs) extra[close] = run.split(close).length - run.split(pairs[close]!).length;
  // Not a `$`-anchored regex: that is quadratic on a long run of punctuation.
  for (let end = run.length; ; end--) {
    const last = run[end - 1]!;
    if (last in pairs ? extra[last]!-- <= 0 : !after.includes(last)) return end;
  }
}

/** `cut`: Markdown goes on right after this text, so an address that reaches its end is only the first part of one. */
function split(value: string, cut: boolean): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  let done = 0;
  for (const match of value.matchAll(bare)) {
    const run = match[0];
    const url = run.slice(0, endOf(run));
    if ((cut && match.index + run.length === value.length) || misleading.test(url)) continue;
    if (match.index > done) out.push({ type: "text", value: value.slice(done, match.index) });
    out.push({ type: "link", url, children: [{ type: "text", value: url }] });
    done = match.index + url.length;
  }
  if (done < value.length) out.push({ type: "text", value: value.slice(done) });
  return out;
}

/** A rule such as `* * * *` is one node however long it is. */
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
// A line's container prefix: quote marks, list markers, typed bullets and the indentation between them.
const PREFIX = /^(?:[ \t>•◦▪‣]|(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$))*/;
const MARK = /(?:[>•◦▪‣]|[-+*]|\d{1,9}[.)])[ \t]?/g;
const LINE_END = /\r\n|\r|\n/;

/** The markers opening a line, and the columns of indentation between them. */
function prefixOf(line: string): { marks: number; spare: number } {
  let marks = 0;
  const spare = PREFIX.exec(line)![0]
    .replace(MARK, () => (marks++, ""))
    .replace(/\t/g, "    ").length;
  return { marks, spare };
}

/**
 * Whether a line could be nested more than 32 deep: a marker is one level, and so is each two columns of indentation before or
 * between markers (nesting adds up across lines). Indentation alone nests nothing. About 5,000 nested markers cost the parser seconds;
 * 32 is far past anything written by hand.
 */
export const tooDeep = (s: string): boolean =>
  s.split(LINE_END).some((line) => {
    if (RULE.test(line)) return false;
    const { marks, spare } = prefixOf(line);
    return marks > 0 && marks + spare / 2 > 32;
  });

/**
 * Whether the parser would take too long: it is quadratic in `*`, `_` and `[` within a paragraph (limit 1,000) and in the number of
 * lines and container markers in a text (limit 2,000). For rendering; no save refuses it.
 */
export function tooCostly(s: string): boolean {
  const lines = s.split(LINE_END);
  let blocks = lines.length;
  let marks = 0;
  for (const line of lines) {
    if (/^[ \t]*$/.test(line)) marks = 0;
    else if (!RULE.test(line)) {
      blocks += prefixOf(line).marks;
      marks += line.split(/[*_[]/).length - 1;
      if (marks > 1000) return true;
    }
  }
  return blocks > 2000;
}

/** The words of a node, without recursion: what is left of a tree too deep to recurse into. */
function words(node: Nodes): string {
  const out: string[] = [];
  const left: Nodes[] = [node];
  for (let n = left.pop(); n; n = left.pop()) {
    if ("children" in n) for (let i = n.children.length - 1; i >= 0; i--) left.push(n.children[i]!);
    else if ("value" in n) out.push(n.value);
  }
  return out.join(" ");
}

/** No one writes this deep; a few thousand `>` would otherwise overflow the stack of every screen that draws them. */
const MAX_DEPTH = 100;

/**
 * The tree as it is drawn: each bare https:// address in its prose is a link (SPEC §20: the renderer's `isSafeHref` still decides), and
 * what is nested deeper than MAX_DEPTH is plain text. Code, HTML and written links keep their words.
 */
export function drawable<T extends Nodes>(node: T, depth = 0, written = false, cut = false): T {
  if (!("children" in node)) return node;
  if (depth === MAX_DEPTH) return { type: "text", value: words(node) } as Nodes as T;
  const inLink = written || node.type === "link" || node.type === "linkReference";
  const children = node.children.flatMap((child, i): Nodes[] => {
    const next = node.children[i + 1];
    if (child.type === "text") return inLink ? [child] : split(child.value, next ? next.type !== "break" : cut);
    // Emphasis that ends inside a word may have cut an address in two; followed by a space or punctuation it has not.
    const joined =
      (child.type === "emphasis" || child.type === "strong") &&
      (next ? next.type !== "break" && !(next.type === "text" && /^[\s.,;:!?'")\]}”’»—…]/.test(next.value)) : cut);
    return [drawable(child, depth + 1, inLink, joined)];
  });
  return { ...node, children } as T;
}
