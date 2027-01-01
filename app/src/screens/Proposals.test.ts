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
  const row = rowOf(
    list({ filter: "@decided" }, (at) => decide(at("6"), "not-recommended")),
    "6",
  );
  expect(row).toMatch(/class="check-cell[ "]/);
  expect(row).not.toMatch(/<input [^>]*class="check[ "]/);
  expect(render6(() => {})).not.toMatch(/<input (?=[^>]*class="check")[^>]*disabled/);
});

it("leaves out of All what was decided against and what is under it, counts it, and finds it by searching", () => {
  const no: Patch = (at) => decide(at("6"), "not-recommended");
  const all = list({}, no);
  expect(rowOf(all, "6")).toBe("");
  expect(text(all)).toMatch(/1 not recommended/);
  expect(rowOf(list({ query: "#6" }, no), "6")).not.toBe("");
  expect(rowOf(list({ query: "Nominees must attend" }, no), "6")).not.toBe("");
  expect(text(list({ query: "Nominees must attend" }, no))).not.toContain("1 not recommended");
  expect(rowOf(list({ filter: "@decided" }, no), "6")).not.toBe("");
  expect(text(list({ filter: "@decided" }, no))).not.toContain("1 not recommended");
  // A meeting's "Just decided" keeps its row until the meeting moves on.
  itemNow.set({ set: "birthday-party", item: "6" });
  const marked = list({}, no);
  itemNow.set(null);
  expect(rowOf(marked, "6")).not.toBe("");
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

it("says nothing is still open where everything proposed has been decided against, and keeps a declared minority report listed", () => {
  const all: Patch = (at) => {
    for (const id of ["1", "2", "3", "4.0", "4.1", "4.2", "4.3", "4.4", "5", "5-alt", "6", "7", "8", "9", "1a", "1b", "1c", "3a"])
      if (at(id)) decide(at(id), "not-recommended");
  };
  expect(text(list({}, all))).toContain("Nothing proposed is still open.");
  const declared: Patch = (at) => {
    decide(at("6"), "not-recommended");
    at("6").minorityReport = { for: "6", signers: [] } as never;
  };
  expect(rowOf(list({}, declared), "6")).not.toBe("");
});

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

/** A folded amendment: closed with its parent's own wording, so the record still marks it "empty" against it. */
const folded = (p: SnapProposal, parent: string) =>
  Object.assign(decide(p, "adopted"), {
    parentId: parent,
    state: "closed",
    folded: true,
    edits: {},
    behind: { onto: parent, result: "empty" },
  });

it("says once on a folded amendment's row where its words went, and keeps its decision", () => {
  const html = list({}, (at) => {
    folded(at("4.4"), "2").statusHistory[0]!.withoutObjection = true;
  });
  const row = rowOf(html, "4.4");
  expect(text(row).match(/Folded into #2/g)).toHaveLength(1);
  expect(text(row)).toContain("Committee: Adopted · without objection");
  expect(row).not.toContain("already has this wording");
  expect(text(row)).not.toMatch(/\bfolded\b|amends #|closed with the cycle/);
});

it("names only its own parent on the row of an amendment folded three deep", () => {
  const html = list({}, (at) => {
    at("3a").parentId = "3";
    at("8").parentId = "3a";
    folded(at("9"), "8");
  });
  const row = text(rowOf(html, "9"));
  expect(row.match(/#8\b/g)).toHaveLength(1);
  expect(row).toContain("Folded into #8");
  expect(row).not.toMatch(/#3a?\b/);
});

it("still says how an amendment closed without being folded ended, and what it amends", () => {
  const row = text(
    rowOf(
      list({}, (at) => {
        decide(at("4.4"), "adopted");
        Object.assign(at("4.4"), {
          parentId: "2",
          state: "closed",
          stateHistory: [{ id: "50", event: "cycle-closed", date: "2027-10-01", by: "Chair", note: "Not reached" }],
        });
      }),
      "4.4",
    ),
  );
  expect(row).toContain("closed with the cycle: Not reached");
  expect(row).toContain("amends #2");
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
    list({ filter: "@decided" }, (at) => decide(at("6"), "not-recommended", "Covered by #2, which now has both halves.")),
    "6",
  );
  expect(row).toMatch(/<span class="why[^"]*"[^>]*>Covered by #2, which now has both halves\.<\/span>/);
});

it("names the other competing version on both rows, with where it stands", () => {
  const html = list({ filter: "@decided" }, (at) => {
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

it("finds a word that is only in the Depends on line", () => {
  const depends: Patch = (at) => (at("6").condition = "Its three changes pass or fail together.");
  expect(rowOf(list({ query: "pass or fail" }, depends), "6")).not.toBe("");
  expect(text(list({ query: "pass or fail" }))).toContain("0 of 18 proposals match");
});

it("filters by a whole document when there are several, still grouped by article", () => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  const draw = (section: string) => {
    listViews.set({ [set.id]: { ...LIST_VIEW, section } });
    const html = withoutComments(render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body);
    listViews.set({});
    return html.replace(/\s+/g, " ");
  };
  const [config, doc] = [set.config.documents[0]!, set.documents[0]!];
  set.config.documents.push({ ...config, id: "rules", title: "Operating Policies" });
  set.documents.push({ ...doc, id: "rules" });
  // #6 changes the second document only, in two places.
  const moved = set.proposals.find((p) => p.id === "6")!;
  const edits = moved.edits[doc.id]!;
  const headings = doc.base.text.split("\n").flatMap((l, i) => (l.startsWith("## ") ? [i] : []));
  moved.edits = { rules: [...edits, [headings.at(-1)! + 1, headings.at(-1)! + 1, ["One more sentence."]]] };
  // A place in a document after the first is named with it.
  expect(text(rowOf(draw(""), "6"))).toContain("Operating Policies Art. ");
  const whole = draw("rules|");
  expect([...whole.matchAll(/id="proposal-row-([^"]+)"/g)].map((m) => m[1])).toEqual(["6"]);
  expect(text(whole)).toContain("narrowed to All of Operating Policies.");
  // Still grouped by article: the heading is the first article it touches there.
  expect(text(whole)).toMatch(/Operating Policies · Article [IVXL]+ · /);
});

const counts = (html: string) => Object.fromEntries(chips(html).map((c) => [c!.replace(/ \d+$/, ""), Number(/\d+$/.exec(c!)![0])]));

it("has a Held over chip only while something is held, and Awaiting, Held over and Decided add up to All", () => {
  expect(counts(list({}))["Held over"]).toBeUndefined();
  const patch: Patch = (at) => {
    hold(at("6"));
    decide(at("2"), "recommended");
  };
  const n = counts(list({}, patch));
  expect(n["Held over"]).toBe(1);
  expect(n["Awaiting decision"]! + n["Held over"]! + n["Decided"]!).toBe(n["All"]);
  const held = list({ filter: "@held" }, patch);
  expect([...held.matchAll(/id="proposal-row-([^"]+)"/g)].map((m) => m[1])).toEqual(["6"]);
});

it("says one total under Withdrawn", () => {
  const html = text(list({ filter: "withdrawn" }, (at) => (at("6").state = "withdrawn")));
  expect(html).toContain("Withdrawn only");
  expect(html).not.toContain("in all, amendments counted");
});

it("prints the whole list from the toolbar whatever is ticked, with a button of its own for the ticked ones", () => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  const html = withoutComments(render(Proposals, { props: { set, sel: { ids: ["2", "6"], blanks: {} } } }).body);
  const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]!.trim()).filter((b) => b.startsWith("Print"));
  expect(buttons).toEqual(["Print", "Print 2 selected"]);
  expect(html.match(/<article/g)!.length).toBeGreaterThan(2);
  expect(text(html)).toContain("Reading packet: every proposal in this list");
});

it('makes the plural of the document\'s own heading word, "policies" not "policys"', () => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  set.config.documents[0]!.structure = { level1: "Policy", level2: "Clause" } as never;
  const html = text(withoutComments(render(Proposals, { props: { set, sel: { ids: [], blanks: {} } } }).body));
  expect(html).toContain("All policies");
  expect(html).not.toContain("policys");
});

it("says who suggested one filed for somebody else, in its row and in print, and finds it by that name", () => {
  const filed: Patch = (at) => (at("6").origin = "Suggested by Harper Quill");
  const html = list({}, filed);
  expect(text(rowOf(html, "6"))).toContain("Suggested by Harper Quill");
  expect(text(html.slice(html.indexOf("<article")))).toContain("· Suggested by Harper Quill ·");
  expect(rowOf(list({ query: "harper quill" }, filed), "6")).not.toBe("");
  const other: Patch = (at) => (at("6").origin = "A letter from a member");
  expect(rowOf(list({}, other), "6")).not.toContain("A letter from a member");
});

it("says each other's own standing and place where this one changes several (F1-5)", () => {
  const shared: Patch = (at) => {
    const [docId, edits] = Object.entries(at("6").edits)[0]!;
    // #2 changes one of the two places #6 now changes.
    at("2").edits = { [docId]: [edits[0]!] };
    at("6").edits = { [docId]: [[0, 1, ["# A new title"]], edits[0]!].sort((a, b) => (a[0] as number) - (b[0] as number)) as never };
  };
  const row = text(rowOf(list({}, shared), "6"));
  expect(row).toMatch(/Also changed by: #2 at Art\. /);
  expect(row).not.toContain("Also on this passage");
});

const tied: Patch = (at) => {
  at("6").goesWith = ["7"];
  at("7").goesWith = ["6"];
};
const headings = (html: string) => [...html.matchAll(/<h2 class="group-head[^>]*><span class="label[^>]*>([^<]*)</g)].map((m) => m[1]);

it("says on each row what it goes with, and finds it by that number (SPEC §8)", () => {
  expect(text(rowOf(list({}, tied), "6"))).toContain("Goes with #7 (still to decide)");
  expect(text(rowOf(list({}, tied), "7"))).toContain("Goes with #6 (still to decide)");
  // The line's words are searched as the Depends on line's are: #6 and #7 name each other.
  expect(rowOf(list({ query: "#7 " }, tied), "6")).toBe("");
  const both = list({ query: "#6 and #7" }, (at) => (at("8").goesWith = ["6", "7"]));
  expect(rowOf(both, "8")).not.toBe("");
});

it("offers the Goes with filter only where something goes with something, each group under its numbers", () => {
  expect(chips(list({}))).not.toContainEqual(expect.stringMatching(/^Goes with/));
  expect(chips(list({}, tied))).toContain("Goes with 2");
  // A kept choice of it falls back where nothing goes with anything any more.
  expect(rowOf(list({ filter: "@goes" }), "1")).not.toBe("");
  const html = list({ filter: "@goes" }, tied);
  expect(headings(html)).toEqual(["#6 and #7"]);
  expect(rowOf(html, "1")).toBe("");
  // Everybody it goes with has a row under that heading, so the rows do not say it again.
  expect(text(rowOf(html, "6"))).not.toContain("Goes with");
});

it("names a withdrawn one a group holds, which has no row, on the others' line and in the heading", () => {
  const gone: Patch = (at) => {
    tied(at);
    at("7").state = "withdrawn";
  };
  const html = list({ filter: "@goes" }, gone);
  expect(headings(html)).toEqual(["#6 and #7"]);
  expect(rowOf(html, "7")).toBe("");
  expect(text(rowOf(html, "6"))).toContain("Goes with #7 (withdrawn)");
});
