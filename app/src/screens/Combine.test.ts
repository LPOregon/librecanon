/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { render } from "svelte/server";
import type { Snapshot, SnapProposal } from "../../core/snapshot";
import Combine from "./Combine.svelte";

const data = readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8");

function page(patch: (byId: (id: string) => SnapProposal) => void, ids: string[], glance?: boolean): string {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  patch((id) => set.proposals.find((p) => p.id === id)!);
  return render(Combine, { props: { set, sel: { ids, blanks: {} }, glance } }).body.replace(/<!--.*?-->/g, "");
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
  expect(html).toMatch(/Combining: #2</);
  expect(html).toContain("in conflict with it): #4.4.");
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
