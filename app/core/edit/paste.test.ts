import { describe, expect, it } from "vitest";
import { pastedWording } from "./paste";

describe("pastedWording", () => {
  it("makes every line break a paragraph break and collapses blank runs", () => {
    expect(pastedWording("A.\r\nB.\rC.")).toBe("A.\n\nB.\n\nC.");
    expect(pastedWording("Members shall vote.\n\n\nThe chair shall count.")).toBe("Members shall vote.\n\nThe chair shall count.");
  });
  it("keeps each pasted bullet on its own line, glyphs as pasted", () => {
    expect(pastedWording("Costs:\n• Venue deposit: $1,500\n• Printing\n- Insurance rider")).toBe(
      "Costs:\n• Venue deposit: $1,500\n• Printing\n- Insurance rider",
    );
  });
  it("keeps a short list item on its own line", () => {
    expect(pastedWording("The board may:\n(a) meet;\n(b) adjourn.")).toBe("The board may:\n(a) meet;\n(b) adjourn.");
  });
  it("leaves every visible character as pasted, brackets and markup-looking text included", () => {
    const literal = "[insert date] [the Secretary] <b>x</b> **y** # z [[fee]] “quoted”";
    expect(pastedWording(literal)).toBe(literal);
  });
  it("removes invisible format characters and plain-spaces the odd spaces", () => {
    expect(pastedWording("a\u200Bb\uFEFF\u202Ec\u2066d")).toBe("abcd");
    expect(pastedWording("a\u180Eb\u2062c\u206Ad\uFFF9e\u{E0067}f")).toBe("abcdef");
    expect(pastedWording("a\u034Fb\u115Fc\u3164d\uFFA0e\u17B4f")).toBe("abcdef");
    expect(pastedWording("30\u00A0days\tby\u202Fmail")).toBe("30 days by mail");
  });
  it("trims each line and drops leading and trailing blank lines", () => {
    expect(pastedWording("\n\n  10:32 From Pat:  \n\tShall meet monthly.  \n\n")).toBe("10:32 From Pat:\n\nShall meet monthly.");
  });
  it("keeps the spaces of a paste within a line", () => {
    expect(pastedWording("board ")).toBe("board ");
    expect(pastedWording(" shall vote")).toBe(" shall vote");
  });
  it("keeps the space that parts a pasted sentence from the one before it, whatever line breaks follow", () => {
    expect(pastedWording(" Bikes count too.\n")).toBe(" Bikes count too.");
    expect(pastedWording("  Bikes count too.\nSo do scooters. ")).toBe(" Bikes count too.\n\nSo do scooters. ");
    expect(pastedWording("Bikes count too.\r\n\r\n")).toBe("Bikes count too.");
    expect(pastedWording(" \n ")).toBe("");
  });
  it("removes bidi marks and soft hyphens", () => {
    expect(pastedWording("a\u200Eb\u200Fc\u061Cd\u00ADe")).toBe("abcde");
  });
});
