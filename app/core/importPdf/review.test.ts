import { expect, it } from "vitest";
import { printedLines, putBack, startReview } from "./review";
import { page } from "./testkit";

const B = (t: string, h = 12) => ({ t, h, font: "Bold" });
const signed = { t: "Signed by the chair.", y: 60 };
const CHARTER = [B("ARTICLE I. NAME"), "Section 1. The name is short.", B("ARTICLE II. CAKE"), "Section 1. Cake is for all."];
const doc = (title: string) => page([B(title, 16), ...CHARTER, signed]);
const pages = [doc("CHARTER OF THE PARTY"), doc("BYLAWS OF THE PARTY"), doc("BYLAWS OF THE YOUTH PARTY")];

it("starts with what was read, the organization's name, and nothing chosen", () => {
  const review = startReview(pages, { name: "The Birthday Party" }, "2027");
  expect(review.fields).toMatchObject({ name: "The Birthday Party", short: "", id: "the-birthday-party", cycle: "2027" });
  expect(review.fields.documents.map((d) => d.title)).toEqual(["CHARTER OF THE PARTY", "BYLAWS OF THE PARTY", "BYLAWS OF THE YOUTH PARTY"]);
  expect(printedLines(review)).toMatchObject([{ example: signed.t, pages: [1, 2, 3], back: false }]);
});

it("puts printed lines back and takes them out again, and keeps what was chosen and typed", () => {
  const first = startReview(pages, undefined, "2027");
  const block = first.parts[1]!.blocks.find((b) => b.text.startsWith("The name"))!;
  first.choices.roles[block.id] = "level2";
  first.choices.joined = [2];
  first.fields.documents[1]!.vote = "Two-thirds";
  const pattern = printedLines(first)[0]!.pattern;

  const back = putBack(first, pattern, true);
  expect(back.read.removed).toEqual([]);
  expect(back.parts.flatMap((p) => p.blocks).filter((b) => b.text === signed.t)).toHaveLength(3);
  expect(back.parts.flatMap((p) => p.blocks).find((b) => b.id === block.id)?.text).toBe(block.text);
  expect(back.choices).toMatchObject({ roles: { [block.id]: "level2" }, kept: [pattern], joined: [2] });
  expect(back.fields).toEqual(first.fields);
  expect(printedLines(back)).toMatchObject([{ example: signed.t, pages: [1, 2, 3], back: true }]);

  const out = putBack(back, pattern, false);
  expect(out.read).toEqual(first.read);
  expect(out.choices).toEqual(first.choices);
});

it("leaves out both halves of a left-out paragraph that a footer put back cuts in two", () => {
  const long = [
    "The members of the party bring their cakes to the meeting and take the rest of them back to",
    "their homes when the party ends.",
  ];
  const first = startReview(
    [page([...CHARTER, { t: long[0]!, y: 90 }, signed]), page([{ t: long[1]!, y: 660 }, signed]), page(["Cake.", signed])],
    undefined,
    "2027",
  );
  const block = first.parts[0]!.blocks.find((b) => b.text.startsWith("The members"))!;
  expect(block.text).toContain("their homes");
  first.choices.out[block.id] = true;
  const back = putBack(first, printedLines(first)[0]!.pattern, true);
  const after = back.parts.flatMap((p) => p.blocks).filter((b) => /The members|their homes/.test(b.text));
  expect(after).toHaveLength(2);
  expect(after.map((b) => back.choices.out[b.id])).toEqual([true, true]);
});

it("keeps a left-out paragraph out when the footer put back runs into its second half", () => {
  const foot = { t: "Party bylaws", y: 60 };
  const long = [
    "The members of the party bring their cakes to the meeting and take the rest of them back to",
    "their homes when the party ends.",
  ];
  const first = startReview(
    [page([...CHARTER, { t: long[0]!, y: 90 }, foot]), page([{ t: long[1]!, y: 660 }, foot]), page(["Cake.", foot])],
    undefined,
    "2027",
  );
  first.choices.out[first.parts[0]!.blocks.find((b) => b.text.startsWith("The members"))!.id] = true;
  const back = putBack(first, printedLines(first)[0]!.pattern, true);
  const halves = back.parts.flatMap((p) => p.blocks).filter((b) => /The members|their homes/.test(b.text));
  expect(halves.length).toBeGreaterThan(0);
  for (const b of halves) expect(back.choices.out[b.id]).toBe(true);
});

it("keeps a part joined when the line put back moves its title", () => {
  const foot = { t: "CHARTER AND BYLAWS", h: 16, font: "Bold", y: 60 };
  const review = startReview(
    pages.map((p) => ({ ...p, items: [...p.items.slice(0, -1), ...page([foot]).items] })),
    undefined,
    "2027",
  );
  expect(review.parts).toHaveLength(3);
  review.choices.joined = [1, 2];
  const pattern = printedLines(review)[0]!.pattern;
  const back = putBack(review, pattern, true);
  const title = (parts: typeof review.parts) => parts[1]!.blocks.find((b) => b.role === "title")!;
  expect(title(back.parts).id).not.toBe(title(review.parts).id);
  expect(back.choices.joined).toEqual([1, 2]);
  expect(putBack(back, pattern, false).choices).toEqual(review.choices);
});
