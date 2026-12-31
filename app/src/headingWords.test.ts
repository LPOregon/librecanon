import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import Contents from "./Contents.svelte";
import PassageFinder from "./screens/PassageFinder.svelte";
import { withoutTags } from "../test/html";

// The heading words of a Section/Plank document, where "section" and "article" were once written in.
const text = (body: string) => withoutTags(body);

describe("heading words come from the document's structure", () => {
  it("in the contents list", () => {
    const toc = [{ line: 0, text: "Section 1", sections: [{ line: 1, text: "Plank 1.1" }] }];
    const { body } = render(Contents, { props: { toc, word: "plank", go: () => {} } });
    expect(text(body)).toContain("Planks of Section 1");
  });

  it("in the passage finder, for words above the first heading", () => {
    const source = "A preamble.\n\n## Section 1\n\nOne.\n";
    const { body } = render(PassageFinder, { props: { source, top: "section", query: "preamble", onChoose: () => {} } });
    expect(text(body)).toContain("Before the first section");
  });
});
