/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { draftKey, effectiveText } from "../../core/edit/draft";
import { acceptSeeds, openingSeeds, type Seed } from "../../core/edit/selection";
import { splitlines } from "../../core/merge/merge";
import { session } from "../../core/session";
import type { SetSnapshot, SnapProposal, Snapshot } from "../../core/snapshot";
import { snapshot } from "../../core/state";
import Editor from "./Editor.svelte";

const OWNER = "a".repeat(64);
const record = (): Snapshot => JSON.parse(readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot;
const party = (): SetSnapshot => record().sets.find((s) => s.id === "birthday-party")!;
const of = (set: SetSnapshot, id: string): SnapProposal => set.proposals.find((p) => p.id === id)!;
const flat = (s: string) =>
  s
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const html = (props: {
  set: SetSnapshot;
  proposal?: SnapProposal;
  parent?: SnapProposal;
  open: Record<string, unknown> & { passages: Seed[] };
}): string => render(Editor, { props: { ...props, onClose: () => {} } }).body.replace(/<!--.*?-->/g, "");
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
