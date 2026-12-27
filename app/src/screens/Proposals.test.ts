/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { render } from "svelte/server";
import type { Snapshot, SnapProposal } from "../../core/snapshot";
import { session } from "../../core/session";
import { LIST_VIEW, listViews, type ListView } from "../../core/state";
import Proposals from "./Proposals.svelte";

const data = readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8");

it("prints an added sentence in the reading packet with its headings and the paragraph it joins", () => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  const doc = set.documents[0]!;
  // Before the blank line that ends Sec. 1's paragraph, so the sentence joins it.
  const end = doc.base.text.split("\n").indexOf("### Sec. 2. Registered Members") - 1;
  const p = set.proposals.find((x) => x.id === "1")!;
  p.edits = { [doc.id]: [[end, end, ["Each class keeps its own roll."]]] };
  set.proposals = [p];
  const html = render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body.replace(/<!--.*?-->/g, "");
  const packet = html.slice(html.indexOf("<article"), html.indexOf("</article>"));
  expect(packet).toMatch(/<h2[^>]*>[^]*Article IV[^]*<\/h2>/);
  expect(packet).toMatch(/<h3[^>]*>[^]*Classes of Membership[^]*<\/h3>/);
  expect(packet).toContain("Members of the Party are registered");
  expect(packet).toMatch(/<ins[^>]*>[^<]*Each class keeps its own roll\./);
});

const render6 = (patch: (p: SnapProposal) => void) => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  patch(set.proposals.find((x) => x.id === "6")!);
  return render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body.replace(/<!--.*?-->/g, "");
};

it("cannot tick a proposal the committee decided against (B14)", () => {
  const boxes = (html: string) => (html.match(/<input class="check"[^>]*>/g) ?? []).filter((b) => b.includes("disabled")).length;
  expect(boxes(render6(() => {}))).toBe(0);
  expect(boxes(render6((p) => Object.assign(p, { status: "not-recommended", locked: true })))).toBe(1);
});

const list = (view: Partial<ListView>, patch: (byId: (id: string) => SnapProposal) => void = () => {}) => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  patch((id) => set.proposals.find((p) => p.id === id)!);
  listViews.set({ [set.id]: { ...LIST_VIEW, ...view } });
  const html = render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body.replace(/<!--.*?-->/g, "");
  listViews.set({});
  return html.replace(/\s+/g, " ");
};
const chips = (html: string) => [...html.matchAll(/<button[^>]*class="chip[^"]*"[^>]*> ?([A-Z][A-Za-z ]+ \d+)/g)].map((m) => m[1]);

it("keeps the chip counts whatever is in the search box (B21)", () => {
  expect(chips(list({})).length).toBeGreaterThan(1);
  expect(chips(list({ query: "zzzz no such proposal" }))).toEqual(chips(list({})));
});

it("counts as Mine only what you filed, not another's amendment to it (B21)", () => {
  session.set({ name: "Wren Ashby", admin: false, roles: {} });
  const own = chips(list({})).find((c) => c!.startsWith("Mine"));
  const amended = chips(list({}, (at) => (at("4.4").parentId = "2"))).find((c) => c!.startsWith("Mine"));
  session.set(null);
  expect(own).toBe("Mine 6");
  expect(amended).toBe(own);
});

it("does not count a withdrawn amendment on its parent's row (B21)", () => {
  const amend = (at: (id: string) => SnapProposal, state: "open" | "withdrawn") => Object.assign(at("4.4"), { parentId: "2", state });
  expect(list({}, (at) => amend(at, "open"))).toMatch(/ 1 amendment<\/a>/);
  expect(list({}, (at) => amend(at, "withdrawn"))).not.toMatch(/ 1 amendment<\/a>/);
});

it("does not count one held over as awaiting a decision, as Reports does not (B21)", () => {
  const hold = (at: (id: string) => SnapProposal) => {
    at("6").stateHistory = [{ id: "99", event: "held-over", to: "2999-01-01", date: "2026-01-01", by: "Chair" }] as never;
  };
  const awaiting = (html: string) => chips(html).find((c) => c!.startsWith("Awaiting"));
  expect(awaiting(list({}))).toBe("Awaiting decision 18");
  expect(awaiting(list({}, hold))).toBe("Awaiting decision 17");
});
