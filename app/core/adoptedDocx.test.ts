import { expect, it } from "vitest";
import { adoptedDocx, adoptedMarkdown } from "./adoptedDocx";

it("drops the front matter and keeps headings and list items apart for the Word writer", () => {
  const text = '---\nadopted: "2027"\n---\n## Art. I\n### Sec. 1\nOne.\nTwo.\n- a\n  - b\n(1) first\n2. second\n';
  expect(adoptedMarkdown("Bylaws", text)).toBe("# Bylaws\n\n## Art. I\n\n### Sec. 1\n\nOne.\nTwo.\n\n- a\n\n- b\n\n(1) first\n\n2. second");
  expect(adoptedMarkdown("Bylaws", "# Own title\n\nText.")).toBe("# Own title\n\nText.");
});

it("keeps an item's further lines in it, and table rows, quotes and lettered items apart", () => {
  expect(adoptedMarkdown("T", "# T\n- one\n  more one\nand more\n- two\n\nPlain.\nStill plain.")).toBe(
    "# T\n\n- one more one and more\n\n- two\n\nPlain.\nStill plain.",
  );
  expect(adoptedMarkdown("T", "# T\nA. one\nii. two\n| a | b |\n> said")).toBe("# T\n\nA. one\n\nii. two\n\n| a | b |\n\n> said");
});

it("prints the adopted date under the title as well as in the page header", () => {
  const file = new TextDecoder().decode(adoptedDocx("T", "Text.", "2024-03-16"));
  expect(file.split("Adopted 2024-03-16")).toHaveLength(3);
});

it("escapes the text in the Word file and drops what XML cannot hold", () => {
  const file = new TextDecoder().decode(adoptedDocx("Pay & Dues", "Fees < 5 & \u0001 dues.")); // the archive is stored, not compressed
  expect(file).toContain("Pay &amp; Dues");
  expect(file).toContain("Fees &lt; 5 &amp;");
  expect(file).not.toContain("< 5");
  expect(/<w:t[^>]*>Fees[^<]*/.exec(file)![0]).not.toContain("\u0001");
});

it("makes a list item of a pasted or typed bullet in the Word file, under a line of prose", () => {
  const file = new TextDecoder().decode(adoptedDocx("T", "The minutes record:\n• who said so\n• that the member did not vote"));
  expect(file.match(/<w:pStyle w:val="Bullet"\/>/g)).toHaveLength(2);
  expect(file).not.toContain("so • that");
});
