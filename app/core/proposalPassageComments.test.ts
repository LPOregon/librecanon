import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { splitlines } from "./merge/merge";
import type { IdeaSummary } from "./passageIdeas";
import { passageCommentLines, readPassageComments } from "./proposalPassageComments";
import { session } from "./session";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const data = readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8");
const fixture = (): { set: SetSnapshot; p: SnapProposal } => {
  const set = (JSON.parse(data) as { sets: SetSnapshot[] }).sets.find((s) => s.id === "birthday-party")!;
  return { set, p: set.proposals.find((q) => q.id === "4.2")! };
};

/** A comment on the first line `p` changes, with nothing else to say for itself. */
const comment = (set: SetSnapshot, p: SnapProposal, extra: Partial<IdeaSummary> = {}): IdeaSummary => {
  const [docId, edits] = Object.entries(p.edits).find(([, e]) => e.length)!;
  const doc = set.documents.find((d) => d.id === docId)!;
  const lines = splitlines(doc.base.text);
  let line = edits[0]![0];
  while (!lines[line]?.trim() || lines[line]!.startsWith("#")) line++;
  return {
    ideaId: crypto.randomUUID(),
    anchor: { docId, sha: doc.base.sha, start: line, end: line + 1 },
    title: "Proxies",
    author: "Tobias Marsh",
    at: "2026-12-01T00:00:00.000Z",
    resolvedAt: null,
    filed: null,
    ...extra,
  };
};
const listOf = (ideas: IdeaSummary[]) => ({ [ideas[0]!.anchor.docId]: { dataVersion: 1, ideas } });

afterEach(() => {
  vi.unstubAllGlobals();
  session.set(null);
});

it("counts the open comments on a passage the proposal changes, and links to the first of them", () => {
  const { set, p } = fixture();
  const one = comment(set, p);
  const [line] = passageCommentLines(set, p, listOf([one]));
  expect(line!.words).toMatch(/^1 comment on Art\. .+, the passage this changes$/);
  expect(line).toMatchObject({ doc: one.anchor.docId, line: one.anchor.start });
  expect(passageCommentLines(set, p, listOf([one, comment(set, p)]))[0]!.words).toMatch(/^2 comments on /);
});

it("counts no comment that is resolved, filed, suggested wording, elsewhere, or on a passage that has left the text", () => {
  const { set, p } = fixture();
  const one = comment(set, p);
  const changes = [{ docId: one.anchor.docId, baseSha: one.anchor.sha, text: "x" }];
  for (const extra of [
    { resolvedAt: "2026-12-02T00:00:00.000Z" },
    { filed: { id: "Z", number: 99 } },
    { changes },
    { worded: true as const },
    { anchor: { ...one.anchor, start: 0, end: 1 } },
    { anchor: { ...one.anchor, sha: "an-earlier-text" } },
  ])
    expect(passageCommentLines(set, p, listOf([comment(set, p, extra)])), JSON.stringify(extra)).toEqual([]);
});

it("says nothing under a proposal that is no longer open", () => {
  const { set, p } = fixture();
  expect(passageCommentLines(set, { ...p, state: "withdrawn" }, listOf([comment(set, p)]))).toEqual([]);
});

// SPEC §20: comments on adopted text are the committee's alone, so is how many there are.
const answer = (ideas: IdeaSummary[]) =>
  vi.fn(async () => new Response(JSON.stringify({ dataVersion: 1, ideas }), { headers: { "content-type": "application/json" } }));

it.each([
  ["signed out", null],
  ["an admin with no role in the set", { name: "Admin", admin: true, roles: {} }],
  ["a member of another set", { name: "Other", admin: false, roles: { elsewhere: "chair" as const } }],
])("asks for nothing and says nothing to %s", async (_, who) => {
  const { set, p } = fixture();
  const fetch = answer([comment(set, p)]);
  vi.stubGlobal("fetch", fetch);
  session.set(who);
  expect(await readPassageComments(set, p, () => true)).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it("reads the committee's comments for someone with a role in the set", async () => {
  const { set, p } = fixture();
  const fetch = answer([comment(set, p)]);
  vi.stubGlobal("fetch", fetch);
  session.set({ name: "Member", admin: false, roles: { "birthday-party": "nonvoting" } });
  expect(await readPassageComments(set, p, () => true)).toHaveLength(1);
  expect(fetch).toHaveBeenCalledWith(
    expect.stringMatching(/^\/api\/passage-ideas\?set=birthday-party&doc=[a-z-]+&brief=1$/),
    expect.anything(),
  );
});
