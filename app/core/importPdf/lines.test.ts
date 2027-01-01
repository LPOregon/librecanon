import { describe, expect, it } from "vitest";
import { FONT_BREAK, LINE_NUMBERS, type RawItem, type RawPage, readPages, unreadable } from "./lines";
import { page } from "./testkit";

const at = (str: string, x: number, w: number, y = 700, font = "Body"): RawItem => ({ str, x, y, w, h: 11, font });
const TALK = "The Party shall meet.";
const one = (items: RawItem[]): RawPage => ({ width: 612, height: 792, items });
const texts = (pages: RawPage[]) => readPages(pages).lines.map((l) => l.text);
const BODY = [{ t: "The Party shall meet each year in the month that the Committee names.", y: 660 }, "A meeting needs a quorum."];

describe("lines", () => {
  it("joins the words of a line from several items, with a space where there is a gap", () => {
    const read = readPages([one([at("The ", 72, 20), at("Par", 92, 16), at("ty", 108, 10), at("shall", 122, 24)])]);
    expect(read.lines).toMatchObject([{ page: 1, text: "The Party shall", x: 72, x1: 146, y: 700, span: [0, 13] }]);
  });

  it("takes items of white space for the space between words, in the line or at its end", () => {
    const items = [
      at("The", 72, 16),
      at(" ", 88, 3),
      at("Party", 91, 27),
      at(" ", 118, 3),
      at("meets.", 72, 30, 686),
      at(" ", 102, 3, 686),
    ];
    expect(readPages([one(items)]).lines.map((l) => [l.text, l.span])).toEqual([
      ["The Party", [0, 8]],
      ["meets.", [8, 14]],
    ]);
  });

  it("starts a line at an item lower on the page, or back to the left", () => {
    expect(texts([one([at("Left", 72, 20), at("right", 300, 24), at("left again", 72, 40), at("below", 112, 30, 686)])])).toEqual([
      "Left right",
      "left again",
      "below",
    ]);
  });

  it("keeps a raised letter on its line", () => {
    expect(texts([one([at("the 1", 72, 30), at("st", 102, 8, 704), at(" day", 110, 20)])])).toEqual(["the 1st day"]);
  });

  it("names every font of a line, in order", () => {
    const [line] = readPages([one([at("Dues.", 72, 30, 700, "Bold"), at("Each", 105, 24), at("member", 132, 40)])]).lines;
    expect(line!.font).toBe(`Bold${FONT_BREAK}Body`);
  });
});

describe("headers, footers and line numbers", () => {
  it("removes a footer whose number changes", () => {
    const pages = [1, 2, 3, 4, 5].map((n) => page([...BODY, { t: `Bylaws of X – ${n}`, x: 250, y: 40 }]));
    const { lines, removed } = readPages(pages);
    expect(lines).toHaveLength(10);
    expect(removed.map((r) => [r.page, r.text, r.why])).toEqual([1, 2, 3, 4, 5].map((n) => [n, `Bylaws of X – ${n}`, "header or footer"]));
  });

  it("removes a letter-spaced footer that comes before the page's text, and calls no page disordered for it", () => {
    const footer = (n: number) => [...`${n}|Page`].map((c, i) => at(c, 250 + i * 9, 5, 87));
    const pages = [1, 2, 3, 4, 5].map((n) => one([...footer(n), ...page(BODY).items]));
    const { removed, disordered } = readPages(pages);
    expect(removed.map((r) => r.text)).toEqual([1, 2, 3, 4, 5].map((n) => `${n} | P a g e`));
    expect(disordered).toEqual([]);
  });

  it("removes a page number printed at another height when it counts on from the others", () => {
    const pages = [1, 2, 3, 4].map((n) => page(BODY, n));
    const last = page([...BODY, { t: "5", x: 303, y: 60 }, { t: "40", x: 303, y: 74 }]);
    expect(readPages([...pages, last]).removed.map((r) => r.text)).toEqual(["1", "2", "3", "4", "5"]);
  });

  const guest = (i: number) => `(a) Guest ${i + 1} brings a present.`;
  it("keeps a list that fills its pages, whose lines differ only in a number", () => {
    const pages = Array.from({ length: 9 }, (_, p) =>
      page(
        Array.from({ length: 33 }, (_, i) => guest(p * 33 + i)),
        p + 1,
      ),
    );
    const { removed, lines } = readPages(pages);
    expect(removed.map((r) => r.text)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    expect(lines.map((l) => l.text)).toEqual(Array.from({ length: 297 }, (_, i) => guest(i)));
  });

  it("keeps a line that heads each page with a number of its own", () => {
    const fees = [15, 40, 25, 90];
    const pages = fees.map((fee, i) => page([`The fee of schedule ${i + 1} is ${fee} dollars`, ...BODY], i + 1));
    expect(readPages(pages).removed.map((r) => r.text)).toEqual(["1", "2", "3", "4"]);
  });

  it("keeps a number of the text that is also the page's", () => {
    const pages = [1, 2, 3, 4].map((n) =>
      page(
        [
          ...BODY,
          ...(n === 3
            ? [
                { t: "The fee of class 3 is the sum of", y: 74 },
                { t: "3", y: 60 },
              ]
            : []),
        ],
        n,
      ),
    );
    const { lines, removed } = readPages(pages);
    expect(removed.map((r) => [r.page, r.text])).toEqual([1, 2, 3, 4].map((n) => [n, String(n)]));
    expect(lines.filter((l) => l.page === 3).at(-1)!.text).toBe("3");
  });

  it("keeps the title of the first page that the others have as their header", () => {
    const title = "Bylaws of the Cake Party";
    const pages = [1, 2, 3, 4, 5].map((n) =>
      page([n === 1 ? { t: title, y: 720, h: 18, font: "Bold" } : { t: title, y: 745, h: 9 }, ...BODY]),
    );
    const { lines, removed } = readPages(pages);
    expect(removed.map((r) => r.page)).toEqual([2, 3, 4, 5]);
    expect(lines[0]!.text).toBe(title);
  });

  it("keeps a repeated line that has text between it and the edge", () => {
    const pages = ["Cake", "Candles", "Gifts"].map((t) => page([{ t: `${t} are for all.`, y: 760 }, { t: "Fees", y: 740 }, ...BODY]));
    expect(readPages(pages).removed).toEqual([]);
  });

  it("removes a line that stands on every page, and reads it as text once it is put back", () => {
    const pages = [1, 2, 3].map((n) => page([...BODY, { t: "Signed: ____ Date: ____", y: 60 }], n));
    const { removed } = readPages(pages);
    expect(removed.map((r) => r.pattern)).toEqual(Array.from({ length: 3 }, () => ["signed: ____ date: ____", "#"]).flat());
    const again = readPages(pages, ["signed: ____ date: ____"]);
    expect(again.removed.map((r) => r.text)).toEqual(["1", "2", "3"]);
    expect(again.lines.filter((l) => l.text.startsWith("Signed")).map((l) => l.page)).toEqual([1, 2, 3]);
  });

  it("keeps what repeats in the middle of the page or on too few pages", () => {
    const pages = [1, 2, 3, 4, 5].map((n) => page([...BODY, { t: "Vote: yes or no", y: 400 }, ...(n < 3 ? [{ t: "Draft", y: 40 }] : [])]));
    expect(readPages(pages).removed).toEqual([]);
  });

  it("in a file of one or two pages, removes only a lone number at the edge", () => {
    expect(readPages([page(BODY, 1), page(BODY, 2)]).removed.map((r) => r.text)).toEqual(["1", "2"]);
    expect(readPages([page([...BODY, { t: "Bylaws of X", y: 36 }]), page([...BODY, { t: "Bylaws of X", y: 36 }])]).removed).toEqual([]);
  });

  it("removes the numbers beside the lines, in the footer's band too", () => {
    const text = (from: number, i: number) => `${TALK} ${String.fromCharCode(0x4e00 + from + i)}`;
    const numbered = (from: number, step: number) =>
      page(
        Array.from({ length: 45 }, (_, i) => {
          const y = 740 - i * 15;
          return [...((i + 1) % step ? [] : [{ t: String(from + i), x: 40, y }]), { t: text(from * step, i), y }];
        }).flat(),
      );
    const { lines, removed } = readPages([numbered(1, 1), numbered(46, 1), numbered(1, 5)]);
    expect(lines.map((l) => l.text)).toEqual([1, 46, 5].flatMap((from) => Array.from({ length: 45 }, (_, i) => text(from, i))));
    expect([removed.length, new Set(removed.map((r) => r.why))]).toEqual([99, new Set(["line number"])]);
  });

  it("removes a header that stands lower on one page, and keeps a title in its words", () => {
    const pages = [1, 2, 3, 4, 5].map((n) =>
      page([{ t: "BYLAWS", x: 280, y: n === 4 ? 715 : 733 }, ...(n === 2 ? [{ t: "BYLAWS", x: 280, y: 690 }] : []), ...BODY]),
    );
    const { lines, removed } = readPages(pages);
    expect(removed.map((r) => r.page)).toEqual([1, 2, 3, 4, 5]);
    expect(lines.filter((l) => l.text === "BYLAWS")).toMatchObject([{ page: 2, y: 690 }]);
  });

  it("keeps the number of an article that starts its page", () => {
    const pages = ["I", "II", "III", "IV", "V"].map((n) => page([`ARTICLE ${n}`, ...BODY]));
    expect(readPages(pages).removed).toEqual([]);
    const running = ["I", "I", "II", "II", "II"].map((n) => page([`ARTICLE ${n}`, ...BODY]));
    expect(readPages(running).removed).toHaveLength(5);
  });

  it("puts a number that is not in the margin back into its line", () => {
    const pages = [one([at("12", 72, 11), at("Ohio", 120, 22), at("7", 72, 6, 686), at("Utah", 120, 22, 686)])];
    expect(readPages(pages).lines.map((l) => [l.text, l.span])).toEqual([
      ["12 Ohio", [0, 6]],
      ["7 Utah", [6, 11]],
    ]);
  });

  it("keeps the numbers of a table's rows", () => {
    const rows = [1, 2, 3, 4].flatMap((n) => [
      { t: String(n), x: 72, y: 600 - n * 30 },
      { t: "Debated and passed by the Committee", x: 110, y: 600 - n * 30 },
      { t: "as it was presented.", x: 110 },
    ]);
    const { lines, removed } = readPages([page([...BODY, ...rows])]);
    expect(removed).toEqual([]);
    expect(lines[2]!.text).toBe("1 Debated and passed by the Committee");
  });

  it("keeps the row numbers of a table on one page of several", () => {
    const row = (n: number) => [
      { t: String(n), x: 40, y: 700 - n * 15 },
      { t: `Cake ${"abcdefghijklmnopqrstuvwxyz"[n]} is for a guest.`, y: 700 - n * 15 },
    ];
    const { lines, removed } = readPages([page(BODY), page(Array.from({ length: 24 }, (_, i) => row(i + 1)).flat()), page(BODY)]);
    expect(removed).toEqual([]);
    expect(lines[3]!.text).toBe("2 Cake c is for a guest.");
  });

  it("puts the numbers beside the lines back into them when the admin says so", () => {
    const numbered = page(
      Array.from({ length: 30 }, (_, i) => [
        { t: String(i + 1), x: 40, y: 640 - i * 15 },
        { t: TALK, y: 640 - i * 15 },
      ]).flat(),
    );
    expect(readPages([numbered]).removed).toHaveLength(30);
    const { lines, removed } = readPages([numbered], [LINE_NUMBERS]);
    expect(removed).toEqual([]);
    expect(lines[6]!.text).toBe(`7 ${TALK}`);
  });

  it("keeps numbers that do not count up, or stand in the text", () => {
    const pages = [page([{ t: "3", x: 50 }, TALK, { t: "9", x: 50 }, TALK, { t: "4", x: 50 }]), page([TALK, TALK, "1", "2", "3"])];
    expect(readPages(pages).removed).toEqual([]);
  });
});

describe("disordered", () => {
  const LINES = ["No member may vote by proxy at any of the meetings", "and every member present shall give ten days notice."];
  it("names a page with two lines drawn in the wrong order, or a word drawn after the rest of its line", () => {
    const swapped = page([{ t: LINES[1]!, y: 686 }, { t: LINES[0]!, y: 700 }, "Cake is for all."]);
    const late = page([
      { t: "The chair may", y: 700 },
      { t: "vote on any motion.", x: 170, y: 700 },
      { t: "not", x: 148, y: 700 },
    ]);
    expect(readPages([page(LINES), swapped, late]).disordered).toEqual([2, 3]);
  });

  it("names the page with a table read column by column, and no other", () => {
    const table = page([
      ...BODY,
      { t: "State", y: 600 },
      { t: "Ohio", y: 580 },
      { t: "Votes", x: 300, y: 600 },
      { t: "12", x: 300, y: 580 },
    ]);
    expect(readPages([page(BODY), table, page(BODY)]).disordered).toEqual([2]);
  });
});

describe("unreadable", () => {
  it("refuses a file without text", () => {
    expect(unreadable([one([at(" ", 72, 3)]), one([])])).toBe(
      "This PDF has no text in it: it is probably a scan. Use one exported from Word or Google Docs.",
    );
  });
  it("refuses a file whose fonts do not say what their letters are", () => {
    const why = "The letters in this PDF cannot be read, because of how its fonts were saved. Export it again, or use another copy.";
    expect(unreadable([page(["The \uE012\uE013 shall meet."])])).toBe(why);
    expect(unreadable([page(["The \uFFFD\uFFFD shall meet."])])).toBe(why);
  });
  it("accepts a bullet or two from a symbol font", () => {
    expect(unreadable([page(["\uF0B7 One", ...BODY, ...BODY, ...BODY])])).toBeNull();
  });
});
