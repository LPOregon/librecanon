/// <reference path="../vite-env.d.ts" />
import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import PassageFinder from "./PassageFinder.svelte";
import { withoutComments } from "../../test/html";

const adopted = "## A\n\n### Kept\n\nKept words.\n\n### Libraries\n\nRadical words.\n\n### After\n\nMore.\n";
const source = "## A\n\n### Kept\n\nKept words.\n\n### After\n\nMore.\n";

describe("a search for words a proposal strikes", () => {
  it("names the struck section on the result", () => {
    const page = withoutComments(render(PassageFinder, { props: { source, adopted, query: "radical", onChoose: () => {} } }).body);
    expect(page.match(/<button[^>]*data-result[\s\S]*?<\/button>/)![0]).toMatch(/class="meta">\s*Libraries/);
  });
});
