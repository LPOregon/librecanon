import { describe, expect, it } from "vitest";
import { mergeEdits } from "../merge/merge";
import { validateSetConfig } from "../setConfig";
import { projectNumbering } from "../structuralNumbering";
import { build, type Choices, type Fields, firstFields, slug } from "./build";
import { type Block, detect, type Part } from "./detect";
import { type RawPage, readPages } from "./lines";
import { page } from "./testkit";

const B = (t: string, h = 12) => ({ t, h, font: "Bold" });
const none: Choices = { roles: {}, out: {}, hyphens: {}, kept: [], joined: [] };

/** The pages read, and built as the review does it: `choose` and `type` change what the admin chose and typed. */
function made(pages: RawPage[], choose: (blocks: Block[]) => Partial<Choices> = () => ({}), type: (f: Fields) => void = () => {}) {
  const read = readPages(pages);
  const parts = detect(read);
  const fields = firstFields(parts, { name: "The Birthday Party", short: "TBP" }, "2027");
  type(fields);
  return { parts, read, fields, ...build(pages, read, parts, { ...none, ...choose(parts.flatMap((p) => p.blocks)) }, fields) };
}
const starting = (blocks: Block[], words: string) => blocks.find((b) => b.text.startsWith(words))!.id;

const CHARTER = [
  B("CHARTER OF THE PARTY", 16),
  B("ARTICLE I. NAME"),
  "Section 1. The name of the party is The Birthday Party.",
  B("ARTICLE II. MEMBERS"),
  "Section 1. Anyone who was born may join.",
];
const BYLAWS = [
  B("BYLAWS OF THE PARTY", 16),
  B("ARTICLE I. OFFICERS"),
  "Section 1. The officers are a chair and a baker.",
  B("ARTICLE II. MEETINGS"),
  "Section 1. The party meets every year.",
];
const RULES = [B("RULES OF THE PARTY", 16), B("RULE 1. CAKE"), "Cake is served.", B("RULE 2. CANDLES"), "Candles are counted."];

describe("slug", () => {
  it("makes an address of a name", () => {
    expect(slug("Libertarian Party of Oregon")).toBe("libertarian-party-of-oregon");
    expect(slug("  L’Été & Co.  ")).toBe("lete-co");
    expect(slug("日本")).toBe("");
    expect(slug("Charter of the Democratic Party of the United States")).toBe("charter-of-the-democratic-party-of-the");
    expect(slug("x".repeat(60))).toHaveLength(40);
  });

  it("accepts a word the site keeps, which the config refuses", () => {
    expect(slug("Admin")).toBe("admin");
    const { config, fieldProblems } = made([page(CHARTER)], undefined, (f) => (f.id = "admin"));
    expect(validateSetConfig(config).errors).toEqual(["id admin is a reserved word"]);
    expect(fieldProblems).toEqual({ id: "The site uses that word itself. Choose another." });
  });
});

describe("the headings' numbers", () => {
  // A number that is read here and not there is imported and then never renumbered. Each word and each style marks.ts reads at the top level.
  const words = [
    ...["ARTICLE", "Article", "RULE", "Rule", "BYLAW", "By-Law", "CHAPTER", "Chapter", "TITLE", "Title", "PART", "Part"],
    ...["SECTION", "Section", "SEC.", "Sec.", "SEC", "Sec"],
  ];
  const styles = [
    ["1", "2", "3"],
    ["I", "II", "III"],
    ["ONE", "TWO", "THREE"],
    ["One", "Two", "Three"],
  ];
  it.each(words.flatMap((word) => styles.map((numbers) => [word, ...numbers])))("are kept in order: %s %s", (word, ...numbers) => {
    const heads = numbers.map((n) => `${word} ${n}. DUES`);
    const text = "Cake is served to every member who comes to the party on the day.";
    const { config, files, problems } = made([page([B("BYLAWS OF THE PARTY", 16), ...heads.flatMap((h) => [B(h), text])])]);
    expect(problems).toEqual([]);
    const lines = Object.values(files)[0]!.split("\n");
    const first = lines.indexOf(`## ${heads[0]}`);
    const struck = projectNumbering(lines, config.documents[0]!.structure, mergeEdits(lines, [["A", [[first, first + 4, []]]]]));
    expect(struck.diagnostics).toEqual([]);
    expect(struck.cleanLines?.filter((l) => l.startsWith("## "))).toEqual([`## ${heads[0]}`, `## ${heads[1]}`]);
  });
});

describe("documents", () => {
  it("one for each part, with its own headings as they are written", () => {
    const { config, files, problems, fieldProblems } = made([page(CHARTER), page(BYLAWS)]);
    expect([problems, fieldProblems]).toEqual([[], {}]);
    expect(config.documents).toEqual([
      { id: "charter-of-the-party", file: "charter-of-the-party.md", title: "CHARTER OF THE PARTY", kind: "Charter" },
      { id: "bylaws-of-the-party", file: "bylaws-of-the-party.md", title: "BYLAWS OF THE PARTY", kind: "Bylaws" },
    ]);
    expect(files["charter-of-the-party.md"]).toBe(
      [
        "# CHARTER OF THE PARTY",
        "## ARTICLE I. NAME",
        "### Section 1.",
        "The name of the party is The Birthday Party.",
        "## ARTICLE II. MEMBERS",
        "### Section 1.",
        "Anyone who was born may join.\n",
      ].join("\n\n"),
    );
    expect(config).toMatchObject({ v: 2, id: "the-birthday-party", name: "The Birthday Party", short: "TBP", cycle: "2027" });
  });

  it("one for two parts joined, the second's title a heading in it", () => {
    const { config, files, problems } = made([page(CHARTER), page(BYLAWS)], () => ({ joined: [1] }));
    expect(problems).toEqual([]);
    expect(config.documents).toHaveLength(1);
    expect(files["charter-of-the-party.md"]).toContain("Anyone who was born may join.\n\n## BYLAWS OF THE PARTY\n\n## ARTICLE I. OFFICERS");
  });

  it("leaves a later part its own title and vote when the one before it is joined", () => {
    const { config } = made(
      [page(CHARTER), page(BYLAWS), page(RULES)],
      () => ({ joined: [1] }),
      (f) => f.documents.forEach((d, i) => Object.assign(d, { title: `Title ${i}`, vote: `Vote ${i}` })),
    );
    expect(config.documents.map((d) => [d.title, d["default_rule"]])).toEqual([
      ["Title 0", { label: "Vote 0" }],
      ["Title 2", { label: "Vote 2" }],
    ]);
  });

  it("numbers the ids of two with one title, and names one whose title leaves no id", () => {
    const named = (title: string) => (f: Fields) => f.documents.forEach((d) => (d.title = title));
    expect(made([page(CHARTER), page(BYLAWS)], undefined, named("Bylaws")).config.documents.map((d) => d.id)).toEqual([
      "bylaws",
      "bylaws-2",
    ]);
    expect(made([page(CHARTER)], undefined, named("日本")).config.documents[0]).toMatchObject({ id: "document", title: "日本" });
  });

  it("says how a document is numbered only when it is not Articles holding Sections", () => {
    expect(made([page(CHARTER)]).config.documents[0]).not.toHaveProperty("structure");
    expect(made([page(RULES)]).config.documents[0]!["structure"]).toEqual({
      level1: "Rule",
      level2: "Section",
      numbering: "arabic",
      level2_marker: "N",
      item_markers: ["a."],
    });
  });

  it("takes the title typed where the PDF has none, and no heading is needed", () => {
    const { config, files, problems } = made([page(["The party believes in cake.", "It believes in candles too."])], undefined, (f) => {
      f.documents[0]!.title = "Platform of the Party";
    });
    expect(problems).toEqual([]);
    expect(files[config.documents[0]!.file]).toMatch(/^# Platform of the Party\n\nThe party believes in cake\.\n/);
    expect(config.documents[0]).not.toHaveProperty("structure");
  });

  it("writes the adoption only when it is typed", () => {
    expect(Object.values(made([page(CHARTER)]).files)[0]).toMatch(/^# /);
    const { files, problems } = made([page(CHARTER)], undefined, (f) => (f.adopted = 'At the "first" convention: May 2026'));
    expect(problems).toEqual([]);
    expect(Object.values(files)[0]).toMatch(/^---\nadopted: "At the \\"first\\" convention: May 2026"\n---\n\n# CHARTER/);
  });

  it("counts the lines of a long one", () => {
    const body = Array.from({ length: 297 }, (_, i) => `(a) ${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${i} brings a present.`);
    const pages = [page(CHARTER), ...Array.from({ length: 9 }, (_, i) => page(body.slice(i * 33, i * 33 + 33)))];
    const { lineCounts, files } = made(pages);
    // 7 paragraphs and 297 items, with a blank line between each two.
    expect(lineCounts).toEqual([607]);
    expect(Object.values(files)[0]!.trimEnd().split("\n")).toHaveLength(607);
  });
});

describe("the vote to amend", () => {
  const voted = [...BYLAWS, "Section 2. These bylaws are amended by a two-thirds vote at a convention."];

  it("is never taken from the text", () => {
    expect(JSON.stringify(made([page(voted)]).config)).not.toMatch(/default_rule|amendment_rules/);
    expect(made([page(voted)], undefined, (f) => (f.documents[0]!.vote = "   ")).config.documents[0]).not.toHaveProperty("default_rule");
  });

  it("is written where it is typed, and only there", () => {
    const { config, problems } = made([page(CHARTER), page(BYLAWS)], undefined, (f) => {
      f.documents[1]!.vote = " Two-thirds vote at a convention ";
    });
    expect(problems).toEqual([]);
    expect(config.documents[0]).not.toHaveProperty("default_rule");
    expect(config.documents[1]!["default_rule"]).toEqual({ label: "Two-thirds vote at a convention" });
  });
});

describe("what the admin chose", () => {
  it("changes what a line is, leaves one out and puts one back", () => {
    const contents = ["ARTICLE I. NAME ........ 2", "ARTICLE II. MEMBERS ........ 2", "ARTICLE III. CAKE ........ 2"];
    const cake = Array.from({ length: 9 }, (_, i) => `Section ${i + 2}. Cake is served at every meeting.`);
    const body = [...CHARTER.slice(1, 3), ...cake, ...CHARTER.slice(3), B("ARTICLE III. CAKE"), "Section 1. Cake is shared."];
    const pages = [page([CHARTER[0]!, ...contents]), page([...body, { t: "Printed by the baker.", y: 300 }])];
    const { files, problems } = made(pages, (blocks) => ({
      roles: { [starting(blocks, "Anyone")]: "level2" },
      out: { [starting(blocks, "Printed")]: true, [starting(blocks, "ARTICLE I. NAME ....")]: false },
    }));
    expect(problems).toEqual([]);
    const text = Object.values(files)[0]!;
    expect(text).toContain("### Anyone who was born may join.");
    expect(text).not.toContain("Printed");
    expect(text).toContain("\n\nARTICLE I.\nNAME ........ 2\n\n## ARTICLE I. NAME");
    expect(text).not.toContain("MEMBERS ....");
  });

  it("joins or keeps a word broken at a line's end, and counts those not settled", () => {
    const pages = [page([...CHARTER, "Section 2. The chair may call a pre-", "meeting of the whole party."])];
    const at = detect(readPages(pages))[0]!.blocks.flatMap((b) => b.hyphens)[0]!.at;
    const text = (choice?: "join" | "keep") => {
      const { files, unsettled, problems } = made(pages, () => (choice ? { hyphens: { [at]: choice } } : {}));
      expect(problems).toEqual([]);
      return [/\S*meeting/.exec(Object.values(files)[0]!)![0], unsettled];
    };
    expect(text()).toEqual(["pre-meeting", 1]);
    expect(text("join")).toEqual(["premeeting", 0]);
    expect(text("keep")).toEqual(["pre-meeting", 0]);
  });

  it("puts a line printed on every page back where it stands, and loses nothing", () => {
    const signed = { t: "Signed: ____ Date: ____", y: 60 };
    const pages = [page([...CHARTER, signed]), page(["Cake is for all.", signed]), page(["So are candles.", signed])];
    const kept = ["signed: ____ date: ____"];
    const text = (keep: string[]) => {
      const read = readPages(pages, keep);
      const parts = detect(read);
      const built = build(pages, read, parts, { ...none, kept: keep }, firstFields(parts, { name: "The Party", short: "TP" }, "2027"));
      expect(built.problems).toEqual([]);
      return Object.values(built.files)[0]!;
    };
    expect(text([])).not.toContain("Signed");
    expect(text(kept).match(/Signed: ____ Date: ____/g)).toHaveLength(3);
  });

  it("does not count a broken word in a line that is left out", () => {
    const pages = [page([...CHARTER, "Section 2. The chair may call a pre-", "meeting of the whole party."])];
    expect(made(pages, (blocks) => ({ out: { [starting(blocks, "The chair may")]: true } })).unsettled).toBe(0);
  });

  it("refuses a second title, a title below the top, and a document with nothing but its title", () => {
    const second = made([page(CHARTER)], (blocks) => ({ roles: { [starting(blocks, "ARTICLE II")]: "title" } }));
    expect(second.problems).toEqual([
      "Page 1: “ARTICLE II. MEMBERS” is a second title in “CHARTER OF THE PARTY”. Make it a heading, or text.",
    ]);
    const below = made([page(CHARTER)], (blocks) => ({
      roles: { [starting(blocks, "CHARTER")]: "text", [starting(blocks, "ARTICLE I.")]: "title" },
    }));
    expect(below.problems).toEqual([expect.stringContaining("other lines come before it")]);
    const bare = made([page(CHARTER)], (blocks) => ({ out: Object.fromEntries(blocks.slice(1).map((b) => [b.id, true])) }));
    expect(bare.problems).toEqual(["Nothing is left of “CHARTER OF THE PARTY” but its title."]);
  });
});

describe("words the app would not read as plain text", () => {
  it.each([
    ["# Fees", "starts with #"],
    ["---", "a line of dashes"],
    ["The fee is [[amount]] dollars.", "a blank to fill in"],
    ["412", "only a number"],
    [`${">".repeat(40)} deep`, "too many >"],
    ["The fee is \uFFFD dollars.", "cannot be read"],
    ["The fee is \u202E01 dollars.", ""],
  ])("%j", (line, why) => {
    const pages = [page([...CHARTER, { t: line, y: 500 }])];
    const { problems, files } = made(pages);
    // A direction mark is one of the characters the import takes out, so that line is as good as any.
    if (!why) return expect([problems, Object.values(files)[0]]).toEqual([[], expect.stringContaining("The fee is 01 dollars.")]);
    expect(problems).toEqual([expect.stringMatching(/^Page 1: “/)]);
    expect(problems[0]).toContain(why);
    expect(made(pages, (blocks) => ({ out: { [blocks.at(-1)!.id]: true } })).problems).toEqual([]);
  });

  it("lets the rest through as it is", () => {
    const { problems, files } = made([
      page([...CHARTER, { t: "Name: ___ Date: ___", y: 500 }, { t: "* A cake, and *more* cake.", y: 460 }]),
    ]);
    expect(problems).toEqual([]);
    expect(Object.values(files)[0]).toContain("\n\nName: ___ Date: ___\n\n* A cake, and *more* cake.\n");
  });
});

describe("the check that no text is lost", () => {
  const LOST = ["Some of the text was lost in reading. Do not use this copy."];
  const pages = [page([...CHARTER, { t: "Every member of the", y: 500 }, "Committee brings a cake.", { t: "Nobody brings two.", y: 440 }])];
  const read = readPages(pages);
  const broken = (fault: (blocks: Block[], part: Part) => void) => {
    const parts = detect(read);
    const fields = firstFields(parts, { name: "The Birthday Party", short: "TBP" }, "2027");
    fault(parts[0]!.blocks, parts[0]!);
    return build(pages, read, parts, none, fields).problems;
  };

  it("passes what was read", () => expect(broken(() => {})).toEqual([]));
  it("finds a block that went missing", () => expect(broken((blocks) => void blocks.splice(4, 1))).toEqual(LOST));
  it("finds one that came twice", () => expect(broken((blocks) => void blocks.splice(4, 0, blocks[4]!))).toEqual(LOST));
  it("finds two that changed places", () =>
    expect(broken((blocks) => void blocks.splice(-2, 2, blocks.at(-1)!, blocks.at(-2)!))).toEqual(LOST));
  it("finds words that ran together at a line's end", () =>
    expect(broken((blocks) => void (blocks.at(-2)!.text = blocks.at(-2)!.text.replace("the Committee", "theCommittee")))).toEqual(LOST));
  it("finds a letter that changed", () =>
    expect(broken((blocks) => void (blocks.at(-1)!.text = blocks.at(-1)!.text.replace("two", "ten")))).toEqual(LOST));

  it("does not count a character nobody can see", () => {
    const { problems, files } = made([page([...CHARTER, { t: "A \u3164cake\u200B for all.", y: 500 }])]);
    expect(problems).toEqual([]);
    expect(Object.values(files)[0]).toContain("A cake for all.");
  });
});

describe("words with a wrong letter", () => {
  it("are named with their page, and an accent is none", () => {
    const { oddWords, problems } = made([page(CHARTER), page(["We reaƯirm the café, the naïve and the Łódź rule."])]);
    expect(oddWords).toEqual([{ page: 2, word: "reaƯirm" }]);
    expect(problems).toEqual([]);
  });

  it("a bullet of Word's Symbol font is stored as the bullet it shows; any other such character is named", () => {
    const { files, oddWords, problems } = made([page([...CHARTER, { t: "\uF0B7 Cake", y: 500 }, { t: "\uF0A7 Candles", y: 460 }])]);
    expect(problems).toEqual([]);
    expect(Object.values(files)[0]).toContain("\n\n• Cake\n\n");
    expect(oddWords).toEqual([{ page: 1, word: "\uF0A7" }]);
  });
});

it("says what is wrong with each field, and only with those used", () => {
  const { fieldProblems, problems } = made(
    [page(CHARTER), page(BYLAWS)],
    () => ({ joined: [1] }),
    (f) => {
      Object.assign(f, { name: " ", short: "x".repeat(201), id: "No Spaces", adopted: "x".repeat(501) });
      Object.assign(f.documents[0]!, { title: "", kind: "x".repeat(41), vote: "x".repeat(201) });
      f.documents[1]!.title = "";
    },
  );
  expect(fieldProblems).toEqual({
    name: "required",
    short: "Use at most 200 characters.",
    id: "Use lower-case letters, digits and hyphens, starting with a letter or digit.",
    adopted: "Use at most 500 characters.",
    "title 0": "required",
    "kind 0": "Use at most 40 characters.",
    "vote 0": "Use at most 200 characters.",
  });
  expect(problems).toEqual([]);
});
