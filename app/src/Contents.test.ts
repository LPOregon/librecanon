import { expect, it } from "vitest";
import { render } from "svelte/server";
import Contents from "./Contents.svelte";

it("makes the document's heading word plural as English does", () => {
  const toc = [{ line: 0, text: "1. Members", sections: [{ line: 1, text: "1.1 Joining" }] }];
  expect(render(Contents, { props: { toc, word: "policy", go: () => {} } }).body).toContain("Policies of 1. Members");
});
