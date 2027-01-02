import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  bodyStats,
  composeDocument,
  countProblem,
  cycleSlug,
  headingsOf,
  importChanges,
  importDocument,
  importParts,
  importPlace,
  compareWarning,
  unknownKeys,
  validateStatuses,
  wordCount,
  missingRuleMessages,
} from "./admin";
import { bodyStart } from "./redline";
describe("cycleSlug (SPEC §11)", () => {
  it("keeps a plain year", () => {
    expect(cycleSlug("2027")).toBe("2027");
  });
  it("maps runs of other characters to one dash, with none at either end", () => {
    expect(cycleSlug("2026 / 27")).toBe("2026-27");
    expect(cycleSlug("2026-27!")).toBe("2026-27");
    expect(cycleSlug("'27")).toBe("27");
  });
});

describe("status config validation", () => {
  it("flags duplicate ids", () => {
    const r = validateStatuses([
      { id: "discussing", applies_to: ["proposal"] },
      { id: "discussing", applies_to: ["amendment"] },
    ]);
    expect(r.errors.join(" ")).toMatch(/duplicate/i);
  });
  it("flags two defaults for one kind", () => {
    const r = validateStatuses([
      { id: "a", applies_to: ["proposal"], default: true },
      { id: "b", applies_to: ["proposal"], default: true },
    ]);
    expect(r.errors.join(" ")).toMatch(/default/);
  });
  it("flags a bad charset id", () => {
    const r = validateStatuses([{ id: "Under Review!", applies_to: ["proposal"] }]);
    expect(r.errors.join(" ")).toMatch(/charset|characters/i);
  });
});

describe("config unknown keys", () => {
  it("lists unknown keys as warnings", () => {
    expect(unknownKeys({ cycle: "2027", cyle: "2027" }, ["cycle"])).toEqual(["cyle"]);
  });
});

describe("import of a published text (SPEC §4, §15; tools/bylaws2md.py; R14)", () => {
  const built = (src: string) => importDocument(src);
  it("keeps a Markdown source's lines, splitting each into sentences, and collapses blank runs", () => {
    const r = built(
      "# T\n\n\n(a) First claim. Second claim.\n\n- one\n- two\n| a | b |\n\nIt presides (see Art. V.)\nThe secretary keeps minutes. The chair signs.\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.text).toBe(
      "# T\n\n(a) First claim. Second claim.\n\n- one\n- two\n| a | b |\n\nIt presides (see Art. V.)\nThe secretary keeps minutes.\nThe chair signs.\n",
    );
    expect(r.builtWords).toBe(r.sourceWords);
  });
  it("drops page-number lines and the ### end mark, lists them, and counts without them", () => {
    const r = built("Body one.\n12\nBody two.\n###\n");
    expect(r.errors).toEqual([]);
    expect([r.sourceWords, r.builtWords]).toEqual([4, 4]);
    expect(r.dropped).toEqual([
      { line: 2, text: "12" },
      { line: 4, text: "###" },
    ]);
    expect(r.text).toBe("Body one.\nBody two.\n");
  });
  it("stops at the ### end mark, as bylaws2md.py does: the signature block after it is left out and listed", () => {
    const r = built("Body one.\n###\n\n6\nDuly adopted October 15, 2025.\n__________\nSonja, Chair\n");
    expect(r.errors).toEqual([]);
    expect(r.text).toBe("Body one.\n");
    expect(r.dropped).toEqual([{ line: 2, text: "### and the 4 lines after it" }]);
  });
  it("leaves a 'Page 3 of 12' footer in the text and lists lines that repeat", () => {
    const r = built("Body one.\nPage 3 of 12\n\nBody two.\nPage 3 of 12\n\nBody three.\nPage 3 of 12\n");
    expect(r.errors).toEqual([]);
    expect(r.dropped).toEqual([]);
    expect(r.text).toContain("Page 3 of 12");
    expect(r.repeated).toEqual(["Page 3 of 12"]);
  });
  it("joins a hard-wrapped sentence, across a page number and the blank lines of a page break", () => {
    expect(built("The chair shall\n7\npreside. The secretary shall keep\nminutes.\n").text).toBe(
      "The chair shall preside.\nThe secretary shall keep minutes.\n",
    );
    const r = built("The chair shall\n\n\n12\n\npreside.\n");
    expect(r.errors).toEqual([]);
    expect(r.text).toBe("The chair shall preside.\n");
  });
  it("a blank line after the end of a sentence ends the paragraph; without one the lines are the same paragraph", () => {
    expect(built("One ends here.\n\nnext starts lowercase.\n").text).toBe("One ends here.\n\nnext starts lowercase.\n");
    expect(built("One ends here.\nnext starts lowercase.\n").text).toBe("One ends here. next starts lowercase.\n");
  });
  it("does not mistake a wrapped line starting with a short word and a period, or with 'Section 7 of', for a heading", () => {
    expect(built("The members shall keep the\nrule. The chair shall preside.\n").text).toBe(
      "The members shall keep the rule.\nThe chair shall preside.\n",
    );
    expect(built("Charges brought pursuant to\nSection 7 of Article IV are heard.\n").text).toBe(
      "Charges brought pursuant to Section 7 of Article IV are heard.\n",
    );
  });
  it("joins a wrapped list item onto its marker line and starts each item afresh", () => {
    const r = built("Each must:\n(a) The chair shall\npreside over meetings; or\n(b) The secretary.\n");
    expect(r.text).toBe("Each must:\n\n(a) The chair shall preside over meetings; or\n\n(b) The secretary.\n");
  });
  it.each([
    "Sec. 1. Name",
    "SEC. 1. Name",
    "Sec 1: Name",
    "SECTION 1. Name",
    "SECTION 1: Name",
    "SECTION 1 – Name",
    "Section 1. Name",
    "Section 1 – Name",
    "Section 1: Name",
  ])("writes sections as the stored text has them, at its level: %s", (one) => {
    const two = one.replace("1", "2").replace("Name", "Dues");
    const text = (marks: string) => `${marks} ${one}\n\nA.\n\n${marks} ${two}\n\nEach member pays.\n`;
    const paste = `${one}\nA.\n${two}\nEach member\npays.\n`;
    const only = importDocument(`BYLAWS\n\n${paste}`, `# T\n\n${text("##")}`);
    expect([only.text, only.dropped.map((d) => d.text)]).toEqual([text("##"), ["BYLAWS"]]);
    const under = "## Article I – Name\n\n";
    expect(importDocument(`Article I. Name\n${paste}`, under + text("###")).text).toBe(under + text("###"));
  });
  it.each(["ARTICLE I. NAME", "ARTICLE ONE. NAME", "Article One: Name", "Chapter One – Name", "BY-LAW 1. NAME", "SECTION I – Name"])(
    "writes articles as the stored text has them: %s",
    (one) => {
      const stored = `## ${one}\n\n### Section 1. Dues\n\nTen.\n`;
      expect(importDocument(`BYLAWS\n\n${one}\nSection 1. Dues. Ten.\n`, stored).text).toBe(stored);
    },
  );
  it("splits a section's text from its name at the top level too", () => {
    const stored = "## Sec. 1. Name\n\nA.\n";
    expect(importDocument("Sec. 1. Name. The name\nis Cake.\n", stored).text).toBe("## Sec. 1. Name\n\nThe name is Cake.\n");
  });
  it("keeps articles articles where one heading beside them is a SEC. 1", () => {
    const stored = "## Article I – Name\n\nA.\n\n## SEC. 1. Transition\n\nB.\n";
    const r = importDocument("BYLAWS\n\nARTICLE I. Name\nSec. 1. Title\nCake.\n", stored);
    expect([r.text, r.dropped.map((d) => d.text)]).toEqual(["## Article I – Name\n\n### Sec. 1. Title\n\nCake.\n", ["BYLAWS"]]);
  });
  it.each(["The Ten Principles", "Schedule Two", "Phase One Goals", "Schedule 2"])(
    "is not led astray by a heading “%s” before the articles",
    (name) => {
      for (const article of ["Article I – Name", "ARTICLE ONE. Name"]) {
        const stored = `## ${name}\n\nA.\n\n## ${article}\n\nCake.\n`;
        expect(importDocument(`${article}\nCake.\n`, stored).text).toBe(`## ${article}\n\nCake.\n`);
      }
    },
  );
  it("keeps SECTION 1 over Sec. 1", () => {
    const stored = "## SECTION 1 – Name\n\n### Sec. 1. Dues\n\nTen.\n\n## SECTION 2 – Meetings\n\n### Sec. 1. Call\n\nAny.\n";
    expect(importDocument("SECTION 1. Name\nSec. 1. Dues\nTen.\nSECTION 2. Meetings\nSec. 1. Call\nAny.\n", stored).text).toBe(stored);
  });
  it("leaves a section number with a letter after a hyphen in its sentence", () => {
    expect(built("The rule is this.\nSection 12-A Applies.\n").text).toBe("The rule is this.\nSection 12-A Applies.\n");
  });
  it("turns articles, sections and Provisos into the stored heading form", () => {
    const r = built(
      "ARTICLE I – NAME\nThe name is X.\n\nARTICLE IV: MEMBERSHIP\nSec. 1. Classes of Membership. There shall be three\nclasses.\nSec. 2. Registered Members\nThe registered members shall vote.\nProvisos:\nThis takes effect later.\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.text).toBe(
      "## Article I – NAME\n\nThe name is X.\n\n## Article IV – MEMBERSHIP\n\n### Sec. 1. Classes of Membership\n\nThere shall be three classes.\n\n### Sec. 2. Registered Members\n\nThe registered members shall vote.\n\n## Provisos\n\nThis takes effect later.\n",
    );
    expect([r.sourceWords, r.builtWords]).toEqual([34, 34]);
    expect(built("Article Information is public.\n").text).toBe("Article Information is public.\n");
    for (const sec of ["SEC.", "SEC", "Sec", "SECTION", "Section"])
      expect(built(`ARTICLE I\n${sec} 1. Dues\nTen.\n`).text).toBe("## Article I\n\n### Sec. 1. Dues\n\nTen.\n");
    expect(built("Sec. 6. Resignation from Membership\n\nEach member may resign.\n").text).toBe(
      "### Sec. 6. Resignation from Membership\n\nEach member may resign.\n",
    );
    expect(built("Sec. 4. The Executive Committee shall\nmeet monthly.\n").text).toBe(
      "### Sec. 4.\n\nThe Executive Committee shall meet monthly.\n",
    );
  });
  it("joins a word broken at a line-end hyphen and lists it", () => {
    const r = built("A two-\nthirds vote.\n");
    expect(r.text).toBe("A two-thirds vote.\n");
    expect(r.hyphenated).toEqual([{ line: 1, text: "two-thirds" }]);
    expect(r.errors).toEqual([]);
  });
  it("normalises line breaks, invisible characters, odd spaces and runs of spaces, and reads front matter after a BOM", () => {
    const r = built("\uFEFF---\r\ntitle: X\r\n---\r\n\r\n# T\r\n\r\nThe\u00A0chair\u200B  shall\tpreside.\u2028Next one.\r\n");
    expect(r.front).toEqual(["---", "title: X", "---"]);
    expect(r.text).toBe("# T\n\nThe chair shall preside.\nNext one.\n");
    expect(r.errors).toEqual([]);
  });
  it("refuses text that was not read as UTF-8, a control character, and an empty body", () => {
    expect(built("Caf\uFFFD.\n").errors.join(" ")).toMatch(/not UTF-8/);
    expect(built("A\u0007b.\n").errors.join(" ")).toMatch(/control character/);
    expect(built("12\n\n").errors.join(" ")).toMatch(/is empty/);
  });
  it("keeps a pasted file's front matter out of the build and the counts, with source line numbers", () => {
    const r = built("---\ntitle: New\nadopted: x\n---\n\n# New\n\nOne two.\n9\n");
    expect(r.errors).toEqual([]);
    expect(r.front).toEqual(["---", "title: New", "adopted: x", "---"]);
    expect(r.text).toBe("# New\n\nOne two.\n");
    expect(r.sourceWords).toBe(3);
    expect(r.dropped).toEqual([{ line: 9, text: "9" }]);
  });
  it("counts words without heading marks or a lone dash, and reports a mismatch", () => {
    expect(wordCount("## Article I – Name\none  two")).toBe(5);
    expect(countProblem(3, 3)).toBeNull();
    expect(countProblem(3, 2)).toMatch(/word count mismatch: pasted 3, built 2/);
  });
});

/** A Markdown document as a PDF copy gives it: no front matter or title, headings as plain lines, each paragraph wrapped at 70 columns, page numbers between blank lines every 40 lines. */
function pdfCopy(md: string): string {
  const lines = md.split("\n");
  const body = lines.slice(lines.indexOf("---", 1) + 1).filter((l) => !l.startsWith("# "));
  const paras: string[] = [];
  let cur: string[] = [];
  const end = () => {
    if (cur.length) paras.push(cur.join(" "));
    cur = [];
  };
  for (const l of body) {
    if (l.trim() === "") end();
    else if (/^#{2,3} /.test(l)) {
      end();
      paras.push(l.replace(/^#+ /, ""));
    } else cur.push(l);
  }
  end();
  const wrapped: string[] = [];
  for (const p of paras) {
    let line = "";
    for (const w of p.split(" ")) {
      if (`${line} ${w}`.trim().length > 70) {
        wrapped.push(line);
        line = w;
      } else line = `${line} ${w}`.trim();
    }
    wrapped.push(line, "");
  }
  return wrapped.flatMap((l, i) => (i % 40 === 39 ? [l, "", String(Math.floor(i / 40) + 1), ""] : [l])).join("\n");
}

describe("a PDF copy of a stored text imports back to it exactly", () => {
  for (const file of ["bylaws-2024-excerpt.md", "special-rules-2024-excerpt.md"]) {
    it(file, () => {
      const stored = readFileSync(resolve(import.meta.dirname, "../../texts/lp-national", file), "utf8");
      const r = importDocument(pdfCopy(stored), stored);
      expect(r.errors).toEqual([]);
      expect(composeDocument(r, stored, "")).toBe(stored);
    });
  }
  it("takes a heading after a cover title, an unpunctuated list or a short line, and drops what comes before the first article", () => {
    const stored = "# T\n\n## Article I – Name\n\nThe name is X.\n\n### Sec. 5. Elections\n\n(a) Chair\n(b) Vice Chair\n";
    const r = importDocument(
      "BYLAWS OF THE PARTY\nAs amended 2025\n\nARTICLE I – NAME\nThe name is X.\nSec. 5. Elections\n(a) Chair\n(b) Vice Chair\nSec. 6. Terms\nTerms are two years.\n",
      stored,
    );
    expect(r.errors).toEqual([]);
    expect(r.text).toBe(
      "## Article I – NAME\n\nThe name is X.\n\n### Sec. 5. Elections\n\n(a) Chair\n\n(b) Vice Chair\n\n### Sec. 6. Terms\n\nTerms are two years.\n",
    );
    expect(r.dropped).toEqual([{ line: 1, text: "BYLAWS OF THE PARTY As amended 2025" }]);
  });
  it("keeps what comes before the first article when the stored text has prose there", () => {
    expect(
      importDocument("We the members adopt these.\n\nARTICLE I – NAME\nX.\n", "# T\n\nPreamble.\n\n## Article I – Name\n\nX.\n").text,
    ).toBe("We the members adopt these.\n\n## Article I – NAME\n\nX.\n");
  });
  it("does not make a heading of a sentence that starts with Article, Rule or Section", () => {
    expect(importDocument("The rules follow.\nArticle V shall not be amended.\n").text).toBe(
      "The rules follow.\nArticle V shall not be amended.\n",
    );
    expect(importDocument("The rules follow.\nSection 2 notwithstanding, X.\n").text).toBe(
      "The rules follow.\nSection 2 notwithstanding, X.\n",
    );
    expect(importDocument("Charges brought pursuant to\nSection 7 of Article IV are heard.\n").text).toBe(
      "Charges brought pursuant to Section 7 of Article IV are heard.\n",
    );
  });
  it("joins a word broken by a soft hyphen without a space, and lists it", () => {
    const r = importDocument("The mem\u00AD\nbers vote.\n");
    expect(r.text).toBe("The members vote.\n");
    expect(r.hyphenated).toEqual([{ line: 1, text: "members" }]);
  });
  it("starts a block at a lettered item, and a wrapped number only where an item can start", () => {
    expect(importDocument("In this manner:\na. For each office, a majority.\nb. Each delegation votes.\n").text).toBe(
      "In this manner:\n\na. For each office, a majority.\n\nb. Each delegation votes.\n",
    );
    expect(importDocument("As set out in Section\n12. The chair presides.\n").text).toBe(
      "As set out in Section 12.\nThe chair presides.\n",
    );
  });
  it("switches to Markdown only on a leading # title or two or more ##/### headings, and lists wrapped Markdown lines", () => {
    expect(importDocument("The count is in\n# of delegates column.\n").text).toBe("The count is in # of delegates column.\n");
    const md = importDocument("# T\n\nThe chair shall\npreside.\n");
    expect(md.text).toBe("# T\n\nThe chair shall\npreside.\n");
    expect(md.wrapped).toEqual([{ line: 3, text: "The chair shall" }]);
  });
  it("does not list repeated headings or items as page headers", () => {
    expect(importDocument("Section 1\nA.\n\nSection 1\nB.\n\nSection 1\nC.\n", "## Rule 1 – X\n\n### Section 1\n").repeated).toEqual([]);
  });
  it("refuses C1 control characters", () => {
    expect(importDocument("A\u0090b.\n").errors.join(" ")).toMatch(/control character/);
  });
  it("writes headings in the stored text's words", () => {
    expect(importDocument("Rule 8 – Elections\nSection 2\n\nThe chair presides.\n", "## Rule 1 – X\n\n### Section 1\n").text).toBe(
      "## Rule 8 – Elections\n\n### Section 2\n\nThe chair presides.\n",
    );
    expect(importDocument("Section 2\nThe chair presides.\n").text).toBe("### Sec. 2.\n\nThe chair presides.\n");
    expect(importDocument("Section 2 Elections\nThe chair presides.\n", "## Rule 1 – X\n\n### Section 1\n").text).toBe(
      "### Section 2 – Elections\n\nThe chair presides.\n",
    );
  });
});

describe("pasted headings (E1)", () => {
  const money = "## Article III – Money\n\n### Sec. 1. Dues\n\nText.\n";
  it.each(["Late Payment Because of Illness or Loss of Work", "Members Who Are Ill or Out of Work", "Notice of meetings"])(
    "keeps the whole title of a section line that is a paragraph by itself: %s",
    (title) => {
      const r = importDocument(`Article III – Money\n\nSec. 3. ${title}\n\nA member may ask to pay late.\n`, money);
      expect(r.errors).toEqual([]);
      expect(r.text).toBe(`## Article III – Money\n\n### Sec. 3. ${title}\n\nA member may ask to pay late.\n`);
      expect(importDocument(`Sec. 3. ${title}`, money).text).toBe(`### Sec. 3. ${title}\n`);
    },
  );
  it("still joins a wrapped first line of a sentence, with or without a page break in it", () => {
    for (const gap of ["\n", "\n\n7\n\n"])
      expect(importDocument(`Sec. 2. The Executive Committee shall${gap}meet monthly.\n`, money).text).toBe(
        "### Sec. 2.\n\nThe Executive Committee shall meet monthly.\n",
      );
  });

  it("does not take a first line broken after a joining word as a title", () => {
    const r = importDocument("Sec. 1. Members may appeal a ruling of the Chair to the\n\nJudicial Committee within thirty days.\n", money);
    expect(r.text).toBe("### Sec. 1.\n\nMembers may appeal a ruling of the Chair to the Judicial Committee within thirty days.\n");
  });

  const stored =
    "# Larkspur Court House Rules\n\nThese rules are made under the bylaws.\n\n## 1. Living Here\n\n### 1.1 Quiet Hours\n\nText.\n";
  const pasted =
    "Larkspur Court House Rules\n\nThese rules are made under Article II, Section 5 of the bylaws.  They apply to members.\n\n1. Living Here\n\n1.1 Quiet Hours\n\nQuiet hours are from ten at night to seven in the morning.  Washing machines are not used during quiet hours.\n\n1. Each home keeps one key.\n2. Each home names a contact.\n";
  it("builds decimal headings where the stored text has them, keeping the title, preamble and numbered lists", () => {
    const r = importDocument(pasted, stored);
    expect(r.errors).toEqual([]);
    expect(r.builtWords).toBe(r.sourceWords);
    const text =
      "# Larkspur Court House Rules\n\nThese rules are made under Article II, Section 5 of the bylaws.\nThey apply to members.\n\n## 1. Living Here\n\n### 1.1 Quiet Hours\n\nQuiet hours are from ten at night to seven in the morning.\nWashing machines are not used during quiet hours.\n\n1. Each home keeps one key.\n\n2. Each home names a contact.\n";
    expect(r.text).toBe(text);
    expect(composeDocument(r, stored, "")).toBe(text);
  });
  it("takes a decimal heading only where its number follows on, not from a list without periods", () => {
    const head = "1. Living Here\n\n1.1 Quiet Hours\n\n";
    const tail = "\n\n1.2 Guests\n\nText.\n\n2. Shared Places\n\n2.1 Laundry\n\nText.\n";
    for (const list of ["The rules are:\n\n1. No loud music\n\n2. No shouting", "Rules\n\n1. No loud music\n\n2. No shouting"]) {
      const r = importDocument(head + list + tail, stored);
      expect(r.errors).toEqual([]);
      expect(r.text.split("\n").filter((l) => l.startsWith("#"))).toEqual([
        "## 1. Living Here",
        "### 1.1 Quiet Hours",
        "### 1.2 Guests",
        "## 2. Shared Places",
        "### 2.1 Laundry",
      ]);
    }
  });
  it("keeps the unnumbered headings and prose before the first number, as the preamble (second review 2)", () => {
    const text =
      "# P\n\n## Statement of Principles\n\nWe hold these.\n\n## Preamble\n\nWe adopt this.\n\n## 1. The Individual\n\n### 1.1 Speech\n\nText.\n\n## 2. Trade\n\nMore.\n";
    const r = importDocument(pdfCopy(`---\n---\n${text}`), text);
    expect(r.errors).toEqual([]);
    expect(r.dropped).toEqual([]);
    expect(composeDocument(r, text, "")).toBe(text);
    const lprc = readFileSync(resolve(import.meta.dirname, "../../texts/lprc/platform.md"), "utf8");
    const copy = importDocument(pdfCopy(lprc), lprc);
    expect(copy.errors).toEqual([]);
    expect(bodyStats(composeDocument(copy, lprc, "")).words).toBe(bodyStats(lprc).words);
  });
  it("gives no heading marks to a lone line after the first number that matches a deleted unnumbered heading", () => {
    const stored = "# P\n\n## Preamble\n\nWe adopt this.\n\n## 1. The Individual\n\nText.\n\n## 2. Trade\n\nMore.\n";
    const next = "# P\n\n## 1. The Individual\n\nText.\n\n## 2. Trade\n\nPreamble\n\nMore.\n";
    const r = importDocument(pdfCopy(`---\n---\n${next}`), stored);
    expect(composeDocument(r, stored, "")).not.toMatch(/^#+ Preamble$/m);
    expect(composeDocument(r, stored, "")).toMatch(/^Preamble$/m);
  });
  it("leaves numbered lines alone where the stored headings are not decimal", () => {
    const r = importDocument(pasted, money);
    expect(r.text).not.toMatch(/^#/m);
  });
});

describe("comparing with the stored text", () => {
  const STORED = "---\ntitle: X\n---\n\n# T\n\n## Article I\n\n" + "Word ".repeat(100).trim() + ".\n";
  it("counts the body's words, headings and paragraphs", () => {
    expect(bodyStats(STORED)).toEqual({ words: 103, headings: 2, paragraphs: 1 });
  });
  it("warns when a top heading comes twice, though the count matches (a contents page pasted with the text)", () => {
    const words = "Word ".repeat(100).trim() + ".\n";
    const stored = `# T\n\n## 1. A\n\n## 2. B\n\n${words}`;
    expect(compareWarning(stored, stored)).toBeNull();
    expect(compareWarning(stored, `# T\n\n## 1. A\n\n## 1. A\n\n${words}`)).toBe(
      "Check before importing: this text has the heading “1. A” twice. Check that the whole document was pasted and that nothing was lost.",
    );
    // A section title may repeat from one article to the next.
    expect(compareWarning(`${stored}\n### Name\n\n### Name\n`, `${stored}\n### Name\n\n### Name\n`)).toBeNull();
  });
  it("warns on any change in headings, and on much fewer words or paragraphs", () => {
    expect(compareWarning(STORED, "# T\n\n## Article I\n\nWord.\n")).toMatch(/words/);
    expect(compareWarning(STORED, "# T\n\n" + "Word ".repeat(100).trim() + ".\n")).toMatch(/1 heading/);
    expect(compareWarning(STORED, "# T\n\n## Article I\n\n## Article II\n\n" + "Word ".repeat(100).trim() + ".\n")).toMatch(
      /^Check before importing: .*3 headings.*added or removed one\.$/,
    );
    expect(compareWarning(STORED, "# T\n\n## A\n\n## B\n\n## C\n\n" + "Word ".repeat(100).trim() + ".\n")).toMatch(
      /added or removed some\.$/,
    );
    expect(compareWarning("# T\n\nA.\n\nB.\n\nC.\n\nD.\n", "# T\n\nA. B. C. D.\n")).toMatch(/1 paragraph/);
    expect(compareWarning(STORED, STORED.replace("Word.", "Word word."))).toBeNull();
  });
});

describe("front matter on import", () => {
  const STORED = "---\ntitle: Old Bylaws\nsource: https://example.org/old.pdf\nadopted: 2025-09-20 (Board)\n---\n\n# Old\n\nOne.\n";
  it("carries the stored title and source, replaces adopted, and keeps the body's own title", () => {
    expect(composeDocument({ front: [], text: "# New\n\nOne.\n" }, STORED, "2027-05-01 (Convention)")).toBe(
      '---\ntitle: Old Bylaws\nsource: https://example.org/old.pdf\nadopted: "2027-05-01 (Convention)"\n---\n\n# New\n\nOne.\n',
    );
  });
  it("adds the stored # title to a body that has none (a PDF paste)", () => {
    expect(composeDocument({ front: [], text: "## Article I\n\nOne.\n" }, STORED, "")).toBe(
      "---\ntitle: Old Bylaws\nsource: https://example.org/old.pdf\n---\n\n# Old\n\n## Article I\n\nOne.\n",
    );
  });
  it("uses the pasted front matter when there is one, and drops adopted when blank", () => {
    expect(composeDocument({ front: ["---", "title: New", "adopted: x", "---"], text: "# B\n" }, STORED, " ")).toBe(
      "---\ntitle: New\n---\n\n# B\n",
    );
  });
  it("replaces a multi-line or quoted adopted entry whole", () => {
    const stored = '---\ntitle: T\nadopted: |\n  first line\n  second line\nsource: S\n"adopted": old\n---\n\n# T\n\nA.\n';
    expect(composeDocument({ front: [], text: "# T\n\nB.\n" }, stored, "2027")).toBe(
      '---\ntitle: T\nsource: S\nadopted: "2027"\n---\n\n# T\n\nB.\n',
    );
  });
  it("writes the Adopted value on one line with plain spaces", () => {
    expect(composeDocument({ front: [], text: "B.\n" }, "A.\n", "2027\u2028Convention\u00A0X")).toBe(
      '---\nadopted: "2027 Convention X"\n---\n\nB.\n',
    );
  });
  it("writes no front matter when there is none and no adopted line", () => {
    expect(composeDocument({ front: [], text: "B.\n" }, "A.\n", "")).toBe("B.\n");
    expect(composeDocument({ front: [], text: "B.\n" }, "A.\n", "2027")).toBe('---\nadopted: "2027"\n---\n\nB.\n');
  });
});

describe("missingRuleMessages", () => {
  it("names each blank committee rule, and says nothing when both are set", () => {
    expect(missingRuleMessages(undefined)).toHaveLength(2);
    expect(missingRuleMessages({ quorum: { label: "A majority" } })).toEqual([
      "Warning: No committee recommendation rule is set: New term shows the Robert's Rules default.",
    ]);
    expect(missingRuleMessages({ quorum: {}, recommendation: {} })).toHaveLength(2);
    expect(missingRuleMessages({ quorum: { label: "A" }, recommendation: { label: "B" } })).toEqual([]);
  });
});

describe("what an import would change", () => {
  const ARTICLES = {
    level1: "Article",
    level2: "Section",
    numbering: "roman",
    level2_marker: "Sec. {n}.",
    item_markers: ["(a)"],
  } as unknown as Parameters<typeof importChanges>[2];
  const stored = "---\ntitle: T\nadopted: 2026\n---\n\n# T\n\n## Article I – Name\n\nOne.\n\n### Paying Late\n\nTwo.\nThree.\n";
  const changes = (next: string, from = stored) => importChanges(from, next, ARTICLES);

  it("lists the wording taken out and put in, and leaves out the adopted line and blank lines", () => {
    expect(changes(stored.replace("adopted: 2026", "adopted: 2027").replace("Two.\nThree.", "Two.\n\nThree."))).toEqual({
      passages: [],
      headings: [],
    });
    expect(changes(stored.replace("Two.", "Zwei."))).toMatchObject({ passages: [{ gone: ["Two."], come: ["Zwei."] }], headings: [] });
  });
  it("tells a heading that only takes its number from one that is renamed or renumbered", () => {
    expect(changes(stored.replace("### Paying Late", "### Sec. 5. Paying Late"))).toMatchObject({
      passages: [],
      headings: [{ text: "Sec. 5. Paying Late", said: "only its number is new" }],
    });
    expect(changes(stored.replace("### Paying Late", "### Sec. 5. Paying Early"))).toMatchObject({
      passages: [{ gone: ["Paying Late"], come: ["Sec. 5. Paying Early"] }],
      headings: [],
    });
    const numbered = stored.replace("### Paying Late", "### Sec. 5. Paying Late");
    expect(changes(stored, numbered).headings).toMatchObject([{ said: "only its number is gone" }]);
    expect(changes(numbered.replace("Sec. 5.", "Sec. 6."), numbered)).toMatchObject({
      passages: [{ gone: ["Sec. 5. Paying Late"], come: ["Sec. 6. Paying Late"] }],
      headings: [],
    });
  });
  it("says that a line is now a heading instead of striking it and adding it again", () => {
    const plain = "Part 1 Plots\n\nEach plot has a number.\n\nPart 2 Water\n\nThe tap closes at dusk.\n";
    const marked = plain.replace("Part 1", "## Part 1").replace("Part 2", "## Part 2");
    expect(changes(marked, plain)).toEqual({
      passages: [],
      headings: [
        { at: 0, text: "Part 1 Plots", said: "now a heading" },
        { at: 4, text: "Part 2 Water", said: "now a heading" },
      ],
    });
    expect(changes(plain, marked).headings.map((h) => h.said)).toEqual(["no longer a heading", "no longer a heading"]);
    expect(changes(marked.replace("## Part 2", "### Part 2"), marked).headings).toMatchObject([{ said: "now a heading of another level" }]);
  });
  it("says that a line moved in or out, and nothing of spacing nobody sees", () => {
    expect(changes("- a\n  - b\n", "- a\n- b\n")).toEqual({
      passages: [],
      headings: [{ at: 1, text: "- b", said: "only its indent is new" }],
    });
    expect(changes("One.\n## Two\n", "One. \n##  Two\n")).toEqual({ passages: [], headings: [] });
  });
  it("keeps the wording that changed beside a line that became a heading", () => {
    expect(changes("## Rules\nBe kind to all.\n", "Rules\nBe kind.\n")).toMatchObject({
      passages: [{ gone: ["Be kind."], come: ["Be kind to all."] }],
      headings: [{ text: "Rules", said: "now a heading" }],
    });
  });
});

describe("a document file before it is imported", () => {
  it("lists its headings by level, and none for a file whose titles have no # marks", () => {
    expect(headingsOf("---\ntitle: T\n---\r\n# T\r\n\r\n## 1. Plots\r\nOne.\r\n### 1.1 Size\r\n")).toEqual([
      { level: 1, text: "T" },
      { level: 2, text: "1. Plots" },
      { level: 3, text: "1.1 Size" },
    ]);
    expect(headingsOf("1.1 Size\n\nA plot is small.\n")).toEqual([]);
  });
  it("shows the front matter apart from the text", () => {
    expect(importParts("---\ntitle: T\nsource: S\n---\n\n# T\n\nA.\n")).toEqual({ front: ["title: T", "source: S"], body: "# T\n\nA.\n" });
    expect(importParts("# T\n\nA.\n")).toEqual({ front: [], body: "# T\n\nA.\n" });
  });
});

it("says which article and section an import's change stands in", () => {
  const stored =
    '---\nadopted: "2026"\n---\n# Rules\n\n## Article I. Dues\n\n### Sec. 1. Rates\n\nTen.\n\n## Article II. Officers\n\nTwo.\n';
  const at = (line: string) => stored.split("\n").indexOf(line) - bodyStart(stored.split("\n"));
  expect(importPlace(stored, at("Ten."))).toBe("Article I. Dues, Sec. 1. Rates");
  expect(importPlace(stored, at("Two."))).toBe("Article II. Officers");
  // A heading that is changed names itself; words put in before it belong to what is above.
  expect(importPlace(stored, at("## Article II. Officers"))).toBe("Article II. Officers");
  expect(importPlace(stored, at("## Article II. Officers"), false)).toBe("Article I. Dues, Sec. 1. Rates");
  expect(importPlace(stored, at("# Rules"))).toBe("");
});
