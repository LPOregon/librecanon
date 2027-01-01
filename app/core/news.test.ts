import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markAllNews, markListed, markNews, markRole, markSeen, newsFor, recordStart, roleNotice, updatedWords } from "./news";
import type { IdeaSummary } from "./passageIdeas";
import { markIdeaMention, markIdeasRead, readActivity, readIdeaMentions, readSetMarks, updatedSince } from "./proposalActivity";
import { session } from "./session";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import { waitingRows } from "./waiting";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  session.set({ name: "Lena", admin: false, roles: { s: "member" } });
});
afterEach(() => {
  session.set(null);
  vi.unstubAllGlobals();
});

const lena = { name: "Lena", role: "member" };
const TEXT = '---\nadopted: "12 December 2026, special members\' meeting"\n---\n# Rules\n\n## Rule 1\n\n### 1.1 Quiet\n\nQuiet at ten.\n';
const make = (id: string, number: number, over: object = {}) =>
  ({
    id,
    number,
    title: `Title ${id}`,
    author: "Dev",
    cycle: "2027",
    state: "open",
    status: "review",
    locked: false,
    revision: 1,
    statusHistory: [],
    considerationHistory: [],
    stateHistory: [],
    comments: [],
    alternatives: [],
    blanks: {},
    edits: { d: [[9, 10, [id]]] },
    ...over,
  }) as unknown as SnapProposal;
const setOf = (proposals: SnapProposal[], doc: object = {}) =>
  ({
    id: "s",
    config: {
      cycle: "2028",
      statuses: [
        { id: "review", label: "Under review", default: true },
        { id: "rec", label: "Recommended", decided: true, in_package: true, applies_to: ["proposal"] },
      ],
      documents: [{ id: "d", title: "Rules", structure: { level1: "Rule", level2: "Rule" } }],
    },
    documents: [{ id: "d", base: { sha: "one", text: TEXT }, ...doc }],
    proposals,
  }) as unknown as SetSnapshot;
const comment = (id: number, by = "Dev") => ({ id, by, createdAt: "2026-12-29T10:00:00Z", body: "Hm." });
const idea = (ideaId: string, at: string, over: object = {}) =>
  ({
    ideaId,
    title: "Why ten?",
    author: "Theo",
    at,
    resolvedAt: null,
    filed: null,
    anchor: { docId: "d", sha: "one", start: 9, end: 10 },
    ...over,
  }) as unknown as IdeaSummary;
const news = (set: SetSnapshot, ideas: IdeaSummary[] = [], owner = "me") =>
  newsFor(set, "d", lena, {
    seenOf: (n) => readActivity(owner, "s", n),
    marks: readSetMarks(owner, "s"),
    seenIdeas: readIdeaMentions(owner, "s"),
    ideas,
    suggestedOn: new Set(),
  });
const said = (...args: Parameters<typeof news>) => news(...args).map((n) => [n.line, n.what].filter(Boolean).join(" · "));

describe("what is new since the last visit", () => {
  it("is nothing on a first visit, and then counts a change to a proposal never opened here", () => {
    const before = setOf([make("K", 1, { author: "Lena" }), make("M", 2)]);
    expect(said(before)).toEqual([]);
    recordStart("me", before, lena);
    expect(said(before)).toEqual([]);
    const after = setOf([
      make("K", 1, { author: "Lena", comments: [comment(1)] }),
      make("M", 2, { revision: 2, wordingRevision: 2 }),
      make("R", 3),
    ]);
    expect(said(after)).toEqual(["#K Title K · 1 new comment", "#M Title M · wording changed", "#R Title R · new"]);
    recordStart("me", after, lena); // recorded once: it clears nothing
    expect(said(after)).toHaveLength(3);
    markAllNews("me", after, news(after));
    expect(said(after)).toEqual([]);
  });

  it("counts what others did to one's own proposal since it was filed, and not the filing", () => {
    recordStart("me", setOf([]), lena);
    const filed = make("K", 1, { author: "Lena", comments: [comment(1, "Lena")] });
    recordStart("me", setOf([filed]), lena);
    expect(said(setOf([filed]))).toEqual([]);
    expect(updatedSince(readActivity("me", "s", 1), { ...filed, comments: [...filed.comments, comment(2)] as never })).toBe(true);
    // First seen in this browser with a comment on it already.
    const other = make("L", 2, { author: "Lena", comments: [comment(3)] });
    recordStart("me", setOf([filed, other]), lena);
    expect(said(setOf([filed, other]))).toEqual(["#L Title L · 1 new comment"]);
  });

  it("tells an amendment's author once that its words were taken in", () => {
    const child = make("M.a1", 2, { author: "Lena", parentId: "M", edits: { d: [[9, 10, ["Nine."]]] } });
    const open = setOf([make("M", 1), child]);
    recordStart("me", open, lena);
    const taken = setOf([make("M", 1), { ...child, behind: { onto: "M", result: "empty" } } as SnapProposal]);
    expect(said(taken)).toEqual(["#M.a1: #M now has your wording."]);
    expect(
      newsFor(
        taken,
        "d",
        { name: "Dev", role: "member" },
        { seenOf: () => ({}), marks: { newest: 9 }, seenIdeas: {}, ideas: [], suggestedOn: new Set() },
      ),
    ).toEqual([]);
    markSeen("me", taken, taken.proposals[1]!);
    expect(said(taken)).toEqual([]);
  });

  it("tells once of an import and of a closed year, by what each browser was told", () => {
    const set = setOf([make("M", 1)]);
    recordStart("me", set, lena);
    const closed = make("M", 1, {
      state: "closed",
      stateHistory: [{ id: "9", event: "cycle-closed", by: "C", date: "2027-12-31", note: "Failed" }],
    });
    const later = setOf([closed], { base: { sha: "two", text: TEXT }, changed: true });
    expect(said(later)).toEqual([
      "The adopted text changed: 12 December 2026, special members' meeting.",
      "The 2027 cycle closed: 1 failed.",
    ]);
    expect(said(later, [], "another person or browser")).toEqual([]);
    recordStart("second", later, lena);
    expect(said(later, [], "second")).toEqual([]);
    markNews("me", later, news(later)[0]!);
    expect(said(later)).toEqual(["The 2027 cycle closed: 1 failed."]);
    markNews("me", later, news(later)[0]!);
    expect(said(later)).toEqual([]);
  });

  it("tells of a proposal an import restated only to its author: the import says so once for all", () => {
    const at = { restatedAt: "2027-12-12T00:00:00Z", revision: 2, wordingRevision: 1, wordingFrom: 2 };
    const before = setOf([make("K", 1, { author: "Lena" }), make("M", 2)]);
    recordStart("me", before, lena);
    expect(said(setOf([make("K", 1, { author: "Lena", ...at }), make("M", 2, at)]))).toEqual(["#K Title K · restated on the new text"]);
    const spoken = setOf([make("K", 1, { author: "Lena" }), make("M", 2, { ...at, comments: [comment(1)] })]);
    expect(said(spoken)).toEqual(["#M Title M · restated on the new text, 1 new comment"]);
  });

  it("starts from what stands where an older value holds only the first visit", () => {
    store.set("librecanon:activity:me:s:newest", "1");
    const set = setOf([make("M", 1), make("R", 2)], { changed: true });
    expect(said(set)).toEqual(["#R Title R · new"]);
    recordStart("me", set, lena);
    expect(readSetMarks("me", "s")).toEqual({ newest: 1, role: "member", closed: 0, texts: { d: "one" } });
    expect(said(set)).toEqual(["#R Title R · new"]);
  });

  it("lists other people's new comments on the text, each until it is opened or all are seen", () => {
    const set = setOf([]);
    const old = idea("old", "2026-12-20T10:00:00Z");
    recordStart("me", set, lena);
    expect(said(set, [old])).toEqual([]); // not read here before
    recordStart("me", set, lena, { docId: "d", list: [old] });
    const now = [
      old,
      idea("a", "2026-12-29T10:00:00Z"),
      idea("b", "2026-12-29T11:00:00Z", { anchor: { docId: "d", sha: "older", start: 9, end: 10 } }),
      idea("mine", "2026-12-29T12:00:00Z", { mine: true }),
      idea("wording", "2026-12-29T12:00:00Z", { changes: [{ docId: "d", baseSha: "one", text: "" }] }),
    ];
    expect(said(set, now)).toEqual(["New comment on Rule 1.1", "New comment on “Why ten?”"]);
    markNews("me", set, news(set, now)[0]!);
    expect(said(set, now)).toEqual(["New comment on “Why ten?”"]);
    // Seen is not answered: a comment that names the reader still waits.
    expect(readIdeaMentions("me", "s")["a"]).toBeUndefined();
    markAllNews("me", set, news(set, now));
    expect(said(set, now)).toEqual([]);
    expect(said(set, [...now, idea("c", "2026-12-30T10:00:00Z")])).toEqual(["New comment on Rule 1.1"]);
  });

  it("does not say again what waits for the reader", () => {
    const set = setOf([]);
    recordStart("me", set, lena, { docId: "d", list: [] });
    const ideas = [idea("a", "2026-12-29T10:00:00Z")];
    const chair = { name: "Chi", role: "chair" };
    const waiting = waitingRows(set, chair, { people: [], ideas, seen: { mentions: () => undefined, ideas: {} }, today: "2026-12-30" });
    expect(waiting.map((w) => w.kind)).toEqual(["comment"]);
    const read = {
      seenOf: () => ({}),
      marks: readSetMarks("me", "s"),
      seenIdeas: readIdeaMentions("me", "s"),
      ideas,
      suggestedOn: new Set<number>(),
    };
    expect(newsFor(set, "d", chair, read)).toHaveLength(1);
    expect(newsFor(set, "d", chair, { ...read, waiting })).toEqual([]);
  });
});

it("says a changed role once, and nothing on a first visit or while there is no role", () => {
  const notice = (role: string | undefined) => roleNotice(readSetMarks("me", "s"), role);
  expect(notice("member")).toBeNull();
  recordStart("me", setOf([]), lena);
  expect([notice("member"), notice(undefined)]).toEqual([null, null]);
  expect(notice("alternate")).toBe("You are an alternate now: you can comment and suggest wording.");
  recordStart("me", setOf([]), { name: "Lena", role: "alternate" }); // reading the page is not Done
  expect(notice("alternate")).not.toBeNull();
  markRole("me", "s", "alternate");
  expect(notice("alternate")).toBeNull();
});

it("counts proposals, not changes of the text", () => {
  expect([1, 2].map(updatedWords)).toEqual(["1 proposal updated", "2 proposals updated"]);
});

describe("a comment the chair was waiting for", () => {
  const chair = { name: "Lena", role: "chair" };
  const all = (ideas: IdeaSummary[]) => {
    const set = setOf([]);
    const waiting = waitingRows(set, chair, {
      people: [],
      ideas,
      seen: (id: string) => readIdeaMentions("me", "s")[id],
      today: "2026-12-30",
    } as never);
    return newsFor(set, "d", chair, {
      seenOf: (n) => readActivity("me", "s", n),
      marks: readSetMarks("me", "s"),
      seenIdeas: readIdeaMentions("me", "s"),
      ideas,
      suggestedOn: new Set(),
      waiting,
    });
  };
  it("is not news once it was answered with Done, or opened", () => {
    recordStart("me", setOf([]), chair, { docId: "d", list: [] });
    const [one, two] = [idea("one", "2026-12-30T10:00:00Z", { replyCount: 1 }), idea("two", "2026-12-30T11:00:00Z", { replyCount: 1 })];
    expect(all([one, two])).toHaveLength(2);
    markIdeaMention("me", "s", "one", "2026-12-30T10:00:00Z");
    markIdeasRead("me", "s", "d", "2026-12-30T11:00:00Z", "two");
    expect(all([one, two])).toEqual([]);
  });
});

describe("Mark all as seen on the Proposals list", () => {
  const before = setOf([make("K", 1), make("M", 2), make("R", 3)]);
  const after = setOf([
    make("K", 1, { revision: 2, wordingRevision: 2 }),
    make("M", 2, { comments: [comment(1)] }),
    make("R", 3, { status: "rec" }),
  ]);
  const updated = () => after.proposals.filter((p) => updatedSince(readActivity("me", "s", p.number), p)).map((p) => p.id);

  it("counts the rows that lost their mark, and empties Since your last visit of them", () => {
    recordStart("me", before, lena);
    expect(updated()).toEqual(["K", "M", "R"]);
    expect(markListed("me", after, after.proposals)).toBe(3);
    expect(updated()).toEqual([]);
    expect(said(after)).toEqual([]);
    expect(markListed("me", after, after.proposals)).toBe(3); // another tab had marked them: no failure to report
  });

  it("marks only the rows given", () => {
    recordStart("me", before, lena);
    expect(markListed("me", after, [after.proposals[1]!])).toBe(1);
    expect(updated()).toEqual(["K", "R"]);
  });

  it("marks what was seen, so a later change still counts", () => {
    recordStart("me", before, lena);
    markListed("me", after, after.proposals);
    const later = setOf([make("K", 1, { revision: 3, wordingRevision: 3 }), after.proposals[1]!, after.proposals[2]!]);
    expect(updatedSince(readActivity("me", "s", 1), later.proposals[0]!)).toBe(true);
  });

  it("claims nothing where the browser cannot keep it", () => {
    recordStart("me", before, lena);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    });
    expect(markListed("me", after, after.proposals)).toBe(0);
    expect(updated()).toEqual(["K", "M", "R"]);
  });
});
