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

  it("names both planks of a two-plank change, and says how many of more", () => {
    const two = [word("### 1.20 Protection", "government", "the state"), word("### 1.21 Encryption", "government", "the state")];
    const both = (l: string[]) => two.forEach((f) => f(l));
    expect(autoTitle(edit(both))).toBe("1.20 Protection of Privacy and 1.21 Encryption: “government” to “the state” and 1 more change");
    const three = (l: string[]) => (both(l), word("### 3.9 Libraries", "100%", "wholly")(l));
    expect(autoTitle(edit(three))).toBe("1.20 Protection of Privacy and 2 more planks: “government” to “the state” and 2 more changes");
  });

  it("counts other places in the word for their own level, and names none for a mix", () => {
    const small = "## 1. Aims\n\nAlpha one.\n\n## 2. Means\n\nBeta one.\n\n## 3. Ends\n\nGamma one.\n\n### 3.1 Cost\n\nDelta one.\n";
    const change = (...from: string[]) =>
      autoTitle([{ structure, base: small, text: from.reduce((t, w) => t.replace(`${w} one`, `${w} two`), small) }]);
    expect(change("Alpha", "Beta", "Gamma")).toBe("1. Aims and 2 more sections: “one” to “two” and 2 more changes");
    expect(change("Alpha", "Beta", "Delta")).toBe("1. Aims: “one” to “two” and 2 more changes");
  });

  it("counts two places with one name, under different headings, as two", () => {
    const twice = "## 1. Aims\n\n### Section 1\n\nAlpha one.\n\n## 2. Means\n\n### Section 1\n\nBeta one.\n";
    const text = twice.replace("Alpha one", "Alpha two").replace("Beta one", "Beta two");
    expect(autoTitle([{ structure, base: twice, text }])).toBe("Section 1 and Section 1: “one” to “two” and 1 more change");
  });

  it("is written again from the new wording while it is automatic, and never once typed", () => {
    const before = edit(word("### 3.9 Libraries", "100%", "wholly"));
    const after = edit(word("### 3.9 Libraries", "100%", "entirely"));
    expect(retitled(autoTitle(before), before, after)).toBe("3. The Community, 3.9 Libraries: “100%” to “entirely”");
    expect(retitled("Libraries, privately", before, after)).toBe("Libraries, privately");
  });
});
