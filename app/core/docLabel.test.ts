import { expect, it } from "vitest";
import { changesIn, otherDocument, shortTitleOf, textLabel } from "./docLabel";

const docs = [
  { id: "bylaws", title: "Larkspur Court Bylaws" },
  { id: "rules", title: "Larkspur Court House Rules" },
];

it("names the other document by its short title, and nothing for the one shown or a one-document set", () => {
  expect(otherDocument(docs, { rules: [1] }, "bylaws")).toBe("House Rules");
  expect(otherDocument(docs, { bylaws: [1] }, "rules")).toBe("Bylaws");
  expect(otherDocument(docs, { bylaws: [1], rules: [1] }, "rules")).toBeUndefined();
  expect(otherDocument(docs, {}, "rules")).toBeUndefined();
  expect(otherDocument(docs.slice(0, 1), { rules: [1] }, "bylaws")).toBeUndefined();
  expect(
    otherDocument(
      [
        { id: "a", title: "Rules" },
        { id: "b", title: "Rules of Order" },
      ],
      { b: [1] },
      "a",
    ),
  ).toBe("Rules of Order");
});

it("still names the document of a proposal that no longer applies", () => {
  const conflicted = { edits: { bylaws: [] }, behind: { written: { bylaws: { edits: [1] } } } };
  expect(otherDocument(docs, changesIn(conflicted), "rules")).toBe("Bylaws");
  expect(changesIn({ edits: { bylaws: [1] } })).toEqual({ bylaws: [1] });
  // Nothing left to change (the adopted text moved under it): the document it was written on.
  expect(otherDocument(docs, { bylaws: [] }, "rules")).toBe("Bylaws");
  expect(otherDocument(docs, { bylaws: [] }, "bylaws")).toBeUndefined();
});

it("keeps whole names whose shared words end in a joining word", () => {
  const rules = [
    { id: "order", title: "Rules of Order" },
    { id: "conduct", title: "Rules of Conduct" },
  ];
  expect(otherDocument(rules, { conduct: [1] }, "order")).toBe("Rules of Conduct");
});

it("the text is called by its only document's kind, else Text", () => {
  expect(textLabel([{ kind: "Bylaws" }])).toBe("Bylaws");
  expect(textLabel([{}])).toBe("Text");
  expect(textLabel([{ kind: "Bylaws" }, { kind: "Rules" }])).toBe("Text");
});

it("gives each document its short title for a switch, and a lone one its whole title", () => {
  expect([...shortTitleOf(docs)]).toEqual([
    ["bylaws", "Bylaws"],
    ["rules", "House Rules"],
  ]);
  expect(shortTitleOf(docs.slice(0, 1)).get("bylaws")).toBe("Larkspur Court Bylaws");
});
