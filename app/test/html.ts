// Reads rendered HTML in tests. It splits instead of using a regular expression: CodeQL reports every tag-stripping
// pattern as a broken sanitizer. Never use this to make HTML safe.

const cut = (html: string, open: string, close: string, gap: string): string =>
  html
    .split(open)
    .map((part, i) => {
      if (i === 0) return part;
      const end = part.indexOf(close);
      return end < 0 ? open + part : gap + part.slice(end + close.length);
    })
    .join("");

/** The HTML without the comment markers Svelte leaves in it. */
export const withoutComments = (html: string): string => cut(html, "<!--", "-->", "");

/** The words alone: no comments, and `gap` where each tag was. */
export const withoutTags = (html: string, gap = ""): string => cut(withoutComments(html), "<", ">", gap);
