import { describe, expect, it } from "vitest";
import { titleWarning } from "./titleWarning";

const text = (sentence: string) =>
  `# T\n\n## 1. Board\n\n### 1.1 Terms\n\nA term is one year.\n${sentence}\nThe rest stays.\n\n### 1.2 Pets\n\nThree pets.\n`;
const of = (title: string, before: string, after: string) => titleWarning(title, [{ before: text(before), after: text(after) }]);

describe("titleWarning", () => {
  it("names the word the title keeps and the passage has lost", () => {
    expect(
      of(
        "No more than three Board terms in a row",
        "Nobody serves more than three terms in a row.",
        "Nobody serves more than four terms in a row.",
      ),
    ).toBe("The title still says “three”.");
  });
  it("says nothing where the title was changed too, or never held the word", () => {
    expect(of("No more than four Board terms", "At most three terms.", "At most four terms.")).toBe("");
    expect(of("Board terms", "At most three terms.", "At most four terms.")).toBe("");
  });
  it("says nothing of a word the same paragraph still has, but does of one only another paragraph has", () => {
    expect(of("One year for the Board", "It is one year.", "It is short.")).toBe("");
    expect(of("Three terms", "At most three terms.", "At most four terms.")).toBe("The title still says “Three”.");
  });
  it("lists several words once each, and leaves out small ones", () => {
    expect(of("The fee and the deposit: a fee", "The fee and the deposit are due.", "Money is due.")).toBe(
      "The title still says “fee” and “deposit”.",
    );
  });
  it("reads a figure whole, and a passage struck altogether", () => {
    expect(of("Spend up to $15,000", "Up to $15,000.", "Up to $14,000.")).toBe("The title still says “15,000”.");
    expect(titleWarning("Quiet hours", [{ before: "## A\n\nQuiet hours.\n", after: "## A\n" }])).toBe(
      "The title still says “Quiet” and “hours”.",
    );
  });
});
