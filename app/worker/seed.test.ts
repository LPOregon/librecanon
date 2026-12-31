// The plan of a seed import (SPEC §12): the text of its sections is held to what the propose route takes.
import { expect, it } from "vitest";
import { planSeed } from "./seed";

const config = {
  statuses: [{ id: "draft", label: "Draft", applies_to: ["proposal", "amendment"], default: true }],
  template: [{ heading: "Justification", role: "rationale" }],
  documents: [{ id: "bylaws" }],
};
const plan = (over: Record<string, unknown>) =>
  planSeed(
    { proposals: [{ id: "A", title: "T", edits: [{ find: "One.", replace: "Uno." }], ...over }] },
    config as unknown as Parameters<typeof planSeed>[1],
    new Map([["bylaws", "# B\n\nOne.\n"]]),
    new Set(),
  );

it("takes a section's text as written", async () => {
  expect((await plan({ justification: " Because.\nMore. " })).plan[0]?.draft.sections).toEqual([
    { heading: "Justification", text: "Because.\nMore." },
  ]);
});

it.each([
  ["a text-direction control", "Fee: $50\u202E05$"],
  ["a tag character", "So\u{E0067}."],
  ["half of a character", "So\ud800."],
])("refuses %s in a section", async (_, justification) => {
  expect((await plan({ justification })).errors).toEqual([
    "#A: justification contains a text-direction control, a tag character or half of a surrogate pair",
  ]);
});

it("takes at most the competing versions the propose route takes", async () => {
  expect((await plan({ alternatives: Array.from({ length: 21 }, (_, i) => `B${i}`) })).errors).toContain(
    "#A: alternatives must be a list of at most 20 proposal ids",
  );
});
