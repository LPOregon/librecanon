/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import type { Edit } from "../../core/merge/merge";
import { session } from "../../core/session";
import type { SetSnapshot, Snapshot, SnapProposal } from "../../core/snapshot";
import { route, snapshot } from "../../core/state";
import Bylaws from "./Bylaws.svelte";
import { withoutComments } from "../../test/html";

const data = readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8");
beforeEach(() => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("sessionStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("location", { hash: "#/birthday-party/text", href: "https://example.org/#/birthday-party/text" });
  route.set({ kind: "text", set: "birthday-party" });
});
afterEach(() => {
  session.set(null);
  snapshot.set(null);
  vi.unstubAllGlobals();
});

function draw(patch: (set: SetSnapshot) => void, id = "birthday-party", props: object = {}): string {
  const snap = JSON.parse(data) as Snapshot;
  const set = snap.sets.find((s) => s.id === id)!;
  patch(set);
  snapshot.set(snap);
  return withoutComments(render(Bylaws, { props: { set, ...props } }).body);
}
/** Two proposals on Sec. 1 of Article IV: #1 rewrites its paragraph, #2 adds a section after it. */
function sectionAdded(set: SetSnapshot, words: Edit[2] = ["### Paying Late in Hardship", "", "The Board may give more time.", ""]) {
  const doc = set.documents[0]!;
  const lines = doc.base.text.split("\n");
  const next = lines.indexOf("### Sec. 2. Registered Members");
  const by = (pid: string) => set.proposals.find((p) => p.id === pid)!;
  const [one, two] = [by("1"), by("2")] as [SnapProposal, SnapProposal];
  one.edits = { [doc.id]: [[next - 2, next - 1, [`${lines[next - 2]} And more.`]]] };
  two.edits = { [doc.id]: [[next, next, words]] };
  set.proposals = [one, two];
}

it("gives a section added after a changed paragraph a row and a note of its own, and the number it would take", () => {
  const html = draw(sectionAdded);
  const rows = html.split(/<div class="text-row/).slice(1);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain("And more.");
  expect(rows[0]).toContain('data-proposal-id="1"');
  expect(rows[0]).not.toContain('data-proposal-id="2"');
  expect(rows[1]).toContain('data-proposal-id="2"');
  expect(rows[1]).toMatch(/Sec\. 2\. Paying Late in Hardship/);
});

it("draws the paragraph above as the rest of the text where nothing changes it", () => {
  const html = draw((set) => {
    sectionAdded(set);
    set.proposals = set.proposals.filter((p) => p.id === "2");
  });
  const rows = html.split(/<div class="text-row/).slice(1);
  expect(rows).toHaveLength(1);
  expect(rows[0]).not.toContain("Members of the Party are registered");
  expect(html.match(/Members of the Party are registered/g)).toHaveLength(1);
});

it("names the document at the head of Contents, with the way to the other one", () => {
  const head = draw(() => {}, "lp-national")
    .split('class="rail-doc')[1]!
    .split('class="rail-list')[0]!;
  expect(head).toMatch(/aria-pressed="true"[^>]*>Libertarian Party Bylaws/);
  expect(head).toMatch(/aria-pressed="false"[^>]*>Convention Special Rules of Order/);
  expect(draw(() => {})).toMatch(/class="rail-doc[^"]*"><p[^>]*>[^<]+<\/p>/);
});

it("links What changed only where the record has something to show", () => {
  const changed = /href="#\/birthday-party\/changes\/bylaws"[^>]*>What changed/;
  expect(draw(() => {})).not.toMatch(changed);
  expect(draw((set) => void (set.documents[0]!.changed = true))).toMatch(changed);
});
