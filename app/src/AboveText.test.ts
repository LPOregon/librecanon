/// <reference path="./vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { recordStart } from "../core/news";
import type { PrivateActivity } from "../core/passageClient";
import type { IdeaSummary } from "../core/passageIdeas";
import type { SetSnapshot, Snapshot, SnapProposal } from "../core/snapshot";
import AboveText from "./AboveText.svelte";
import { withoutComments, withoutTags } from "../test/html";

const data = readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8");
const OWNER = "a".repeat(64);
const DOC = "bylaws";
const record = () => (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
const by = (set: SetSnapshot, id: string) => set.proposals.find((p) => p.id === id)!;
const none = () => {};

beforeEach(() => {
  const held = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return held.size;
    },
    key: (i: number) => [...held.keys()][i] ?? null,
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => void held.set(k, v),
    removeItem: (k: string) => void held.delete(k),
  });
});

function lists(
  set: SetSnapshot,
  who: { name: string; role: string },
  over: { ideas?: IdeaSummary[]; activity?: Partial<PrivateActivity> } = {},
) {
  const html = withoutComments(
    render(AboveText, {
      props: {
        set,
        who,
        ideas: over.ideas ?? [],
        activity: { byNumber: new Map(), ownComments: new Set<number>(), ...over.activity },
        unchecked: false,
        ideasRead: true,
        owner: OWNER,
        reach: () => false,
        onUpdate: none,
        busy: false,
        docId: DOC,
      },
    }).body,
  );
  const items = (name: string) =>
    [...(html.split(`aria-label="${name}"`)[1]?.split("</ul>")[0] ?? "").matchAll(/<li[^>]*>([^]*?)<\/li>/g)].map((m) =>
      withoutTags(m[1]!, " ").replace(/\s+/g, " ").trim(),
    );
  return { waiting: items("Waiting for you"), news: items("Since your last visit"), html };
}
const remark = (over: Partial<IdeaSummary> = {}) =>
  ({
    ideaId: "82468298-f890-4fd7-9b51-52c97dab8abc",
    title: "Could a member file this for me?",
    author: "Sam",
    anchor: { docId: DOC, sha: "0".repeat(64), start: 3, end: 4 },
    at: "2026-12-30T10:00:00Z",
    resolvedAt: null,
    filed: null,
    replyCount: 0,
    ...over,
  }) as unknown as IdeaSummary;

it("offers Update beside one's own proposal on an earlier text", () => {
  const set = record();
  const p = by(set, "7");
  p.behind = { onto: "adopted", result: "rebased" } as SnapProposal["behind"];
  const { waiting, html } = lists(set, { name: p.author, role: "member" });
  expect(waiting).toEqual(["#7 is on an earlier text Update", "#4.3 conflicts with your #4.2"]);
  expect(html).toContain('aria-label="Update #7 to the current text"');
  expect(lists(set, { name: "Somebody else", role: "member" }).html).not.toContain("Waiting for you");
});

it("shows a chair the proposals without an author and the comments nobody answered, and a member neither", () => {
  const set = record();
  const over = { ideas: [remark()], activity: { authorless: new Set([by(set, "7").number]) } };
  const { waiting } = lists(set, { name: "Chris", role: "chair" }, over);
  expect(waiting).toEqual(["#7 has no author on the committee", expect.stringMatching(/^Sam commented on .* Done$/)]);
  const other = lists(set, { name: "Lena", role: "member" }, over);
  expect(other.html).not.toContain("Waiting for you");
  expect(other.html).toContain("data-nothing-waiting");
});

it("folds more than three held-over items come due into one line that leads to the next meeting's list", () => {
  const set = record();
  for (const p of set.proposals.slice(0, 5))
    p.stateHistory = [
      { id: "900", event: "held-over", to: "2020-01-05", by: "C", date: "2020-01-01" },
    ] as unknown as SnapProposal["stateHistory"];
  const { waiting, html } = lists(set, { name: "Chris", role: "chair" });
  expect(waiting).toEqual(["5 held-over items are due"]);
  expect(html).toContain('href="#/birthday-party"');
});

it("says what happened to each proposal since the first visit, those never opened included, and lists a new comment on the text", () => {
  const set = record();
  const who = { name: "Lena", role: "member" };
  recordStart(OWNER, set, who, { docId: DOC, list: [] });
  expect(lists(set, who).news).toEqual([]);
  const later = record();
  by(later, "7").comments.push({ id: 900, by: "Dev", createdAt: "2027-01-02T00:00:00Z", body: "Why?" });
  const { news } = lists(later, who, { ideas: [remark()] });
  expect(news[0]).toMatch(/^#7 .+ · 1 new comment$/);
  expect(news[1]).toMatch(/^New comment on /);
  expect(news.at(-1)).toBe("Mark all as seen");
});

it("sends the chair to a proposal's Report explanation for text that waits", () => {
  const set = record();
  set.config.template = [{ heading: "Why", role: "rationale", required: false }];
  const status = set.config.statuses.find((s) => s.in_package)!.id;
  const p = by(set, "7");
  Object.assign(p, { status, locked: true, statusHistory: [{ id: "1", status, by: "Chris", date: "2026-12-01" }] });
  // As the Worker tells the chair alone.
  const activity = { reportText: [{ proposal: "7", decision: 1 }] } as Partial<PrivateActivity>;
  const { waiting, html } = lists(set, { name: "Chris", role: "chair" }, { activity });
  expect(waiting).toContain("Report text for #7 is waiting for you");
  expect(html).toContain('href="#/birthday-party/p/7?activity=explanation"');
  expect(lists(set, { name: "Chris", role: "member" }, { activity }).html).not.toContain("Report text for #7");
});

it("tells the writer of declined report text, with its explanation a click away and Done", () => {
  const set = record();
  set.config.template = [{ heading: "Why", role: "rationale", required: false }];
  const status = set.config.statuses.find((s) => s.in_package)!.id;
  Object.assign(by(set, "7"), { status, locked: true, statusHistory: [{ id: "1", status, by: "Chris", date: "2026-12-01" }] });
  const activity = { reportTextDeclined: [{ proposal: "7", decision: 1, id: 3 }] } as Partial<PrivateActivity>;
  const { waiting, html } = lists(set, { name: "Somebody", role: "alternate" }, { activity });
  expect(waiting).toContain("Your report text for #7 was declined Done");
  expect(html).toContain('href="#/birthday-party/p/7?activity=explanation"');
});
