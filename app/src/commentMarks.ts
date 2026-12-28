// Marks the words comments are about (SPEC §9) without touching the text's markup: the browser paints ranges, and a click is matched to them.
const NAME = "commented";
export type Mark = { key: string; range: Range };

/** The one place `quote` stands in `scopes`, white space aside. Struck words are tried in, then left out, as a selection may have either. */
export function rangeOf(quote: string, scopes: readonly Element[]): Range | null {
  const spaceless = quote.replace(/\s+/g, "");
  if (!spaceless) return null;
  // An unfilled blank is quoted in the square brackets the page draws round it, which are not in its text: tried last without them.
  const skips = [".meta, button", ".meta, button, del"];
  const tries = [spaceless, spaceless.replace(/[[\]]/g, "")].flatMap((wanted) => skips.map((skip) => [skip, wanted] as const));
  for (const [skip, wanted] of tries) {
    if (!wanted) continue;
    let text = "";
    const at: Array<[Text, number]> = [];
    for (const scope of scopes) {
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (node.parentElement!.closest(skip)) continue;
        for (let i = 0; i < node.data.length; i++)
          if (!/\s/.test(node.data[i]!)) {
            text += node.data[i];
            at.push([node, i]);
          }
      }
    }
    const found = text.indexOf(wanted);
    // Words that stand in two places are not marked: a guess would point at the wrong ones.
    if (found < 0 || text.indexOf(wanted, found + 1) >= 0) continue;
    const range = document.createRange();
    const [last, end] = at[found + wanted.length - 1]!;
    range.setStart(...at[found]!);
    range.setEnd(last, end + 1);
    return range;
  }
  return null;
}

export function paint(marks: readonly Mark[]): void {
  // An older browser shows no marks; the comments are in the notes and cards all the same.
  if (typeof Highlight === "undefined" || !CSS.highlights) return;
  if (marks.length) CSS.highlights.set(NAME, new Highlight(...marks.map((m) => m.range)));
  else CSS.highlights.delete(NAME);
}

export const markAt = (marks: readonly Mark[], x: number, y: number): string | undefined =>
  marks.find((m) => [...m.range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom))?.key;
