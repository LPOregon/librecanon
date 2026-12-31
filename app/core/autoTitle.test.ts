import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { autoTitle, retitled, type Titled } from "./autoTitle";

const base = readFileSync(new URL("../../texts/lprc/platform.md", import.meta.url), "utf8");
const lines = base.split("\n");
const structure = { level1: "Section", level2: "Plank", numbering: "decimal" } as Titled["structure"];
const at = (text: string) => [{ structure, base, text }];
const line = (start: string) => lines.findIndex((l) => l.startsWith(start));
const edit = (change: (l: string[]) => void) => {
  const copy = [...lines];
  change(copy);
  return at(copy.join("\n"));
};
const word = (heading: string, from: string, to: string) => {
  const i = lines.findIndex((l, n) => n > line(heading) && l.includes(from));
  return (l: string[]) => void (l[i] = l[i]!.replace(from, to));
};

describe("autoTitle", () => {
  it("quotes only the words that changed, under the plank", () => {
    expect(autoTitle(edit(word("### 3.9 Libraries", "100%", "wholly")))).toBe("3. The Community, 3.9 Libraries: “100%” to “wholly”");
  });

  it("names a struck plank by its own heading", () => {
    const from = line("### 3.9 Libraries");
    const to = lines.findIndex((l, n) => n > from && l.startsWith("##"));
    expect(autoTitle(edit((l) => l.splice(from, to - from)))).toBe("Strike 3.9 Libraries");
  });

  it("names a new plank by its heading", () => {
    const next = lines.findIndex((l, n) => n > line("### 3.9 Libraries") && l.startsWith("##"));
    expect(autoTitle(edit((l) => l.splice(next, 0, "### Museums", "", "Museums should be privately funded.", "")))).toBe(
      "Add plank: Museums",
    );
  });

  it("names the first of several changes and counts the others, wherever they are", () => {
    const two = [word("### 1.20 Protection", "government", "the state"), word("### 1.21 Encryption", "government", "the state")];
    const both = (l: string[]) => two.forEach((f) => f(l));
    expect(autoTitle(edit(both))).toBe("1.20 Protection of Privacy: “government” to “the state” and 1 more change");
    const three = (l: string[]) => (both(l), word("### 3.9 Libraries", "100%", "wholly")(l));
    expect(autoTitle(edit(three))).toBe("1.20 Protection of Privacy: “government” to “the state” and 2 more changes");
  });

  it("counts two changes in one rule, and names the opening text where there is no heading", () => {
    const rules = "Opening one.\n\n## 1. Living Here\n\n### 1.5 Smoking\n\nAlpha one.\nBeta one.\n";
    const change = (...from: string[]) =>
      autoTitle([{ structure, base: rules, text: from.reduce((t, w) => t.replace(`${w} one`, `${w} two`), rules) }]);
    expect(change("Alpha", "Beta")).toBe("1.5 Smoking: “one” to “two” and 1 more change");
    expect(change("Opening", "Beta")).toBe("The opening text: “one” to “two” and 1 more change");
  });

  it("keeps the count when a long title is cut", () => {
    const name = "A heading that goes on for a very long time about what the members of this committee may do ".repeat(2).trim();
    const long = `## 1. Aims\n\n### ${name}\n\nAlpha one.\nBeta one.\n`;
    const title = autoTitle([{ structure, base: long, text: long.replaceAll(" one.", " two.") }]);
    expect(title).toHaveLength(120);
    expect(title).toMatch(/… and 1 more change$/);
  });

  it("keeps a new heading's words when more is changed with it", () => {
    const rules = "## 1. Living Here\n\n### 1.4 Quiet\n\nAlpha one.\n\n### 1.6 Pets\n\nBeta one.\n";
    const text = rules.replace("### 1.6", "### Candles\n\nNone.\n\n### 1.6").replace("Beta one", "Beta two");
    expect(autoTitle([{ structure, base: rules, text }])).toBe("Add plank: Candles and 1 more change");
  });

  it("is written again from the new wording while it is automatic, and never once typed", () => {
    const before = edit(word("### 3.9 Libraries", "100%", "wholly"));
    const after = edit(word("### 3.9 Libraries", "100%", "entirely"));
    expect(retitled(autoTitle(before), before, after)).toBe("3. The Community, 3.9 Libraries: “100%” to “entirely”");
    const both = edit((l) => (word("### 3.9 Libraries", "100%", "wholly")(l), word("### 1.21 Encryption", "government", "the state")(l)));
    expect(retitled(autoTitle(before), before, both)).toBe("1.21 Encryption: “government” to “the state” and 1 more change");
    expect(retitled(autoTitle(both), both, before)).toBe(autoTitle(before));
    expect(retitled("Libraries, privately", before, after)).toBe("Libraries, privately");
  });
});
