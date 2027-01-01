// What a page draws, beside the text pdf.js makes of it. pdf.js leaves out every soft hyphen (U+00AD), and some programs write each hyphen of
// a file as one, so "two-thirds" came out as "twothirds" with nothing to show for it (SPEC.md §15 "Set up from a PDF").
const SOFT = "\u00AD";
const plain = (text: string): string => text.normalize("NFKC").replace(/\s|\p{Cf}/gu, "");

/**
 * `texts` with a hyphen wherever the page draws one that is missing. `glyphs`: the characters of the page's glyphs, in the order drawn.
 * Null when the two are not the same characters in the same order, so nothing can be said of the page.
 */
export function withHyphens(texts: string[], glyphs: string[]): string[] | null {
  const drawn = glyphs.flatMap((g) => (g === SOFT ? [SOFT] : [...plain(g)]));
  let at = 0;
  const hyphens = (): string => {
    let found = "";
    for (; drawn[at] === SOFT; at++) found += "-";
    return found;
  };
  const out: string[] = [];
  for (const text of texts) {
    let built = at ? "" : hyphens();
    for (const c of text) {
      built += c;
      const wanted = [...plain(c)];
      for (const w of wanted) if (drawn[at++] !== w) return null;
      if (wanted.length) built += hyphens();
    }
    out.push(built);
  }
  return at === drawn.length ? out : null;
}
