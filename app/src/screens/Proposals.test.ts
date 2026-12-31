/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { render } from "svelte/server";
import type { Snapshot, SnapProposal } from "../../core/snapshot";
import { session } from "../../core/session";
import { LIST_VIEW, listViews, type ListView } from "../../core/state";
import { itemNow } from "../meeting";
import Proposals from "./Proposals.svelte";
import { withoutComments, withoutTags } from "../../test/html";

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
  const html = withoutComments(render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body);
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
  return withoutComments(render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body);
};

it("draws no tick box on a proposal the committee decided against (B14)", () => {
  const boxes = (html: string) => (html.match(/<input class="check"[^>]*>/g) ?? []).length;
  const all = boxes(render6(() => {}));
  expect(boxes(render6((p) => Object.assign(p, { status: "not-recommended", locked: true })))).toBe(all - 1);
  expect(render6(() => {})).not.toMatch(/<input class="check"[^>]*disabled/);
});

const list = (view: Partial<ListView>, patch: (byId: (id: string) => SnapProposal) => void = () => {}) => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  patch((id) => set.proposals.find((p) => p.id === id)!);
  listViews.set({ [set.id]: { ...LIST_VIEW, ...view } });
  const html = withoutComments(render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body);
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

type Patch = Parameters<typeof list>[1] & {};
/** The row of one proposal, from its own `<li` to its end. */
const rowOf = (html: string, id: string) => {
  const title = html.indexOf(`id="proposal-row-${id}"`);
  return title < 0 ? "" : html.slice(html.lastIndexOf("<li", title), html.indexOf("</li>", title));
};
const text = (html: string) =>
  withoutTags(html, " ")
    .replace(/\s+/g, " ")
    .replace(/ ([,.)])/g, "$1")
    .replace(/\( /g, "(");
const decide = (p: SnapProposal, status: string, note?: string) =>
  Object.assign(p, { status, locked: true, statusHistory: [{ id: `9${p.number}`, status, date: "2026-11-19", ...(note && { note }) }] });
const hold = (p: SnapProposal) => {
  p.stateHistory = [{ id: "99", event: "held-over", to: "2999-01-14", date: "2026-01-01", by: "Chair", note: "Numbers to come" }] as never;
};

it("says of an amendment its proposal has taken in that it is in it, not in the adopted text", () => {
  const taken: Patch = (at) => Object.assign(at("4.4"), { parentId: "2", edits: {}, behind: { onto: "2", result: "empty" } });
  const row = text(rowOf(list({}, taken), "4.4"));
  expect(row).toContain("In #2");
  expect(row).not.toContain("already in the adopted text");
  expect(row).not.toContain("already has this wording");
  // While its vote is open it is not finished: the parent is named, never the adopted text.
  const voting = text(
    rowOf(
      list({}, (at) => Object.assign(at("4.4"), { parentId: "2", locked: true, edits: {}, behind: { onto: "2", result: "empty" } })),
      "4.4",
    ),
  );
  expect(voting).toContain("#2 already has this wording");
  expect(voting).not.toContain("In #2");
});

it("lists the next meeting's agenda flat, and what is held over past it with its date and reason", () => {
  const html = list({ filter: "@next" }, (at) => hold(at("6")));
  const plain = text(html);
  expect(plain).toContain("Next meeting");
  expect(plain).toContain("Copy list");
  const later = plain.indexOf("Held over to a later day");
  expect(later).toBeGreaterThan(plain.indexOf("Copy list"));
  expect(plain.slice(later)).toContain("Numbers to come");
  expect(plain.slice(later)).toMatch(/Held over until [^·]*2999/);
  expect(html).not.toContain("is-child");
  // The chip counts the agenda: what is held over past it is not on it.
  const all = Number(/All (\d+)/.exec(text(list({})))![1]);
  expect(Number(/Next meeting (\d+)/.exec(text(list({}, (at) => hold(at("6")))))![1])).toBe(all - 1);
});

it("replaces the status of an item with its hold while the hold stands", () => {
  const row = rowOf(
    list({}, (at) => hold(at("6"))),
    "6",
  );
  expect(row).toMatch(/<span class="status[^"]*"><span class="chip[^"]*">Held over until/);
  expect(row.match(/Held over until/g)).toHaveLength(1);
});

it("says why the committee decided against a proposal", () => {
  const row = rowOf(
    list({}, (at) => decide(at("6"), "not-recommended", "Covered by #2, which now has both halves.")),
    "6",
  );
  expect(row).toMatch(/<span class="why[^"]*"[^>]*>Covered by #2, which now has both halves\.<\/span>/);
});

it("names the other competing version on both rows, with where it stands", () => {
  const html = list({}, (at) => {
    at("4.0").alternatives = ["4.1"];
    at("4.1").alternatives = [];
    decide(at("4.0"), "recommended");
    decide(at("4.1"), "not-recommended");
  });
  expect(text(rowOf(html, "4.0"))).toContain("competing version of #4.1 (not recommended)");
  expect(text(rowOf(html, "4.1"))).toContain("competing version of #4.0 (recommended)");
});

it("leaves the number link out of the Tab order, the title being the same link", () => {
  expect(rowOf(list({}), "6")).toMatch(/<a class="id[^"]*" href="#\/birthday-party\/p\/6" tabindex="-1">#6<\/a>/);
});

it("counts a search against the whole list, and leaves the chips' counts alone", () => {
  const all = /All (\d+)/.exec(text(list({})))![1];
  expect(text(list({ query: "zzzz" }))).toMatch(new RegExp(`0 of ${all} proposals(?: and amendments)? match “zzzz”`));
});

it("numbers only the rows the saved report order names, and says what the report leaves to the adopted text", () => {
  const snapshotOf = (order: string[]) => {
    vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
    for (const p of set.proposals) if (["2", "3", "6"].includes(p.id)) decide(p, "recommended");
    Object.assign(
      set.proposals.find((p) => p.id === "6")!,
      { edits: {}, behind: { onto: "adopted", result: "empty" } },
    );
    Object.assign(set.config, { report_order: order });
    return text(withoutComments(render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body));
  };
  expect(snapshotOf([])).not.toContain("Report item");
  expect(snapshotOf(["3"]).match(/Report item \d+/g)).toHaveLength(1);
  expect(snapshotOf(["3"])).toContain("3 recommended (1 already in the adopted text)");
});

const past: Patch = (at) => {
  Object.assign(at("1"), {
    state: "closed",
    stateHistory: [{ id: "50", event: "cycle-closed", date: "2027-10-01", by: "Chair", note: "Adopted as recommended" }],
  });
  decide(at("1"), "recommended");
};

it("heads a past year's list with its outcomes, and gives a closed row its outcome for a chip", () => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  const at = (id: string) => set.proposals.find((p) => p.id === id)!;
  past(at);
  set.config.cycle = "2028";
  for (const p of set.proposals) if (p.id !== "1") p.cycle = "2028";
  Object.assign(at("2"), { origin: `Carried forward from #${at("1").number} (1), 2027` });
  const draw = (view: Partial<ListView>) => {
    listViews.set({ [set.id]: { ...LIST_VIEW, ...view } });
    const html = withoutComments(render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body);
    listViews.set({});
    return html.replace(/\s+/g, " ");
  };
  const closed = draw({ cycle: "2027" });
  expect(text(closed)).toContain("2027, closed · 1 adopted as recommended");
  const row = rowOf(closed, "1");
  expect(row).toMatch(/<span class="chip[^"]*">Adopted as recommended<\/span>/);
  expect(row).not.toContain("is-gold");
  expect(text(row)).toContain("Committee: Recommended");
  expect(text(row)).toContain("closed with the cycle: Adopted as recommended");
  expect(text(rowOf(draw({}), "2"))).toContain("Carried over from 2027 (#1)");
});

it("tells a reader with no role in the committee that they can read, not propose", () => {
  const said = "You have no role in this committee: you can read, not propose.";
  expect(list({})).not.toContain(said);
  session.set({ name: "Wren Ashby", admin: true, roles: {} });
  const none = list({});
  session.set({ name: "Wren Ashby", admin: false, roles: { "birthday-party": "alternate" } });
  const role = list({});
  session.set(null);
  expect(none).toContain(said);
  expect(role).not.toContain(said);
});

it("offers the chair Start meeting beside the chips, and marks the item before the committee", () => {
  session.set({ name: "Wren Ashby", admin: false, roles: { "birthday-party": "chair" }, activityOwner: "a".repeat(64) });
  const chair = list({});
  session.set({ name: "Wren Ashby", admin: false, roles: { "birthday-party": "member" }, activityOwner: "a".repeat(64) });
  const member = list({});
  session.set(null);
  expect(chair).toContain("Start meeting");
  expect(member).not.toContain("Start meeting");
  itemNow.set({ set: "birthday-party", item: "6" });
  const marked = list({});
  itemNow.set(null);
  expect(rowOf(marked, "6")).toContain("Before the committee now");
  expect(marked.match(/Before the committee now/g)).toHaveLength(1);
});
