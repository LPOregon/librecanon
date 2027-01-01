/// <reference path="./vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { session } from "../core/session";
import type { SetSnapshot, Snapshot, SnapProposal } from "../core/snapshot";
import { snapshot } from "../core/state";
import ProposalNote from "./ProposalNote.svelte";
import { withoutComments, withoutTags } from "../test/html";

const data = readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8");
const none = () => {};
beforeEach(() =>
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} }),
);
afterEach(() => {
  session.set(null);
  snapshot.set(null);
  vi.unstubAllGlobals();
});

type Note = {
  id: string;
  open?: boolean;
  ownComments?: ReadonlySet<number>;
  visibility?: Snapshot["visibility"];
  onChange?: () => void;
  suggestOnly?: boolean;
  setId?: string;
  competes?: string[];
};
function note(
  patch: (by: (id: string) => SnapProposal, set: SetSnapshot) => void,
  { id, open = false, ownComments, visibility, onChange, suggestOnly, setId = "birthday-party", competes = [] }: Note,
) {
  const snap = JSON.parse(data) as Snapshot;
  if (visibility) snap.visibility = visibility;
  const set = snap.sets.find((s) => s.id === setId)!;
  patch((x) => set.proposals.find((p) => p.id === x)!, set);
  snapshot.set(snap);
  const p = set.proposals.find((x) => x.id === id)!;
  const html = withoutComments(
    render(ProposalNote, {
      props: {
        set,
        p,
        role: "member",
        docId: "bylaws",
        open,
        hidden: false,
        competes,
        onToggle: none,
        onHide: none,
        barred: false,
        waits: () => "",
        owner: undefined,
        writing: false,
        quiet: false,
        updated: false,
        suggested: [],
        ownComments,
        onSuggestions: none,
        onWrite: none,
        toast: none,
        ...(onChange && { onChange }),
        ...(suggestOnly && { suggestOnly }),
      },
    }).body,
  );
  return { html, words: withoutTags(html, " ").replace(/\s+/g, " ") };
}
const amends = (p: SnapProposal, parent: string, title: string) =>
  Object.assign(p, { parentId: parent, status: "pending", title, edits: { bylaws: [[242, 242, [`${title}.`]]] } });

it("names a single amendment to decide by its title, and counts several", () => {
  const one = note((by) => amends(by("7"), "2", "“sixty” to “forty-five”"), { id: "2" });
  expect(one.words).toContain("#7: “sixty” to “forty-five”");
  const two = note(
    (by) => {
      amends(by("7"), "2", "One");
      amends(by("9"), "2", "Two");
    },
    { id: "2" },
  );
  expect(two.words).toContain("2 amendments to decide");
});

it("says who else changes the same section, with a link that reads them together", () => {
  const same = (by: (id: string) => SnapProposal, set: SetSnapshot) => {
    set.proposals = [by("1"), by("2")];
    const lines = set.documents[0]!.base.text.split("\n");
    const at = lines.indexOf("### Sec. 2. Registered Members") - 2;
    set.proposals[0]!.edits = { bylaws: [[at, at + 1, [`${lines[at]} And more.`]]] };
    set.proposals[1]!.edits = { bylaws: [[at + 1, at + 1, ["Another sentence."]]] };
  };
  const { html, words } = note(same, { id: "1", open: true });
  expect(words).toMatch(/#2 also changes this section\. See them combined/);
  expect(html).toMatch(/href="#\/birthday-party\/combine\?sel=1,2(&amp;|&)glance=1"/);
  expect(note(same, { id: "1" }).words).not.toContain("also changes this section");
});

it("draws a blank in a comment's quote by its label, and offers Withdraw only on the reader's own comment", () => {
  session.set({ name: "Lena", admin: false, roles: { "birthday-party": "member" } });
  const said = (by: (id: string) => SnapProposal) => {
    const p = by("1");
    p.blanks = { nights: { label: "Number of nights", options: [] } } as unknown as SnapProposal["blanks"];
    p.comments = [
      { id: 1, by: "Anonymous", createdAt: "2026-12-01T00:00:00Z", quote: "[[nights]] nights in any month", body: "How many?" },
      { id: 2, by: "Anonymous", createdAt: "2026-12-02T00:00:00Z", body: "Three." },
    ];
  };
  const { words } = note(said, { id: "1", open: true, ownComments: new Set([2]), visibility: "redacted" });
  expect(words).toContain("[Number of nights] nights in any month");
  expect(words).not.toContain("[[");
  expect(words.match(/Withdraw comment/g)).toHaveLength(1);
  expect(note(said, { id: "1", open: true, visibility: "redacted" }).words).not.toContain("Withdraw comment");
});

it("names a note's second button for what typing will do, and its Hide for what it hides", () => {
  session.set({ name: "Sam", admin: false, roles: { "birthday-party": "member" }, activityOwner: "a".repeat(64) });
  const author = note(() => {}, { id: "7", open: true, onChange: none });
  expect(author.words).toContain("Change the wording");
  expect(author.words).toContain("Hide in the text");
  const other = note(() => {}, { id: "7", open: true, onChange: none, suggestOnly: true });
  expect(other.words).toContain("Suggest wording");
  expect(other.words).not.toContain("Change the wording");
});

it("names where each other proposal meets it, and its places in the other document, when it changes several", () => {
  const { words, html } = note(() => {}, { setId: "lp-national", id: "4", open: true });
  expect(words).toMatch(/Also changed by: #8 at Art\.\s15\s§1, Rule\s8\s§2\. See them combined/);
  expect(words).toMatch(/Also changes Convention Special Rules of Order .+\./);
  expect(html).toContain('href="#/lp-national/text/special-rules?note=4"');
});

it("says Conflicts with, naming the place where there are several", () => {
  const one = note(() => {}, { id: "5", open: true, competes: ["5-alt"] });
  expect(one.words).toContain("Conflicts with #5-alt : both change the same place in the text.");
  const several = note(() => {}, { setId: "lp-national", id: "4", open: true, competes: ["8"] });
  expect(several.words).toMatch(/Conflicts with #8 .*at /);
  expect(several.words).not.toContain("change the same place");
});

it("says who suggested it beside the author, and no other origin", () => {
  const head = (origin: string) => note((by) => (by("7").origin = origin), { id: "7" }).words;
  expect(head("Suggested by Jon Bell")).toMatch(/Wren Ashby\s· Suggested by Jon Bell/);
  expect(head("Carried forward from #2 (2026), not decided")).not.toContain("Carried forward");
});

it("says in the open note what the proposal goes with (SPEC §5)", () => {
  expect(note((by) => (by("2").goesWith = ["6"]), { id: "2", open: true }).words).toContain("Goes with #6 (still to decide)");
});
