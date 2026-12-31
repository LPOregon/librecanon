/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { draftKey, effectiveText } from "../../core/edit/draft";
import { acceptSeeds, changedSeeds, openingSeeds, type Seed } from "../../core/edit/selection";
import { wordChanges } from "../../core/edit/changes";
import { wordingOf } from "../../core/edit/split";
import { splitlines } from "../../core/merge/merge";
import { session } from "../../core/session";
import type { SetSnapshot, SnapProposal, Snapshot } from "../../core/snapshot";
import { snapshot } from "../../core/state";
import Editor from "./Editor.svelte";
import { withoutComments, withoutTags } from "../../test/html";

const OWNER = "a".repeat(64);
const record = (): Snapshot => JSON.parse(readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot;
const party = (): SetSnapshot => record().sets.find((s) => s.id === "birthday-party")!;
const of = (set: SetSnapshot, id: string): SnapProposal => set.proposals.find((p) => p.id === id)!;
const flat = (s: string) => withoutTags(s, " ").replace(/\s+/g, " ").trim();
const html = (props: {
  set: SetSnapshot;
  proposal?: SnapProposal;
  parent?: SnapProposal;
  open: Record<string, unknown> & { passages: Seed[] };
}): string => withoutComments(render(Editor, { props: { ...props, onClose: () => {} } }).body);
/** The struck and added words of one part of the page. */
const marked = (part: string) => [...part.matchAll(/<(ins|del)\b[^>]*>(.*?)<\/\1>/gs)].map((m) => flat(m[2]!)).join(" ");
const stored = (entries: Record<string, unknown>) => {
  const data = Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]));
  vi.stubGlobal("localStorage", { getItem: (k: string) => data[k] ?? null, setItem: () => {}, removeItem: () => {}, ...data });
};
const signIn = (role: string) => session.set({ name: "Wren Ashby", admin: false, roles: { "birthday-party": role }, activityOwner: OWNER });

beforeEach(() => stored({}));
afterEach(() => {
  session.set(null);
  snapshot.set(null);
  vi.unstubAllGlobals();
});

it("an edit opens on whole paragraphs, draws the proposal's change, and asks for the reason before offering other proposals", () => {
  const set = party();
  const proposal = of(set, "4.2");
  proposal.body = [];
  signIn("member");
  const page = html({ set, proposal, open: { passages: openingSeeds(set, proposal, ["bylaws"]) } });
  expect(flat(page)).toContain("Nothing changed in this edit yet.");
  expect(flat(page)).not.toContain("You can propose now");
  expect(flat(page)).toMatch(/Add “Why\?” before the report is published\./);
  expect(marked(page.slice(page.indexOf('aria-label="Preview of this proposal"')))).not.toBe("");
  expect(page.indexOf("-section-0")).toBeLessThan(page.indexOf("editor-sources"));
});

it("keeps a reason typed alone, and gives it back with the wording as it was", () => {
  const set = party();
  const proposal = of(set, "4.2");
  const passages = openingSeeds(set, proposal, ["bylaws"]);
  const { start, end } = passages[0]!;
  const key = draftKey({
    owner: OWNER,
    set: set.id,
    doc: "bylaws",
    target: `4.2-r${proposal.wordingFrom ?? proposal.revision}`,
    mode: "edit",
    start,
    end,
    baseSha: set.documents[0]!.base.sha,
  });
  const lines = splitlines(effectiveText(set, proposal, "bylaws")).slice(start, end);
  stored({
    [key]: {
      text: lines.join(" "),
      span: [start, end],
      body: [{ heading: set.config.template[0]!.heading, text: "A reason typed alone." }],
    },
  });
  signIn("member");
  expect(html({ set, proposal, open: { passages } })).toContain("A reason typed alone.");
});

it("opens again on the text as it reads now with the words, title and reason typed before", () => {
  const set = party();
  const proposal = of(set, "4.2");
  const seed: Seed = openingSeeds(set, proposal, ["bylaws"])[0]!;
  signIn("member");
  const draft = {
    heading: "",
    text: "My own words here.",
    span: [seed.start, seed.end] as [number, number],
    filed: [],
    title: "My title",
    body: [{ heading: set.config.template[0]!.heading, text: "My reason." }],
  };
  const carried = {
    drafts: new Map([[seed, draft]]),
    included: new Map(),
    clash: new Set([seed]),
    blanks: [],
    competing: "",
    known: new Set<string>(),
    sentKeys: new Set<string>(),
    dependsOver: null,
  };
  const page = html({ set, proposal, open: { passages: [seed], carried } });
  for (const words of ["My own words here.", "My title", "My reason.", "Your words are in the box: compare them before you save."])
    expect(page).toContain(words);
});

it("draws an amendment being accepted as its own change, and names the button for it", () => {
  const set = party();
  const parent = of(set, "4.2");
  const lines = splitlines(effectiveText(set, parent, "bylaws"));
  const seed = openingSeeds(set, parent, ["bylaws"])[0]!;
  const at = lines.findIndex((l, i) => i > seed.start + 40 && /^[A-Z][^#]*\.$/.test(l));
  // Its edits are against the adopted text, its parent's included, as the snapshot carries them.
  const shift = parent.edits["bylaws"]!.reduce((n, [s, t, added]) => (s < at ? n + added.length - (t - s) : n), 0);
  const child: SnapProposal = {
    ...structuredClone(parent),
    id: "4.2.a1",
    number: 999,
    parentId: "4.2",
    depth: 1,
    title: "Of its own",
    edits: {
      bylaws: [...parent.edits["bylaws"]!, [at - shift, at - shift + 1, ["Porcupines are welcome."]] as [number, number, string[]]].sort(
        (a, b) => a[0] - b[0],
      ),
    },
  };
  set.proposals.push(child);
  signIn("member");
  const page = html({
    set,
    proposal: parent,
    open: { passages: acceptSeeds(set, parent, child), sources: { ids: ["4.2.a1"], blanks: {} } },
  });
  const cards = [...page.matchAll(/<summary>Selected changes<\/summary>(.*?)<\/details>/gs)].map((m) => marked(m[1]!));
  expect(cards).toHaveLength(1);
  expect(cards[0]).toContain("Porcupines are welcome.");
  expect(flat(page)).toContain("Accept #4.2.a1 into #4.2");
  expect(page).not.toContain("Save edit");
});

it("names each of several changes in its folds, and leaves a single one plain", () => {
  const set = party();
  const proposal = of(set, "4.2");
  const [one] = openingSeeds(set, proposal, ["bylaws"]);
  signIn("member");
  const lines = splitlines(effectiveText(set, proposal, "bylaws"));
  const other = lines.findIndex((l, i) => i > one!.end + 30 && /^[A-Z][^#]*\.$/.test(l));
  expect(flat(html({ set, proposal, open: { passages: [one!, { docId: "bylaws", start: other, end: other + 1 }] } }))).toContain(
    "Change 1: compare with adopted wording",
  );
  expect(flat(html({ set, proposal, open: { passages: [one!] } }))).toContain("Compare with adopted wording");
});

const amending = (set: SetSnapshot, parent: SnapProposal, passages = changedSeeds(set, parent, "bylaws"), extra = {}) =>
  html({ set, parent, open: { passages, ...extra } });

it("in Amend, a box the parent changed is left as it is or given the adopted words, never removed", () => {
  const set = party();
  const parent = of(set, "1b");
  signIn("member");
  const page = flat(amending(set, parent));
  expect(page.match(/Leave #1b’s change as it is/g)).toHaveLength(2);
  expect(page.match(/Put the adopted words back/g)).toHaveLength(2);
  expect(page).not.toContain("Remove this change");
  // Nothing to leave in a box that is the only one.
  const alone = flat(amending(set, parent, changedSeeds(set, parent, "bylaws").slice(0, 1)));
  expect(alone).not.toContain("Leave #1b’s change");
  expect(alone).toContain("Put the adopted words back");
});

it("in Amend, a box typed in, or one the parent leaves as adopted, is the amendment's own to remove", () => {
  const set = party();
  const parent = of(set, "1b");
  const [one, two] = changedSeeds(set, parent, "bylaws") as [Seed, Seed];
  const lines = splitlines(effectiveText(set, parent, "bylaws"));
  const other = lines.findIndex((l, i) => i > two.end + 20 && /^[A-Z][^#]*\.$/.test(l));
  signIn("member");
  const added = flat(amending(set, parent, [one, two, { docId: "bylaws", start: other, end: other + 1 }]));
  expect(added.match(/Remove this change/g)).toHaveLength(1);
  expect(added.match(/Leave #1b’s change as it is/g)).toHaveLength(2);
  const carried = {
    drafts: new Map([[one, { heading: "", text: "Words of my own.", span: [one.start, one.end], filed: [] }]]),
    included: new Map(),
    clash: new Set(),
    blanks: [],
    competing: "",
    known: new Set<string>(),
    sentKeys: new Set<string>(),
  };
  const typed = flat(amending(set, parent, [one, two], { carried }));
  expect(typed.match(/Remove this change/g)).toHaveLength(1);
  expect(typed.match(/Leave #1b’s change as it is/g)).toHaveLength(1);
  expect(typed.match(/Put the adopted words back/g)).toHaveLength(1);
});

it("offers the adopted words where the parent struck lines or added new ones", () => {
  const set = party();
  signIn("member");
  for (const id of ["5", "9"]) {
    const page = amending(set, of(set, id));
    expect(flat(page), id).toContain("Put the adopted words back");
  }
  expect(amending(set, of(set, "9"))).toContain("The adopted text has nothing here");
});

it("an edit offers neither of the amendment's two buttons", () => {
  const set = party();
  const proposal = of(set, "1b");
  signIn("member");
  const page = flat(html({ set, proposal, open: { passages: openingSeeds(set, proposal, ["bylaws"]) } }));
  expect(page).toContain("Remove this change");
  expect(page).not.toContain("Put the adopted words back");
});

it("an amendment asks for the title and the reason before offering other proposals", () => {
  const set = party();
  signIn("member");
  const page = amending(set, of(set, "4.2"));
  expect(page.indexOf("-title-input")).toBeGreaterThan(-1);
  expect(page.indexOf("-section-0")).toBeGreaterThan(page.indexOf("-title-input"));
  expect(page.indexOf("-section-0")).toBeLessThan(page.indexOf("editor-sources"));
});

/** An amendment to #1b that rewrites one of its sentences again and one line #1b leaves alone; its edits carry #1b's. */
const nested = (set: SetSnapshot) => {
  const parent = of(set, "1b");
  const lines = splitlines(set.documents[0]!.base.text);
  const [one, two] = parent.edits["bylaws"]! as [[number, number, string[]], [number, number, string[]]];
  const other = lines.findIndex((l, i) => i > two[1] + 20 && /^[A-Z][^#]*\.$/.test(l));
  const child: SnapProposal = {
    ...structuredClone(parent),
    id: "1b.a1",
    number: 998,
    parentId: "1b",
    depth: 1,
    edits: { bylaws: [one, [two[0], two[1], ["A quorum is nine members."]], [other, other + 1, ["Porcupines are welcome."]]] },
  };
  set.proposals.push(child);
  return child;
};

it("amending an amendment, names whose change each box holds", () => {
  const set = party();
  const child = nested(set);
  signIn("member");
  const page = flat(amending(set, child));
  // Its parent's alone, both of theirs, and its own alone.
  expect(page.match(/Leave #1b’s change as it is/g)).toHaveLength(1);
  expect(page.match(/Leave the changes of #1b and #1b\.a1 as they are/g)).toHaveLength(1);
  expect(page.match(/Leave #1b\.a1’s change as it is/g)).toHaveLength(1);
});

const carrying = (drafts: Map<Seed, unknown>, more: Record<string, unknown> = {}) => ({
  drafts,
  included: new Map(),
  clash: new Set(),
  blanks: [],
  competing: "",
  known: new Set<string>(),
  sentKeys: new Set<string>(),
  dependsOver: null,
  ...more,
});

it("in Amend, a box with every change unticked, or with a piece filed, is still the person's", () => {
  const set = party();
  const parent = of(set, "1b");
  const [one, two] = changedSeeds(set, parent, "bylaws") as [Seed, Seed];
  const current = wordingOf(splitlines(effectiveText(set, parent, "bylaws")), one.start, one.end);
  signIn("member");
  const draft = { heading: "", text: "Words of my own.", span: [one.start, one.end], filed: [] };
  const unticked = Object.fromEntries(wordChanges(current, draft.text).map((c) => [c.key, false]));
  const none = carrying(new Map([[one, draft]]), { included: new Map([[one, unticked]]) });
  const filed = carrying(new Map([[one, { ...draft, text: current, filed: [{ before: "a", after: "b", n: 0, id: "A" }] }]]));
  for (const carried of [none, filed]) {
    const page = flat(amending(set, parent, [one, two], { carried }));
    expect(page.match(/Put the adopted words back/g)).toHaveLength(1);
    expect(page.match(/Leave #1b’s change as it is/g)).toHaveLength(1);
    expect(page.match(/Remove this change/g)).toHaveLength(1);
  }
});

/** 4.2 with a Depends on line, and its author's stored draft of the edit. */
const dependsDraft = (now: string, draft: Record<string, unknown>) => {
  const set = party();
  const proposal = { ...of(set, "4.2"), condition: now };
  set.proposals = set.proposals.map((p) => (p.id === "4.2" ? proposal : p));
  const passages = openingSeeds(set, proposal, ["bylaws"]);
  const { start, end } = passages[0]!;
  const key = draftKey({
    owner: OWNER,
    set: set.id,
    doc: "bylaws",
    target: `4.2-r${proposal.wordingFrom ?? proposal.revision}`,
    mode: "edit",
    start,
    end,
    baseSha: set.documents[0]!.base.sha,
  });
  const text = splitlines(effectiveText(set, proposal, "bylaws"))
    .slice(start, end)
    .join(" ");
  stored({ [key]: { text, span: [start, end], title: proposal.title, autoTitle: true, ...draft } });
  signIn("member");
  const page = html({ set, proposal, open: { passages } });
  return { box: /<textarea[^>]*-depends"[^>]*>([^<]*)<\/textarea>/.exec(page)?.[1], page: flat(page) };
};

it("shows the record's Depends on line where none was typed, and keeps a typed one, saying the record's moved", () => {
  expect(dependsDraft("The chair's line", {}).box).toBe("The chair's line");
  // Stored as the record reads: nothing of the person's.
  expect(dependsDraft("Old line", { condition: "Old line" }).page).not.toContain("Saving puts yours in its place");
  const moved = dependsDraft("The chair's line", { condition: "Mine", dependsWas: "Old line" });
  expect(moved.box).toBe("Mine");
  expect(moved.page).toContain("The Depends on line now reads “The chair's line”. Saving puts yours in its place.");
  const still = dependsDraft("Old line", { condition: "Mine", dependsWas: "Old line" });
  expect(still.box).toBe("Mine");
  expect(still.page).not.toContain("Saving puts yours in its place");
});
