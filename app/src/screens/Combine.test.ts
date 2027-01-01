/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { render } from "svelte/server";
import type { Snapshot, SnapProposal } from "../../core/snapshot";
import Combine from "./Combine.svelte";
import { withoutComments, withoutTags } from "../../test/html";

const data = readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8");

function page(
  patch: (byId: (id: string) => SnapProposal) => void,
  ids: string[],
  glance?: boolean,
  setId = "birthday-party",
  tune?: (s: Snapshot["sets"][number]) => void,
): string {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === setId)!;
  tune?.(set);
  patch((id) => set.proposals.find((p) => p.id === id)!);
  return withoutComments(render(Combine, { props: { set, sel: { ids, blanks: {} }, glance } }).body);
}
const cutIt = (p: SnapProposal) => Object.assign(p, { status: "not-recommended", locked: true });
const chip = (html: string) => /<div class="summary-line[^>]*>[^]*?<span class="chip[^>]*>([^<]*)</.exec(html)?.[1];

it("neither draws nor combines a proposal the committee decided against (B14)", () => {
  const html = page((at) => cutIt(at("6")), ["2", "6"]);
  expect(html).toMatch(/Combining: #2</);
  expect(html).not.toContain("must attend the convention that nominates them");
});

it("reads a decided proposal alone in context under its status, without calling it combined (B15)", () => {
  const html = page((at) => cutIt(at("6")), ["6"], true);
  expect(html).toContain("must attend the convention that nominates them");
  expect(chip(html)).toBe("Not recommended");
});

it("lists an amendment left out for a conflict only there, and still combines its proposal (B14)", () => {
  const html = page((at) => Object.assign(at("4.4"), { parentId: "2", behind: { onto: "2", result: "conflict" } }), ["2", "4.4"]);
  expect(html).toMatch(/Combining 1 of 2: #2\s*</);
  expect(html).toMatch(/#4\.4\s+no longer fits the adopted text\./);
  expect(html).toContain("send draft minutes of each meeting");
});

it("counts in Not selected only what this cycle could still select (B21)", () => {
  const count = (html: string) => Number(/<span>Not selected<\/span><span>(\d+)<\/span>/.exec(html)?.[1]);
  const all = count(page(() => {}, ["2"]));
  const html = page(
    (at) => {
      Object.assign(at("6"), { state: "withdrawn" });
      // Closed with a past term: not this cycle's, so neither a row nor counted.
      Object.assign(at("7"), { state: "closed", cycle: "1999", folded: false });
    },
    ["2"],
  );
  expect(count(html)).toBe(all - 2);
});

it("says how many were left out, never that the text combined cleanly (B9)", () => {
  const html = page((at) => Object.assign(at("4.4"), { parentId: "2", behind: { onto: "2", result: "conflict" } }), ["2", "4.4"]);
  expect(chip(html)).toBe("Combined, 1 left out");
  expect(html).toMatch(/#4\.4\s+no longer fits the adopted text\./);
  expect(html).toMatch(/Combining 1 of 2: #2\s*</);
});

it("names a required vote only from the documents the selection changes (B10)", () => {
  const html = page(
    () => {},
    ["1"],
    false,
    "lp-national",
    (set) => {
      const [bylaws, rules] = set.config.documents;
      bylaws!.default_rule = { label: "Two thirds", detail: "Two thirds of members (Article X)." };
      rules!.default_rule = { label: "Majority", detail: "A majority (Rule 5.3)." };
    },
  );
  const box = html.slice(html.indexOf("Vote needed to adopt")).slice(0, 400);
  expect(box).toContain("A majority (Rule 5.3).");
  expect(box).not.toContain("Two thirds");
});

it("names no required vote while nothing is selected", () => {
  expect(page(() => {}, [])).not.toContain("Vote needed to adopt");
  expect(page(() => {}, ["2"])).toContain("Vote needed to adopt");
});

it("says of an amendment its proposal has taken in that it is in it, in place of its status", () => {
  const html = page((at) => Object.assign(at("4.4"), { parentId: "2", edits: {}, behind: { onto: "2", result: "empty" } }), ["2"]);
  expect(html).toMatch(/<span class="chip[^"]*">In #2<\/span>/);
  expect(html).not.toContain("#2 already has this wording");
});

const recommend =
  (...ids: string[]) =>
  (at: (id: string) => SnapProposal) =>
    ids.forEach((id) => (at(id).status = "recommended"));
const words = (html: string) => withoutTags(html, " ").replace(/\s+/g, " ");

it("names the recommended proposals a mostly recommended selection leaves out (F5-1)", () => {
  const two = words(page(recommend("2", "3", "5", "7"), ["2", "3"]));
  expect(two).toContain("2 recommended proposals are not selected: #5, #7.");
  expect(two).toContain("Add them");
  const one = words(page(recommend("2", "3"), ["2"]));
  expect(one).toContain("1 recommended proposal is not selected: #3.");
  expect(one).toContain("Add it");
});

it("says nothing of them when few are selected, when another proposal is, when all are, or for a glance (F5-1)", () => {
  const said = (ids: string[], glance?: boolean) => words(page(recommend("2", "3", "5"), ids, glance)).includes("not selected:");
  expect(said(["2"])).toBe(false);
  expect(said(["2", "3", "6"])).toBe(false);
  expect(said(["2", "3", "5"])).toBe(false);
  expect(said([])).toBe(false);
  expect(said(["2", "3"], true)).toBe(false);
  expect(said(["2", "3"])).toBe(true);
});

it("puts the vote rule above the list, in one line that opens (F5-4)", () => {
  const html = page(() => {}, ["2"]);
  const rule = html.indexOf("Vote needed to adopt");
  expect(rule).toBeLessThan(html.indexOf('class="rail-list'));
  expect(html.slice(0, rule)).toMatch(/<details class="rail-rule[^>]*> ?<summary/);
});

it("keeps the Depends on line in a selected row, with the whole of it in the title (F5-4)", () => {
  const html = page((at) => (at("2").condition = "Only if #3 passes"), ["2"]);
  expect(html).toMatch(/<span class="cut[^"]*" title="Depends on: Only if #3 \([^)]+\) passes">/);
});

it("offers a way past the list, to the head of the text (F5-9)", () => {
  const html = page(() => {}, ["2"]);
  const list = html.indexOf('class="rail-body');
  expect(html.indexOf("Skip to the combined text")).toBeLessThan(list);
  // After the list in the page, so Tab goes on from it into the text's own controls.
  expect(html.indexOf('id="combined-heading"')).toBeGreaterThan(html.indexOf("</aside>"));
});

it("says what the change counter counts (C1-16)", () => {
  expect(page(() => {}, ["2"])).toMatch(/<span title="Places where the text changes">/);
});

const ruleBox = (documents: "same" | "different") =>
  /<details class="rail-rule[^]*?<\/details>/.exec(
    page(
      () => {},
      ["4"], // changes both documents
      false,
      "lp-national",
      (set) => {
        const [bylaws, rules] = set.config.documents;
        bylaws!.default_rule = { label: "Two thirds", detail: "Two thirds of members (Article X)." };
        rules!.default_rule = documents === "same" ? bylaws!.default_rule : { label: "Majority", detail: "A majority (Rule 5.3)." };
      },
    ),
  )![0];
const times = (html: string, text: string) => html.split(text).length - 1;

it("lists each changed document under its own rule, only where the rules differ (F1-3)", () => {
  const two = ruleBox("different");
  expect(times(two, "For the changes to ")).toBe(2);
  expect(two).toContain("Two thirds of members (Article X).");
  expect(two).toContain("A majority (Rule 5.3).");
  const one = ruleBox("same");
  expect(times(one, "For the changes to ")).toBe(1);
  expect(times(one, "Two thirds of members (Article X).")).toBe(1);
});

it("shows every rule in the closed line, each saying whose it is, when a bylaws and a policies proposal are selected (F1-3)", () => {
  const html = page(
    (at) => (at("4").edits = { bylaws: at("4").edits.bylaws! }), // 1 changes only the special rules
    ["1", "4"],
    false,
    "lp-national",
    (set) => {
      const [bylaws, rules] = set.config.documents;
      bylaws!.default_rule = { label: "Two thirds", detail: "Two thirds of members (Article X)." };
      rules!.default_rule = { label: "Majority" };
    },
  );
  const summary = /<details class="rail-rule[^]*?<\/summary>/.exec(html)![0];
  expect(summary).toMatch(/title="[^"]+: Two thirds of members \(Article X\)\.">Two thirds</);
  expect(summary).toMatch(/title="[^"]+: Majority">Majority</);
});

it("writes the plural of the document's own heading word (F5-7)", () => {
  const all = ["1", "1a", "1b", "1c", "2", "3", "3a", "4.0", "4.1", "4.2", "4.3", "4.4", "5", "5-alt", "6", "7", "8", "9"];
  const html = page(
    () => {},
    all,
    false,
    "birthday-party",
    (set) => (set.config.documents[0]!.structure = { level1: "Part", level2: "Policy" } as never),
  );
  expect(html).toContain("Citations to policies that renumber");
});

it("says what a selected proposal names that is not selected, and calls that Combined, not cleanly (SPEC §8)", () => {
  expect(chip(page(() => {}, ["2"]))).toBe("Combined cleanly");
  const named = page((at) => (at("2").condition = "With #6 and #7."), ["2"]);
  expect(chip(named)).toBe("Combined");
  expect(words(named)).toContain("#2’s Depends on line names #6 (still to decide) and #7 (still to decide), which are not selected.");
  expect(words(named)).toContain("Add them");
  const goes = page(
    (at) => {
      at("2").goesWith = ["6"];
      at("6").goesWith = ["2"];
    },
    ["2"],
  );
  expect(chip(goes)).toBe("Combined");
  expect(words(goes)).toContain("#2 goes with #6 (still to decide), which is not selected.");
  expect(words(goes)).toContain("Add it");
  // Said at every selected row too.
  expect(goes).toContain('title="Goes with #6 (still to decide)"');
});

it("offers nothing to add where what is named cannot be selected", () => {
  const html = page(
    (at) => {
      at("2").condition = "Only with #6.";
      cutIt(at("6"));
    },
    ["2"],
  );
  expect(words(html)).toContain("names #6 (not recommended), which is not selected.");
  expect(words(html)).not.toMatch(/Add (it|them)/);
});
