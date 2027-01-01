// Pages of positioned text for the tests of core/importPdf, written by hand or generated.
import * as fc from "fast-check";
import type { RawItem, RawPage } from "./lines";

const WIDTH = 612;
const HEIGHT = 792;
const SIZE = 11;
const LEADING = 14;
const LEFT = 72;
const TOP = 700;
/** About the width of a letter, in text heights: a line of 85 characters fills the page to its right margin. */
const LETTER = 0.5;

const item = (str: string, x: number, y: number, h = SIZE, font = "Body"): RawItem => ({ str, x, y, w: str.length * h * LETTER, h, font });

/**
 * One item per line, 14 pt apart from the top of the page; a line given a `y` starts again from there. `n`: the page's number, printed
 * in the middle of its foot.
 */
export function page(lines: Array<string | { t: string; x?: number; y?: number; h?: number; font?: string }>, n?: number): RawPage {
  const items: RawItem[] = [];
  let y = TOP + LEADING;
  for (const line of lines) {
    const l = typeof line === "string" ? { t: line } : line;
    y = l.y ?? y - LEADING;
    items.push(item(l.t, l.x ?? LEFT, y, l.h, l.font));
  }
  if (n !== undefined) items.push(item(String(n), 303, 36));
  return { width: WIDTH, height: HEIGHT, items };
}

// ---- Generated documents

/** A paragraph or a heading, before it is broken into lines. */
type Para = { text: string; font?: string; h?: number; x?: number };
/** How the pages are printed and how the program that made the PDF wrote its text. */
type Print = {
  footer: "none" | "first" | "last"; // where the footer comes in the order of the page
  numbered: boolean; // numbers beside the lines
  items: "line" | "spaces" | "gaps"; // an item a line, or a word with the spaces between as items of their own, or as gaps
};

/** Words in lines of at most 85 characters. A word may break after its hyphen. */
function wrapped(text: string, h: number, x: number): string[] {
  const room = Math.floor((540 - x) / (h * LETTER));
  const lines: string[] = [];
  let line = "";
  for (const piece of text.split(/(?<=[a-z]-)(?=[a-z])|(?<= )/)) {
    if (line && (line + piece).trimEnd().length > room) {
      lines.push(line.trimEnd());
      line = "";
    }
    line += piece;
  }
  return line.trim() ? [...lines, line.trimEnd()] : lines;
}

function typeset(paras: Para[], print: Print): RawPage[] {
  const pages: RawPage[] = [];
  let y = 0;
  const open = () => {
    pages.push({ width: WIDTH, height: HEIGHT, items: [] });
    y = TOP;
    if (print.footer === "first") foot();
  };
  const foot = () => pages.at(-1)!.items.push(item(`Bylaws of the Party – ${pages.length}`, 230, 50));
  const close = () => {
    if (pages.length && print.footer === "last") foot();
  };
  let count = 0;
  for (const { text, font, h = SIZE, x = LEFT } of paras) {
    for (const line of wrapped(text, h, x)) {
      if (!pages.length || y < 90) {
        close();
        open();
        count = 0;
      }
      const { items } = pages.at(-1)!;
      if (print.numbered) items.push(item(String(++count), 50, y, 8));
      if (print.items === "line") items.push(item(line, x, y, h, font));
      else {
        let at = x;
        for (const word of line.split(/(?= )|(?<= )/)) {
          if (word !== " " || print.items === "spaces") items.push(item(word, at, y, h, font));
          at += word.length * h * LETTER;
        }
      }
      y -= Math.round(h * 1.27);
    }
    y -= 10;
  }
  close();
  return pages;
}

const word = fc.oneof(
  { weight: 9, arbitrary: fc.constantFrom("the", "party", "may", "shall", "meet", "vote", "chair", "members", "committee") },
  { weight: 1, arbitrary: fc.constantFrom("two-thirds", "co-chair", "twothirds", "pre- and", "Article 5.", "Section 2,", "(a)", "12") },
);
const sentence = fc.array(word, { minLength: 3, maxLength: 40 }).map((ws) => `${ws.join(" ").replace(/^./, (c) => c.toUpperCase())}.`);
const body = fc.array(sentence, { minLength: 1, maxLength: 3 }).map((s) => s.join(" "));
const name = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom("NAME", "MEMBERS", "OFFICERS", "MEETINGS") },
  // Too long for its line.
  {
    weight: 1,
    arbitrary: fc.constant("COMMITTEES OF THE PARTY AND THE ELECTION OF THEIR MEMBERS, CHAIRS AND DELEGATES TO THE CONVENTION"),
  },
);
const section = fc.record({
  name: fc.option(fc.constantFrom("Dues. ", "County Chair. ", "Duties: ")),
  body,
  items: fc.array(sentence, { maxLength: 3 }),
});
const article = fc.record({ name, sections: fc.array(section, { minLength: 1, maxLength: 4 }) });
const bylaws = fc.record({ preamble: fc.option(body), articles: fc.array(article, { minLength: 2, maxLength: 5 }) });
const ROMAN = ["I", "II", "III", "IV", "V"];

const printed = fc.record<Print>({
  footer: fc.constantFrom("none", "first", "last"),
  numbered: fc.boolean(),
  items: fc.constantFrom("line", "spaces", "gaps"),
});

/** Bylaws as a PDF has them: one or two documents, perhaps a contents list, a footer, numbers in the margin. */
const anyBylaws: fc.Arbitrary<RawPage[]> = fc
  .record({ docs: fc.array(bylaws, { minLength: 1, maxLength: 2 }), contents: fc.boolean(), print: printed })
  .map(({ docs, contents, print }) => {
    const bold = { font: "Bold", h: 12 };
    const list = docs.flatMap(({ articles }) =>
      articles.map((a, i): Para => ({ text: `ARTICLE ${ROMAN[i]}. ${a.name} ........ ${i + 2}` })),
    );
    const text = docs.flatMap(({ preamble, articles }, d): Para[] => [
      { text: d ? "RULES OF THE PARTY" : "BYLAWS OF THE PARTY", font: "Bold", h: 16, x: 200 },
      ...(preamble ? [{ text: preamble }] : []),
      ...articles.flatMap((a, i): Para[] => [
        { text: `ARTICLE ${ROMAN[i]}. ${a.name}`, ...bold },
        ...a.sections.flatMap((s, k): Para[] => [
          { text: `Section ${k + 1}. ${s.name ?? ""}${s.body}` },
          ...s.items.map((t, n): Para => ({ text: `(${"abc"[n]}) ${t}`, x: 90 })),
        ]),
      ]),
    ]);
    return typeset(contents ? [{ text: "CONTENTS", ...bold }, ...list, ...text] : text, print);
  });

/** Items in no order at all, of any characters. */
const anyItem = fc.record<RawItem>({
  str: fc.oneof(
    fc.string({ maxLength: 12 }),
    fc.string({ unit: "grapheme", maxLength: 6 }),
    fc.constantFrom(
      " ",
      "\u00A0",
      "-",
      "\u00AD",
      "1",
      "2",
      "3",
      "Article I",
      "ARTICLE II. NAME",
      "Section 1. Dues. A",
      "Appendix A",
      "A.",
      "1. Name",
      "two-",
      "....... 4",
    ),
  ),
  x: fc.integer({ min: -10, max: 600 }),
  y: fc.integer({ min: -10, max: 800 }),
  w: fc.integer({ min: 0, max: 300 }),
  h: fc.constantFrom(0, 8, 11, 11, 11, 16),
  font: fc.constantFrom("Body", "Body", "Bold", "Times New Roman"),
});
const anyMess = fc.array(
  fc.record<RawPage>({ width: fc.constant(WIDTH), height: fc.constant(HEIGHT), items: fc.array(anyItem, { maxLength: 30 }) }),
  { maxLength: 5 },
);

export const anyPages: fc.Arbitrary<RawPage[]> = fc.oneof({ weight: 3, arbitrary: anyBylaws }, { weight: 1, arbitrary: anyMess });
