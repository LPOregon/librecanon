/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { splitlines } from "../../core/merge/merge";
import type { SetSnapshot, Snapshot } from "../../core/snapshot";
import Proposal from "./Proposal.svelte";

const data = readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8");

function page(patch: (set: SetSnapshot) => void, id: string): string {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  patch(set);
  return render(Proposal, { props: { set, id } }).body.replace(/<!--.*?-->/g, "");
}

const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

it("says what a conflicting proposal does here, and links to that proposal", () => {
  const html = page((set) => {
    const at = splitlines(set.documents[0]!.base.text).findIndex((l) => l.startsWith("This body is called"));
    const bylaws = set.documents[0]!.id;
    const edit = (id: string, lines: string[]) =>
      (set.proposals.find((p) => p.id === id)!.edits = { [bylaws]: [[at, at + 1, lines]] } as never);
    edit("2", ["This body is called the Council."]);
    edit("3", []);
  }, "2");
  expect(text(html)).toMatch(/Conflicts with #3 , which strikes this paragraph\./);
  expect(html).toContain('href="#/birthday-party/p/3"');
  expect(html).not.toContain("combine?sel=2,3");
});

it("shows each competing version's wording under this one's, by that one name", () => {
  const html = page(() => {}, "4.0");
  expect(html).not.toMatch(/Alternatives|alternative:/);
  const section = /<h2[^>]*>Competing versions<\/h2>[^]*?<\/section>/.exec(html)?.[0] ?? "";
  expect(section).toContain('href="#/birthday-party/p/4.1"');
  expect(section).toContain('class="doc');
});
