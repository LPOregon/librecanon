import { describe, expect, it } from "vitest";
import { type Block, detect, pagesToCheck, type Part, printedOn } from "./detect";
import { type RawPage, readPages } from "./lines";
import { page } from "./testkit";

type L = Parameters<typeof page>[0][number];
const bold = (t: string, more: object = {}): L => ({ t, font: "Bold", ...more });
/** A paragraph of ordinary text, which fills its first lines. */
const TEXT = [
  "The Party shall meet each year in the month that the Executive Committee has named for it, and",
  "may meet again when one tenth of its members ask for that in writing, by letter or by e-mail.",
];
/** Below the band where a line that stands at the top of several pages is taken for their header. */
const lower = (lines: L[]): L[] => lines.map((l, i) => (i ? l : { y: 660, ...(typeof l === "string" ? { t: l } : l) }));
const read = (...pages: Array<L[] | RawPage>) => readPages(pages.map((p) => (Array.isArray(p) ? page(lower(p)) : p)));
const find = (...pages: Array<L[] | RawPage>): Part[] => detect(read(...pages));
const MARKS = { title: "# ", level1: "## ", level2: "### ", text: "" };
const show = (b: Block) => `${b.out ? `(${b.out}) ` : MARKS[b.role]}${b.text}`;
const shown = (parts: Part[]) => parts.flatMap((p) => p.blocks).map(show);
/** The headings of the only part. */
const heads = (...lines: L[]) => shown(find(lines)).filter((t) => /^##/.test(t));
const PARA = TEXT.join(" ");

describe("heading forms", () => {
  it.each([
    ["Article I", "Article II"],
    ["Article 1", "Article 2"],
    ["ARTICLE ONE", "ARTICLE TWO"],
    ["Rule 1:", "Rule 2:"],
    ["Chapter 1 –", "Chapter 2 –"],
    ["SECTION 1:", "SECTION 2:"],
  ])("%s", (one, two) => {
    expect(heads(bold(`${one} NAME`), ...TEXT, bold(`${two} MEMBERS`), ...TEXT)).toEqual([`## ${one} NAME`, `## ${two} MEMBERS`]);
  });

  it("BYLAW IV, in a run whose first is in the text's own font", () => {
    const lines = ["I", "II", "III", "IV"].flatMap((n, i) => [i ? bold(`BYLAW ${n} - Duties`) : `BYLAW ${n} - Duties`, ...TEXT]);
    expect(heads(...lines)).toEqual(["I", "II", "III", "IV"].map((n) => `## BYLAW ${n} - Duties`));
  });

  it("Section 2.2: to 2.10, which follows 2.9", () => {
    const sections = Array.from({ length: 10 }, (_, i) => `Section 2.${i + 1}: Dues`);
    const lines = [bold("Article I: Name"), ...TEXT, bold("Article II: Members"), ...sections.flatMap((s) => [bold(s), ...TEXT])];
    const [part] = find(lines);
    expect(shown([part!]).filter((t) => t.startsWith("### "))).toEqual(sections.map((s) => `### ${s}`));
    expect([part!.notes, part!.words, part!.numbering]).toEqual([[], { level1: "Article", level2: "Section" }, "roman"]);
  });

  it("ARTICLE TWENTY-ONE, after TWENTY", () => {
    const words = "ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN";
    const names = [...words.split(" "), "NINETEEN", "TWENTY", "TWENTY-ONE"].map((n) => `ARTICLE ${n}. DUES`);
    expect(heads(...names.flatMap((n) => [bold(n), ...TEXT]))).toEqual(names.map((n) => `## ${n}`));
  });

  it.each(["Sec. 1.", "SEC. 1.", "Sec 1:"])("%s, which counts as a section", (one) => {
    const two = one.replace("1", "2");
    const own = [bold(`${one} Dues`), ...TEXT, `${two} Chair. The Chair shall preside at the meetings.`];
    const [part] = find([bold("Article I: Name"), ...TEXT, bold("Article II: Members"), ...own]);
    expect(shown([part!]).slice(3)).toEqual([`### ${one} Dues`, PARA, `### ${two} Chair.`, "The Chair shall preside at the meetings."]);
    expect([part!.notes, part!.words]).toEqual([[], { level1: "Article", level2: "Section" }]);
  });

  it("Sec. 1. at the top level, where there are no articles", () => {
    const [part] = find([bold("Sec. 1. Name"), ...TEXT, bold("Sec. 2. Dues"), ...TEXT]);
    expect(shown([part!])).toEqual(["## Sec. 1. Name", PARA, "## Sec. 2. Dues", PARA]);
    expect(part!.words).toEqual({ level1: "Section", level2: "Section" });
  });

  it("not a sentence that starts with Sec. 2", () => {
    const own = [bold("Sec. 1. Dues"), ...TEXT, "Sec. 2 of the Act applies.", "Sec. 2, as amended, applies."];
    expect(heads(bold("Article I: Name"), ...TEXT, bold("Article II: Members"), ...own)).toHaveLength(3);
  });

  it("a styled 19. where no article has a word", () => {
    const lines = Array.from({ length: 19 }, (_, i) => [bold(`${i + 1}. Corporate Powers`, { h: 14 }), ...TEXT]);
    const parts = find(...lines.map((l) => l));
    expect(
      shown(parts)
        .filter((t) => t.startsWith("## "))
        .at(-1),
    ).toBe("## 19. Corporate Powers");
    expect([parts.length, parts[0]!.words, parts[0]!.numbering]).toEqual([1, { level1: "Section", level2: "Section" }, "decimal"]);
  });

  it("a styled 1. CHAIR under an article", () => {
    expect(
      heads(bold("Article I. OFFICERS"), bold("1. CHAIR"), ...TEXT, bold("2. VICE CHAIRS"), ...TEXT, bold("Article II. DUES"), ...TEXT),
    ).toEqual(["## Article I. OFFICERS", "### 1. CHAIR", "### 2. VICE CHAIRS", "## Article II. DUES"]);
  });

  it("A. NAME, with the numbers inside it left as text", () => {
    const lines = [
      bold("A. NAME"),
      ...TEXT,
      bold("B. OFFICERS"),
      bold("1. CHAIR"),
      ...TEXT,
      bold("2. TREASURER"),
      ...TEXT,
      bold("C. DUES"),
      ...TEXT,
    ];
    expect(heads(bold("ARTICLE I. THE PARTY"), ...lines, bold("ARTICLE II. MEETINGS"), ...TEXT)).toEqual([
      "## ARTICLE I. THE PARTY",
      "### A. NAME",
      "### B. OFFICERS",
      "### C. DUES",
      "## ARTICLE II. MEETINGS",
    ]);
  });
});

describe("what is not a heading", () => {
  it("a numbered item in the text's own font", () => {
    expect(heads(bold("Article I. OFFICERS"), ...TEXT, "1. No offices shall be combined.", bold("Article II. DUES"), ...TEXT)).toHaveLength(
      2,
    );
  });

  it("an article cited at the start of a wrapped line", () => {
    const lines = [
      bold("Article I. NAME"),
      ...TEXT,
      bold("Article II. REMOVAL"),
      "A member may be removed at a hearing of the Committee, and it shall be stated in the notice under",
      "Article III, Section 2 that at such hearing the member may speak.",
      bold("Article III. HEARINGS"),
      ...TEXT,
    ];
    const parts = find(lines);
    expect(shown(parts).filter((t) => t.startsWith("##"))).toHaveLength(3);
    expect(shown(parts)).toContain(`${lines[4] as string} ${lines[5] as string}`);
  });

  it("a sentence that starts a line with an article of the run that is long past", () => {
    const articles = Array.from({ length: 16 }, (_, i) => [
      bold(`Article ${i + 1}. Delegates`),
      "The delegates shall be chosen at a convention of the Party by the procedure that is set down in",
      "Article 5. Such representatives shall serve for one year.",
    ]);
    const parts = find(...articles);
    expect([parts.length, shown(parts).filter((t) => t.startsWith("## ")).length, parts[0]!.notes]).toEqual([1, 16, []]);
  });

  it("a citation alone on its line between two bylaws", () => {
    const names = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII"];
    const lines = names.map((n) => [
      bold(`BYLAW ${n} - Duties`),
      "a. Failure to meet the requirements of the Party for membership as they are enumerated in the text of",
      { t: "Bylaw IX.", x: 90 },
      ...TEXT,
    ]);
    expect(shown(find(...lines)).filter((t) => t.startsWith("##"))).toEqual(names.map((n) => `## BYLAW ${n} - Duties`));
  });

  it("a stray styled one, which is noted", () => {
    const parts = find([bold("Article I. NAME"), ...TEXT, bold("Article IX"), ...TEXT, bold("Article II. DUES"), ...TEXT]);
    expect(shown(parts).filter((t) => t.startsWith("##"))).toEqual(["## Article I. NAME", "## Article II. DUES"]);
    expect(parts[0]!.notes).toEqual(["“Article IX” on page 1 was read as text."]);
  });
});

describe("where a heading ends", () => {
  it("ends before the text in a short document whose every section starts in bold on the text's own line", () => {
    const section = (n: number, y: number): L[] => [
      { t: `Section ${n}. Name.`, font: "Bold", y },
      { t: "The name of the party is The Birthday Party, and it may be called the", x: 165, y },
      "Party in these documents.",
    ];
    expect(
      heads(
        bold("Article I. Name", { h: 13 }),
        ...section(1, 600),
        ...section(2, 560),
        bold("Article II. Cake", { h: 13, y: 520 }),
        ...section(1, 500),
      ),
    ).toEqual(["## Article I. Name", "### Section 1. Name.", "### Section 2. Name.", "## Article II. Cake", "### Section 1. Name."]);
  });

  /** The blocks of one section under two articles, where the text is all in one font. */
  const section = (...lines: L[]) => shown(find([bold("Article I. NAME"), ...TEXT, bold("Article II. OFFICERS"), ...lines])).slice(3);

  it("after the number, where a sentence follows", () => {
    expect(
      section("Section 1. A member of the County Party shall be any person who lives in the county and", "is registered to vote."),
    ).toEqual(["### Section 1.", "A member of the County Party shall be any person who lives in the county and is registered to vote."]);
    expect(
      section("Section 1: Organizations applying for charter as affiliates shall do so on the form that the", "Board has adopted.")[0],
    ).toBe("### Section 1:");
  });

  it("after the name, where the text follows on the same line", () => {
    expect(
      section("Section 1. County Chair. The County Chair shall be the chief executive officer of the Party", "and its voice."),
    ).toEqual(["### Section 1. County Chair.", "The County Chair shall be the chief executive officer of the Party and its voice."]);
    expect(section("Section 1 – President. It shall be the duty of the president to preside at all the meetings", "of the club.")).toEqual([
      "### Section 1 – President.",
      "It shall be the duty of the president to preside at all the meetings of the club.",
    ]);
  });

  it("gives the heading and its text their own characters of the line", () => {
    const blocks = find([bold("Article I. A"), ...TEXT, bold("Article II. B"), "Section 1. Dues. Each member pays."])[0]!.blocks.slice(-2);
    const [start] = blocks[0]!.spans[0]!;
    expect(blocks.map((b) => b.spans)).toEqual([[[start, start + 14]], [[start + 14, start + 29]]]);
  });

  it("after a colon", () => {
    const planks = Array.from({ length: 3 }, (_, i) => [
      bold(`${i + 1}. Government Pensions: The Legislature shall write new rules for the pensions of the state.`),
      ...TEXT,
    ]).flat();
    expect(shown(find(planks)).slice(0, 2)).toEqual([
      "## 1. Government Pensions:",
      `The Legislature shall write new rules for the pensions of the state.`,
    ]);
    // The number and the name in bold, and the text after them not.
    const mixed = find(
      ...[62, 63, 64].map((_, i): RawPage => {
        const p = page(lower([...TEXT, { t: `${i + 1}. Government Pensions:`, font: "Bold", y: 600 }, ...TEXT]));
        p.items.splice(3, 0, { str: "The Legislature shall write", x: 220, y: 600, w: 150, h: 11, font: "Body" });
        return p;
      }),
    );
    expect(shown(mixed).slice(1, 3)).toEqual(["## 1. Government Pensions:", `The Legislature shall write ${PARA}`]);
  });

  it("at the end of a name that wraps, on the next page too", () => {
    const long = bold("ARTICLE II. STANDING COMMITTEES OF THE PARTY AND THE ELECTION OF THEIR CHAIRS AND");
    expect(heads(bold("ARTICLE I. NAME"), ...TEXT, long, bold("VICE CHAIRS"), ...TEXT)[1]).toBe(
      "## ARTICLE II. STANDING COMMITTEES OF THE PARTY AND THE ELECTION OF THEIR CHAIRS AND VICE CHAIRS",
    );
    expect(shown(find([bold("ARTICLE I. NAME"), ...TEXT, long], [bold("VICE CHAIRS"), ...TEXT]))[2]).toMatch(/CHAIRS AND VICE CHAIRS$/);
  });

  it("takes in the name below the number, in another font", () => {
    const lines = ["ONE", "TWO"].flatMap((n) => [bold(`ARTICLE ${n}`), { t: "National Convention", font: "BoldItalic" }, ...TEXT]);
    expect(heads(...lines)).toEqual(["## ARTICLE ONE National Convention", "## ARTICLE TWO National Convention"]);
  });

  it("before a list named after the colon", () => {
    expect(
      section("Section 1. The officers are: the chair, who presides at every meeting, and the treasurer, who", "keeps the money.")[0],
    ).toBe("### Section 1.");
  });
});

const articles = (names: string[], extra: (n: number) => L[] = () => []): L[] =>
  names.flatMap((name, i) => [bold(`Article ${i + 1}. ${name}`), ...extra(i), ...TEXT, ...TEXT, ...TEXT, ...TEXT]);
const NAMES = ["Name", "Members", "Officers"];

describe("contents and cover", () => {
  const out = (parts: Part[], why: Block["out"]) =>
    parts
      .flatMap((p) => p.blocks)
      .filter((b) => b.out === why)
      .map((b) => b.text);

  it("takes out a list with dots, and keeps every heading", () => {
    const list = NAMES.map((n, i) => `Article ${i + 1}. ${n} ............ ${i + 2}`);
    const parts = find([bold("TABLE OF CONTENTS"), ...list], articles(NAMES));
    expect(out(parts, "contents")).toEqual(["TABLE OF CONTENTS", ...list]);
    expect([parts.length, shown(parts).filter((t) => t.startsWith("## ")).length]).toEqual([1, 3]);
  });

  it("takes out a list without dots or numbers, with the sections between its articles", () => {
    const list = NAMES.flatMap((n, i) => [`Article ${i + 1}. ${n}`, `${i + 1}.1 Rules`, `${i + 1}.2 Exceptions`]);
    const parts = find(
      list.slice(0, 7),
      articles(NAMES, (i) => [bold(`Section ${i + 1}.1 Rules`), ...TEXT, bold(`Section ${i + 1}.2 Exceptions`)]),
    );
    expect(out(parts, "contents")).toEqual(list.slice(0, 7));
    const names = shown(parts).filter((t) => t.startsWith("##"));
    expect([names.length, parts[0]!.notes]).toEqual([9, []]);
  });

  it("takes out entries that wrap, and leaders of every kind", () => {
    const list = [
      "Article 1. Name…….2",
      "Article 2. Members",
      "of the Party and its clubs ____ 3",
      "Article 3. Officers 4",
      "APPENDIX.",
      "A. Conduct……………..9",
      "B. Clubs 12",
    ];
    const parts = find([...list, bold("BYLAWS OF THE PARTY", { h: 16, y: 300 })], articles(NAMES));
    expect(out(parts, "contents")).toEqual(list);
    expect(shown(parts)).toContain("# BYLAWS OF THE PARTY");
  });

  it("keeps a title on the next page whose words the text has again", () => {
    const list = NAMES.map((n, i) => `Article ${i + 1}. ${n} ............ ${i + 2}`);
    const title = bold("THE COUNTY PARTY", { h: 16 });
    const parts = find(list, [title, ...articles(NAMES)], [title, ...TEXT]);
    expect(shown(parts)[3]).toBe("# THE COUNTY PARTY");
  });

  it("takes out a list in other words than the headings'", () => {
    const list = [
      "I. Name ........ 1",
      "II. Members ........ 2",
      "III. Officers ........ 3",
      "ADDENDA",
      "I. Dues ........ 9",
      "II. Conduct ........ 11",
    ];
    const parts = find([bold("BYLAWS OF THE PARTY"), "ARTICLES PAGE", ...list, ...articles(NAMES)]);
    expect(out(parts, "contents")).toEqual(["ARTICLES PAGE", ...list]);
    expect(shown(parts)[0]).toBe("# BYLAWS OF THE PARTY");
  });

  it("keeps a mission statement after the list, with its heading", () => {
    const list = NAMES.map((n, i) => `Article ${i + 1}. ${n}`);
    const parts = find([
      bold("Party Bylaws", { h: 20 }),
      bold("Contents"),
      ...list,
      bold("MISSION STATEMENT"),
      ...TEXT,
      ...articles(NAMES),
    ]);
    expect(shown(parts).slice(0, 7)).toEqual([
      "# Party Bylaws",
      ...["Contents", ...list].map((t) => `(contents) ${t}`),
      "MISSION STATEMENT",
      PARA,
    ]);
  });

  it("takes out the cover before a list, but for the title, and never a preamble", () => {
    const list = NAMES.map((n, i) => `Article ${i + 1}. ${n} ............ ${i + 2}`);
    const cover = ["The Party", "Of the County", "May 2026"];
    const title = bold("BYLAWS OF THE PARTY", { h: 16 });
    const covered = find(cover, list, [title, ...articles(NAMES)]);
    expect(out(covered, "cover")).toEqual(cover);
    expect(shown(covered)).toContain("# BYLAWS OF THE PARTY");
    const preamble = find([title, ...TEXT, bold("Our Creed"), ...TEXT], list, articles(NAMES));
    expect(out(preamble, "cover")).toEqual([]);
    expect(shown(preamble).slice(0, 4)).toEqual(["# BYLAWS OF THE PARTY", PARA, "Our Creed", PARA]);
  });

  it("keeps everything before the first article where there is no list", () => {
    const parts = find([bold("THE CHARTER", { h: 16 }), bold("PREAMBLE"), ...TEXT, ...articles(NAMES)]);
    expect(shown(parts).slice(0, 4)).toEqual(["# THE CHARTER", "PREAMBLE", PARA, "## Article 1. Name"]);
    expect(parts.flatMap((p) => p.blocks).filter((b) => b.out)).toEqual([]);
  });

  it("does not take the short rules of one committee for a list of the next one's", () => {
    const rules = (...more: L[]) =>
      ["Purpose", "Members", "Meetings"].flatMap((n, i) => [`${i + 1}. ${n}`, "As the Committee decides.", ...more]);
    const parts = find([...articles(NAMES), ...rules()], [...rules(...TEXT, ...TEXT)]);
    expect(out(parts, "contents")).toEqual([]);
  });

  it("does not ask for a check of the order of a list in two columns", () => {
    const list = NAMES.map((n, i): L => ({ t: `Article ${i + 1}. ${n}`, ...(i === 2 && { x: 320, y: 680 }) }));
    const all = read(list, articles(NAMES));
    expect([all.disordered, pagesToCheck(all, detect(all))]).toEqual([[1], []]);
    const table = read(articles(NAMES), [
      { t: "Ohio", y: 500 },
      { t: "Twelve", x: 300, y: 600 },
    ]);
    expect(pagesToCheck(table, detect(table))).toEqual([2]);
  });
});

describe("parts", () => {
  it("a charter and its bylaws", () => {
    const parts = find(
      [bold("CHARTER", { h: 16 }), ...articles(NAMES)],
      [bold("BYLAWS", { h: 16 }), bold("Adopted under the Charter"), ...articles(NAMES)],
    );
    expect(parts.map((p) => [show(p.blocks[0]!), p.blocks.filter((b) => b.role === "level1").length])).toEqual([
      ["# CHARTER", 3],
      ["# BYLAWS", 3],
    ]);
    const ids = parts.flatMap((p) => p.blocks.map((b) => b.id));
    expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b));
  });

  it("starts at the title that heads its page, over a preamble", () => {
    const parts = find(articles(NAMES), [bold("RULES OF THE PARTY", { h: 16 }), ...TEXT, ...articles(NAMES)]);
    expect(shown([parts[1]!]).slice(0, 2)).toEqual(["# RULES OF THE PARTY", PARA]);
  });

  it("articles, then rules, then bare numbers as large", () => {
    const run = (word: string, n: number) =>
      Array.from({ length: n }, (_, i) => [bold(`${word}${i + 1}${word ? ":" : "."} Order`), ...TEXT]).flat();
    const parts = find(
      run("ARTICLE ", 18),
      [bold("Special Rules", { h: 16 }), ...run("RULE ", 10)],
      [bold("Court Rules", { h: 16 }), ...run("", 9)],
    );
    expect(parts.map((p) => [show(p.blocks[0]!), p.blocks.filter((b) => b.role === "level1").length, p.numbering])).toEqual([
      ["## ARTICLE 1: Order", 18, "arabic"],
      ["# Special Rules", 10, "arabic"],
      ["# Court Rules", 9, "decimal"],
    ]);
  });

  it("one, where addenda with sections of their own follow the articles", () => {
    const roman = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
    const main = roman.map((n, i) => [
      bold(`Article ${n} – Dues`),
      bold(`Section ${i + 1}.01. Name.`),
      ...TEXT,
      bold(`Section ${i + 1}.02. Dues.`),
      ...TEXT,
    ]);
    const more = roman
      .slice(0, 8)
      .map((n) => [
        bold(`ADDENDUM ${n}: POLICY`),
        bold("SECTION 1. SCOPE"),
        ...TEXT,
        bold("1. Motions"),
        bold("2. Debate"),
        bold("3. Votes"),
      ]);
    const parts = find(...main, ...more);
    const count = (role: Block["role"]) => parts[0]!.blocks.filter((b) => b.role === role).length;
    expect([parts.length, count("level1"), count("level2"), parts[0]!.notes]).toEqual([1, 20, 32, []]);
  });

  it("one without headings, where nothing is numbered", () => {
    const parts = find([bold("Platform of the Party", { h: 16 }), ...TEXT, bold("Justice"), ...TEXT, "1. No tax.", "2. No toll."]);
    expect(parts).toMatchObject([{ words: null, notes: [] }]);
    expect(shown(parts)).toEqual(["# Platform of the Party", PARA, "Justice", PARA, "1. No tax.", "2. No toll."]);
  });

  it("none for a file without lines", () => expect(detect({ lines: [], removed: [], disordered: [], unsure: [] })).toEqual([]));
});

describe("gaps in a run", () => {
  it("notes an article that is missing", () => {
    const parts = find(["I", "II", "III", "V", "VI"].flatMap((n) => [bold(`Article ${n}. Dues`), ...TEXT]));
    expect([shown(parts).filter((t) => t.startsWith("## ")).length, parts[0]!.notes]).toEqual([
      5,
      ["Article IV is missing between III and V."],
    ]);
  });

  it("notes where bare numbers stop", () => {
    const parts = find([1, 2, 3, 5, 6].flatMap((n) => [bold(`${n}. Dues`, { h: 14 }), ...TEXT]));
    expect([shown(parts).filter((t) => t.startsWith("## ")).length, parts[0]!.notes]).toEqual([
      3,
      ["“5.” on page 1 was read as text: the numbers stop at 3."],
    ]);
  });

  it("notes a section that is missing or stands twice", () => {
    const sections = (...ns: string[]) => ns.flatMap((n) => [bold(`Section ${n}. Dues`), ...TEXT]);
    const parts = find([bold("Article I. A"), ...sections("1", "2", "2", "3"), bold("Article II. B"), ...sections("1", "4", "5")]);
    expect(shown(parts).filter((t) => t.startsWith("### "))).toHaveLength(7);
    expect(parts[0]!.notes).toEqual([
      "“Section 2” on page 1 has the same number as the heading before it, in Article I.",
      "Section 2 and the 1 after it are missing between 1 and 4, in Article II.",
    ]);
    const decimal = find([bold("Article I. A"), ...sections("1.1", "1.2", "1.4"), bold("Article II. B"), ...TEXT]);
    expect(decimal[0]!.notes).toEqual(["Section 1.3 is missing between 1.2 and 1.4."]);
  });
});

describe("paragraphs", () => {
  it("keeps the items of a list apart that end in no punctuation", () => {
    const after = (items: L[]) => shown(find([...TEXT, ...items])).slice(1);
    const items = ["(1) Cake", "(2) Candles", "(3a) Hats", "(3b) Balloons", "(4) Music"].map((t) => ({ t, x: 100 }));
    expect(after(items)).toEqual(items.map((i) => i.t));
    for (const list of [
      ["i. Cake", "ii. Candles"],
      ["✓ Hats", "✓ Balloons"],
    ])
      expect(after(list)).toEqual(list);
    const full = "a. Cakes of more than one layer, which the baker brings to every meeting the chair calls in";
    expect(after([full, { t: "June", x: 90 }, "b. Candles"])).toEqual([`${full} June`, "b. Candles"]);
  });

  it("does not take a reference at the start of a line for the next item", () => {
    const line = "(b) the secretary keeps the list of members, the calendar and what is set out under the letter";
    expect(shown(find([line, "(c) below, and reads it out at every meeting."]))).toHaveLength(1);
    expect(shown(find(["(b) the secretary", "(e) and more"]))).toHaveLength(1);
  });

  const ARTICLES = [bold("Article I. A"), ...TEXT, bold("Article II. B")];
  const after = (...lines: L[]) => shown(find([...ARTICLES, ...lines])).slice(3);

  it("end at an item, after a gap, and after a short line that ends a sentence", () => {
    expect(
      after(
        "The officers are:",
        { t: "(a) the chair, who presides at every meeting of the Party and of its Executive Committee and", x: 90 },
        { t: "signs what it adopts;", x: 108 },
        { t: "(b) the treasurer.", x: 90 },
        "They serve for two years.",
        "No one serves twice",
        { t: "without a vote.", y: 480 },
      ),
    ).toEqual([
      "The officers are:",
      "(a) the chair, who presides at every meeting of the Party and of its Executive Committee and signs what it adopts;",
      "(b) the treasurer.",
      "They serve for two years.",
      "No one serves twice",
      "without a vote.",
    ]);
  });

  it("go on over a page break, with the footer taken from inside", () => {
    const pages = [1, 2, 3].map((n) =>
      page(
        lower([
          ...(n === 1 ? ARTICLES : []),
          ...(n > 1 ? ["until their successors are elected."] : []),
          ...TEXT,
          "They vote.",
          "The officers shall serve for two years and",
          { t: `Page ${n}`, x: 280, y: 40 },
        ]),
      ),
    );
    const parts = find(...pages);
    const block = parts[0]!.blocks.find((b) => b.text.startsWith("The officers"))!;
    expect([block.text, block.page]).toEqual(["The officers shall serve for two years and until their successors are elected.", 1]);
    const [[a, b], [c, d]] = block.spans as [[number, number], [number, number]];
    expect([block.spans.length, b - a + (d - c), c - b, block.breaks]).toEqual([
      2,
      block.text.replace(/ /g, "").length,
      "Page1".length,
      [b],
    ]);
  });

  it("end at a page break where the sentence did", () => {
    expect(shown(find([...ARTICLES, ...TEXT], ["A new sentence."])).slice(-2)).toEqual([PARA, "A new sentence."]);
  });
});

describe("a word broken at a line's end", () => {
  const broken = (before: string, after: string, ...more: L[]) => {
    const line = `An amendment of these rules needs a vote of the members who are present and voting, by ${before}`;
    const parts = find([bold("Article I. A"), ...more, bold("Article II. B"), line, `${after} of them.`]);
    const block = parts[0]!.blocks.at(-1)!;
    return { text: block.text, hyphens: block.hyphens, block };
  };

  it("is settled by the same word elsewhere, and asked about where there is none or both", () => {
    expect(broken("two-", "thirds", "It needs two-thirds.").hyphens).toMatchObject([{ before: "two", after: "thirds", choice: "keep" }]);
    expect(broken("mem-", "bers", "The members meet.").hyphens).toMatchObject([{ before: "mem", after: "bers", choice: "join" }]);
    expect(broken("two-", "thirds").hyphens).toMatchObject([{ choice: null }]);
    expect(broken("two-", "thirds", "Two-thirds or twothirds.").hyphens).toMatchObject([{ choice: null }]);
  });

  it("keeps the hyphen between two numbers", () => {
    expect(broken("the term of 2027-", "2028").hyphens).toMatchObject([{ before: "2027", after: "2028", choice: "keep" }]);
  });

  it("is no word, and takes no space, after a slash or a long dash", () => {
    for (const [line, next] of [
      ["a cake and/", "or a candle"],
      ["see https://example.org/", "bylaws"],
      ["see https://", "example.org"],
      ["the term 2027–", "2028"],
    ] as const)
      expect(broken(line, next)).toMatchObject({ text: expect.stringContaining(line + next), hyphens: [] });
  });
  it("keeps its hyphen in the text, without a space, and says where it is", () => {
    const { text, hyphens, block } = broken("two-", "thirds");
    expect(text).toMatch(/by two-thirds of them\.$/);
    const solid = text.replace(/\s/g, "");
    expect(solid[hyphens[0]!.at - block.spans[0]![0]]).toBe("-");
    expect(block.breaks).toEqual([hyphens[0]!.at + 1]);
  });

  it("is two words in “pre- and post-election”", () => {
    expect(broken("pre-", "and post-election")).toMatchObject({
      hyphens: [],
      text: expect.stringContaining("pre- and post-election") as string,
    });
  });
});

it("reads lines that are long, or all dots, without getting stuck", () => {
  const dots = ["ARTICLE 1" + ".".repeat(5000) + "NAME", "ARTICLE 2" + " .".repeat(5000) + "x", "x" + ". ".repeat(5000) + "y"];
  const parts = find([...dots, "a-".repeat(5000), "b", "1".repeat(5000)]);
  expect(shown(parts).join("").length).toBeGreaterThan(40_000);
}, 2000);

it("gives the same blocks each time for the same lines", () => {
  const all = read(articles(NAMES), articles(NAMES));
  expect(detect(all)).toEqual(detect(all));
});

describe("lines printed on every page", () => {
  const signed = { t: "Signed by the chair: ____ Date: ____", y: 60 };
  const printed = (foot: L) => [1, 2, 3].map((n) => page([...lower(TEXT), foot], n));

  it("are listed by what they have in common, and marked where they read like text", () => {
    const list = (foot: L) => printedOn(readPages(printed(foot))).map(({ example, pages, check }) => [example, pages, check]);
    expect(list(signed)).toEqual([
      [signed.t, [1, 2, 3], false],
      ["1", [1, 2, 3], false],
    ]);
    expect(list({ t: "The member pays the fee.", y: 60 })[0]).toEqual(["The member pays the fee.", [1, 2, 3], true]);
    expect(list({ t: "(c) Candles", y: 60 })[0]![2]).toBe(true);
    expect(list({ t: "Bylaws of The Birthday Party – Page 3 of 9", y: 60 })[0]![2]).toBe(false);
  });

  it("put back, leave the other blocks their ids", () => {
    const line = { t: "Signed by the chair.", y: 60 };
    const pages = printed(line);
    const before = detect(readPages(pages)).flatMap((p) => p.blocks);
    const after = detect(readPages(pages, [printedOn(readPages(pages))[0]!.pattern])).flatMap((p) => p.blocks);
    expect(after.filter((b) => b.text === line.t)).toHaveLength(3);
    for (const b of before) expect(after.find((a) => a.id === b.id)?.text).toBe(b.text);
  });
});
