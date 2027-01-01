import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  agreedBy,
  agreedLast,
  amendable,
  misfitWords,
  outdatedBy,
  recordAbove,
  recordLines,
  reopenedWhy,
  stepOf,
  voteOpening,
  voteReopened,
} from "./chairStep";
import { effectiveText } from "./edit/draft";
import { openAmendments } from "./proposalView";
import { splitlines } from "./merge/merge";
import type { SetSnapshot, Snapshot, SnapProposal, StatusEntry } from "./snapshot";

const base = (JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot).sets.find(
  (s) => s.id === "birthday-party",
)!;

/** The fixture has no amendments, so these stand in for them. */
const amends: Record<string, string> = { "1a": "1", "1b": "1", "1c": "1", "3a": "3" };

/** A copy of the fixture set with the named proposals patched. */
const patched = (patches: Record<string, Partial<SnapProposal>> = {}): SetSnapshot => ({
  ...base,
  proposals: base.proposals.map((p) => ({ ...p, ...(amends[p.id] && { parentId: amends[p.id] }), ...patches[p.id] })),
});
const of = (set: SetSnapshot, id: string) => set.proposals.find((p) => p.id === id)!;
const step = (patches: Record<string, Partial<SnapProposal>>, id: string, role: string | undefined = "chair") => {
  const set = patched(patches);
  return stepOf(set, of(set, id), role);
};
const lines = (patch: Partial<SnapProposal>, id = "3") => {
  const set = patched({ [id]: patch });
  return recordLines(set, of(set, id));
};
const entry = (id: string, status: string, over: Partial<StatusEntry> = {}): StatusEntry => ({
  id,
  status,
  date: "2026-12-20",
  by: "Secretname",
  ...over,
});
const decided = (status: string, over: Partial<StatusEntry> = {}): Partial<SnapProposal> => ({
  locked: true,
  status,
  statusHistory: [entry("10", status, over)],
});
const correction = (id: string, yes: number, no: number) => ({
  id,
  tally: { yes, no, abstain: 0 },
  reason: "miscopied",
  source: "minutes",
  by: "Secretname",
  date: "2026-12-22",
  recordedAt: "2026-12-22T00:00:00Z",
});
/** #3's amendment #3a out of the way, so #3 itself can be voted on. */
const rejected3a = { "3a": decided("rejected") };

test("nothing for a proposal that is not open, or for someone who may not record", () => {
  expect(step({ "2": { state: "withdrawn" } }, "2")).toEqual({ kind: "none" });
  expect(step({}, "2", "member")).toEqual({ kind: "none" });
  expect(stepOf(base, of(base, "2"), undefined)).toEqual({ kind: "none" });
});

test("a standing decision is the chair's to reopen; without one there is nothing", () => {
  expect(step({ "2": decided("recommended") }, "2")).toMatchObject({ kind: "decided", count: null, fold: false });
  expect(step({ "2": decided("recommended") }, "2", "member")).toEqual({ kind: "none" });
  expect(step({ "2": { locked: true, status: "recommended", statusHistory: [] } }, "2")).toEqual({ kind: "none" });
});

test("open amendments below come first: fold before decide", () => {
  expect(openAmendments(patched(), of(patched(), "1")).map((p) => p.id)).toEqual(["1a", "1b", "1c"]);
  expect(step({}, "1")).toMatchObject({ kind: "first", why: "decide", child: { id: "1a" } });
  expect(step({ "1b": decided("adopted") }, "1")).toMatchObject({ kind: "first", why: "fold", child: { id: "1b" } });
});

test("a held-over or rejected amendment does not block its parent", () => {
  const held = { stateHistory: [{ id: "1", event: "held-over" as const, by: "x", date: "2026-12-20", to: "2099-01-03" }] };
  expect(step({ "3a": held }, "3")).toMatchObject({ kind: "closed" });
  expect(step(rejected3a, "3")).toEqual({ kind: "closed", reopens: [] });
});

test("an amendment its parent already holds does not block it, and no vote is offered on what is already in the text it changes", () => {
  const held = { "3a": { behind: { onto: "3", result: "empty" } } } as const;
  expect(step({}, "3")).toMatchObject({ kind: "first", child: { id: "3a" } });
  expect(step(held, "3")).toEqual({ kind: "closed", reopens: [] });
  expect(step(held, "3a")).toEqual({ kind: "none" });
  expect(step({ "2": { behind: { onto: "adopted", result: "empty" } } }, "2")).toEqual({ kind: "none" });
  // A vote already open still has to be closed or recorded.
  expect(step({ "2": { locked: true, behind: { onto: "adopted", result: "empty" } } }, "2")).toMatchObject({ kind: "open" });
});

test("a hold counts on its day and not from the day after", () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA");
  const held = (to: string) => ({ stateHistory: [{ id: "1", event: "held-over" as const, by: "x", date: "2026-12-20", to }] });
  expect(step({ "3a": held(day(1)) }, "3").kind).toBe("closed");
  expect(step({ "3a": held(day(0)) }, "3")).toMatchObject({ kind: "first", why: "decide", child: { id: "3a" } });
  expect(lines(held(day(1))).chip).toBe("Held over");
  expect(lines(held(day(1))).lines[0]).toMatch(/^Held over until /);
  expect(lines(held(day(0))).chip).toBeNull();
  expect(lines(held("2026-12-21"))).toEqual({ chip: null, lines: ["Back on the list since 21 Dec 2026."], earlier: [] });
});

test("a vote opened after a hold leaves the hold to History", () => {
  const stateHistory = [{ id: "1", event: "held-over" as const, by: "x", date: "2026-12-20", to: "2099-01-03" }];
  const considerationHistory = [{ id: "2", action: "begin" as const, by: "x", date: "2026-12-21", boundRev: 1 }];
  const out = lines({ locked: true, stateHistory, considerationHistory });
  expect([...out.lines, ...out.earlier].join(" ")).not.toContain("Held over");
  expect(lines({ stateHistory, considerationHistory }).lines.join(" ")).not.toContain("Held over");
});

test("an amendment waits for every undecided amendment to it, held over or not, and not for a rejected one", () => {
  const held = { stateHistory: [{ id: "1", event: "held-over" as const, by: "x", date: "2026-12-20", to: "2099-01-03" }] };
  expect(step({ "2": { parentId: "3a", ...held } }, "3a")).toMatchObject({ kind: "first", why: "decide", child: { id: "2" } });
  expect(step({ "2": { parentId: "3a", ...decided("rejected") } }, "3a").kind).toBe("closed");
});

test("nothing is offered below a folded, withdrawn or closed amendment", () => {
  const below = { "2": { parentId: "3a", ...decided("rejected") } };
  expect(step(below, "2").kind).toBe("decided");
  for (const gone of [{ state: "withdrawn" }, { state: "closed" }, { state: "closed", folded: true }] as const)
    expect(step({ ...below, "3a": gone }, "2")).toEqual({ kind: "none" });
  expect(step({ ...below, "3": { state: "withdrawn" } }, "2")).toEqual({ kind: "none" });
});

test("someone who records results but is not the chair sees nothing until the vote is open", () => {
  const statuses = base.config.statuses.map((s) => (s.decided ? { ...s, roles: ["chair" as const, "member" as const] } : s));
  const seen = (over: Partial<SnapProposal>) => {
    const set = { ...patched({ "3": over }), config: { ...base.config, statuses } };
    return stepOf(set, of(set, "3"), "member").kind; // #3a, below it, is still to decide
  };
  expect(seen({})).toBe("none");
  expect(seen({ locked: true })).toBe("first");
});

test("an open vote anywhere below blocks, held over or not", () => {
  const held = { stateHistory: [{ id: "1", event: "held-over" as const, by: "x", date: "2026-12-20", to: "2099-01-03" }] };
  expect(step({ "3a": { ...held, locked: true } }, "3")).toMatchObject({ kind: "first", why: "decide", child: { id: "3a" } });
  // #2 stands in for an amendment to #3a, which is itself held over.
  const deeper = (locked: boolean) => step({ "3a": held, "2": { parentId: "3a", locked } }, "3");
  expect(deeper(true)).toMatchObject({ kind: "first", why: "decide", child: { id: "2" } });
  expect(deeper(false)).toMatchObject({ kind: "closed" });
});

test("open: the chair gets the set's outcomes, a recorder role only the buttons while locked", () => {
  expect(step({ "2": { locked: true } }, "2")).toMatchObject({
    kind: "open",
    chair: true,
    outcomes: [{ id: "recommended" }, { id: "not-recommended" }, { id: "ratify" }],
  });
  const set = patched({ "2": { locked: true } });
  const roles = {
    ...set,
    config: {
      ...set.config,
      statuses: set.config.statuses.map((s) => (s.id === "recommended" ? { ...s, roles: ["member", "chair"] } : s)),
    },
  };
  expect(stepOf(roles, of(roles, "2"), "member")).toMatchObject({ kind: "open", chair: false, outcomes: [{ id: "recommended" }] });
  expect(stepOf(roles, { ...of(roles, "2"), locked: false }, "member")).toEqual({ kind: "none" });
});

test("an amendment kind with no decided status is open with no outcomes", () => {
  const set = patched({ "3a": { locked: true } });
  const bare = { ...set, config: { ...set.config, statuses: set.config.statuses.filter((s) => !s.applies_to.includes("amendment")) } };
  expect(stepOf(bare, of(bare, "3a"), "chair")).toMatchObject({ kind: "open", outcomes: [] });
});

test("reopens names the decisions above", () => {
  expect(step({ "3": decided("recommended"), "3a": { locked: true } }, "3a")).toMatchObject({
    reopens: [{ id: "3", decision: 10 }],
  });
});

test("the count is the roll's tally, or the latest correction's", () => {
  const roll = [
    { member: "A", vote: "yes" as const },
    { member: "B", vote: "no" as const },
  ];
  expect(step({ "2": decided("recommended", { roll }) }, "2")).toMatchObject({ count: { yes: 1, no: 1, abstain: 0 } });
  const corrections = [correction("1", 6, 3), correction("2", 5, 4)];
  expect(step({ "2": decided("recommended", { roll, corrections }) }, "2")).toMatchObject({ count: { yes: 5, no: 4, abstain: 0 } });
});

test("fold is offered for an adopted amendment whose parent can still take it", () => {
  const adopted = { "3a": decided("adopted") };
  expect(step(adopted, "3a")).toMatchObject({ kind: "decided", fold: true });
  expect(step({ ...adopted, "3": decided("recommended") }, "3a")).toMatchObject({ fold: false });
  const minorityReport = { for: "2", declaredAt: "2026-12-01", signers: [] };
  expect(step({ ...adopted, "3": { minorityReport } }, "3a")).toMatchObject({ fold: false });
  expect(step(rejected3a, "3a")).toMatchObject({ fold: false });
});

test("the meeting bar does not call the wording frozen, since it can be changed from there", () => {
  const set = patched({ "2": { locked: true } });
  expect(recordLines(set, of(set, "2"), true)).toMatchObject({ chip: "Vote open", lines: ["Vote open."] });
});

test("chips and lines", () => {
  expect(lines({})).toEqual({ chip: null, lines: [], earlier: [] });
  expect(lines({ locked: true })).toMatchObject({ chip: "Vote open", lines: ["Vote open. The wording is frozen."] });
  const begin = { id: "5", action: "begin" as const, boundRev: 1, by: "Secretname", date: "2026-12-20" };
  expect(lines({ locked: true, considerationHistory: [begin] }).lines).toEqual(["Vote open since 20 Dec 2026. The wording is frozen."]);
  const reopen = entry("11", "discussing", { reconsiders: "10", date: "2026-12-22" });
  expect(lines({ locked: true, considerationHistory: [begin], statusHistory: [entry("10", "recommended"), reopen] })).toMatchObject({
    chip: "Vote open again",
    lines: ["Vote open again since 22 Dec 2026. The wording is frozen."],
  });
  expect(lines(decided("recommended", { tally: { yes: 7, no: 2, abstain: 0 }, ballot: "Ballot 12" }))).toMatchObject({
    chip: "Recommended",
    lines: ["Recommended, 7 yes, 2 no, 0 abstain. Decided 20 Dec 2026, Ballot 12."],
  });
  expect(lines({ locked: true, status: "recommended" }).lines).toEqual(["Recommended."]);
  const held = {
    id: "1",
    event: "held-over" as const,
    by: "Secretname",
    date: "2026-12-20",
    to: "2099-01-03",
    note: "waiting for counsel",
  };
  expect(lines({ stateHistory: [held] })).toEqual({
    chip: "Held over",
    lines: ["Held over until 3 Jan 2099: waiting for counsel."],
    earlier: [],
  });
});

test("earlier holds all four kinds, oldest first, with no recorder's name", () => {
  const out = lines({
    statusHistory: [
      entry("10", "recommended", { consensus: true }),
      entry("11", "discussing", { reconsiders: "10", date: "2026-12-22", note: "recorded in error" }),
      entry("12", "recommended", { date: "2026-12-23", tally: { yes: 7, no: 2, abstain: 0 }, corrections: [correction("1", 6, 3)] }),
    ],
    considerationHistory: [
      { id: "9", action: "release", boundRev: 1, by: "Secretname", date: "2026-12-19", authorization: "opened by mistake" },
    ],
    stateHistory: [
      { id: "1", event: "held-over", by: "Secretname", date: "2026-12-18", to: "2099-01-03", note: "waiting for counsel" },
      { id: "1", event: "restore", by: "Secretname", date: "2026-12-23" },
    ],
  });
  expect(out.earlier).toEqual([
    "Earlier: Held over until 3 Jan 2099: waiting for counsel",
    "Earlier: Vote closed without a result on 19 Dec 2026: opened by mistake",
    "Earlier: Recommended, by consensus, 20 Dec 2026. Reopened 22 Dec 2026: recorded in error",
    "Earlier: Count corrected from 7 yes, 2 no, 0 abstain to 6 yes, 3 no, 0 abstain on 22 Dec 2026: miscopied",
  ]);
  expect(JSON.stringify(out)).not.toContain("Secretname");
});

test("one day's entries keep the order they were recorded in, and a correction can keep the count", () => {
  const date = "2026-12-20";
  const tally = { yes: 5, no: 2, abstain: 0 };
  const out = lines({
    statusHistory: [
      entry("12", "recommended", { tally, corrections: [{ ...correction("1", 5, 2), date }] }),
      entry("13", "discussing", { reconsiders: "12", note: "recorded in error" }),
    ],
    considerationHistory: [{ id: "9", action: "release", boundRev: 1, by: "x", date, authorization: "opened by mistake" }],
  });
  expect(out.earlier).toEqual([
    "Earlier: Vote closed without a result on 20 Dec 2026: opened by mistake",
    "Earlier: Recommended, 5 yes, 2 no, 0 abstain · count corrected, 20 Dec 2026. Reopened 20 Dec 2026: recorded in error",
    "Earlier: Correction kept the count at 5 yes, 2 no, 0 abstain on 20 Dec 2026: miscopied",
  ]);
});

test("a vote open since a Reopen offers that reason, and only until the vote is closed or recorded", () => {
  const history = [entry("10", "recommended"), entry("12", "discussing", { reconsiders: "10", note: "New figures arrived" })];
  const why = (patch: Partial<SnapProposal>) => reopenedWhy(of(patched({ "3": patch }), "3"));
  const released = { id: "13", action: "release" as const, boundRev: 1, by: "C", date: "2026-12-21" };
  expect(why({ statusHistory: history })).toBe("New figures arrived");
  expect(why({ statusHistory: history, considerationHistory: [{ ...released, id: "11" }] })).toBe("New figures arrived");
  expect(why({ statusHistory: history, considerationHistory: [released] })).toBe("");
  expect(why({ statusHistory: [...history, entry("14", "recommended")] })).toBe("");
  expect(why({ statusHistory: [history[0]!, entry("12", "discussing", { reconsiders: "10", note: "Recorded in error" })] })).toBe("");
  expect(why({})).toBe("");
});

test("a vote open again after its decision was reopened is told from one never decided", () => {
  const history = [entry("10", "recommended"), entry("12", "discussing", { reconsiders: "10", note: "To take up #3.a1" })];
  const open = (patch: Partial<SnapProposal>) => {
    const set = patched({ "3": { locked: true, status: "discussing", ...patch } });
    return voteReopened(set, of(set, "3"));
  };
  expect(open({ statusHistory: history })).toBe(true);
  expect(open({ statusHistory: [] })).toBe(false);
  expect(open({ statusHistory: history, locked: false })).toBe(false);
  expect(open({ statusHistory: [...history, entry("14", "recommended")], status: "recommended" })).toBe(false);
});

test("the pending amendments a new wording of their parent puts out of date", () => {
  const doc = base.documents[0]!.id;
  const lines = splitlines(base.documents[0]!.base.text);
  // Two plain sentences far apart: the parent's and the amendments' own.
  const [a, b] = lines.flatMap((l, i) => (l.endsWith(".") && !l.startsWith("#") ? [i] : [])).filter((_, k) => k % 8 === 0);
  const edit = (i: number, to: string): [number, number, string[]] => [i, i + 1, [to]];
  const own = (to: string, over: Partial<SnapProposal> = {}): Partial<SnapProposal> => ({
    edits: { [doc]: [edit(a!, "Parent."), edit(b!, to)] },
    ...over,
  });
  const set = patched({
    "3": { edits: { [doc]: [edit(a!, "Parent.")] } },
    "3a": own("Amendment."),
    "1a": { ...own("Same as accepted."), parentId: "3" },
    "1b": { ...own("Behind already.", { behind: { onto: "3", result: "rebased" } }), parentId: "3" },
    "1c": { ...own("Rejected.", decided("rejected")), parentId: "3" },
    // Accepted and waiting to be folded: folding brings it up to date, so nobody has to.
    "2": { ...own("Accepted.", decided("adopted")), parentId: "3" },
  });
  const next = effectiveText(set, of(set, "1a"), doc);
  expect(outdatedBy(set, of(set, "3"), doc, next).map((c) => c.id)).toEqual(["3a"]);
  expect(outdatedBy(set, of(set, "3"), doc, effectiveText(set, of(set, "3"), doc))).toHaveLength(2);
});

test("a proposal that is behind takes no amendment, since Save refuses one", () => {
  const behind = (result: "conflict" | "rebased") => patched({ "3": { behind: { onto: "adopted", result } } });
  expect([patched(), behind("rebased"), behind("conflict")].map((set) => amendable(set, of(set, "3")))).toEqual([true, false, false]);
});

test("a bare ballot number is named as a ballot on the decided line", () => {
  expect(lines(decided("recommended", { ballot: "7" })).lines.join(" ")).toContain("Decided 20 Dec 2026, ballot 7.");
});

/** #1b amends #1a, which amends #1. */
const under1a = (patch: Partial<SnapProposal> = {}): Partial<SnapProposal> => ({ parentId: "1a", ...patch });

test("Fold in waits for every amendment to the amendment, save a rejected one", () => {
  const at = (b: Partial<SnapProposal>) => step({ "1a": decided("adopted"), "1b": under1a(b) }, "1a");
  expect(at({})).toMatchObject({ kind: "decided", fold: false, first: { child: { id: "1b" }, why: "decide" } });
  expect(at(decided("adopted"))).toMatchObject({ kind: "decided", fold: false, first: { child: { id: "1b" }, why: "fold" } });
  expect(at(decided("rejected"))).toMatchObject({ kind: "decided", fold: true, first: undefined });
});

test("the proposal's step names the deepest amendment still unsettled", () => {
  const at = (b: Partial<SnapProposal>) => step({ "1a": decided("adopted"), "1b": under1a(b) }, "1");
  expect(at({})).toMatchObject({ kind: "first", child: { id: "1b" }, why: "decide" });
  expect(at(decided("adopted"))).toMatchObject({ kind: "first", child: { id: "1b" }, why: "fold" });
  expect(at(decided("rejected"))).toMatchObject({ kind: "first", child: { id: "1a" }, why: "fold" });
});

test("nothing is amended under a proposal withdrawn above", () => {
  const at = (state: SnapProposal["state"]) => {
    const set = patched({ "1": { state }, "1b": under1a() });
    return amendable(set, of(set, "1b"));
  };
  expect([at("open"), at("withdrawn")]).toEqual([true, false]);
});

const conflict: Partial<SnapProposal> = { behind: { onto: "3", result: "conflict", written: {} } };
/** What can be recorded, the vote open or not ("Record the result"). */
const ids = (patches: Record<string, Partial<SnapProposal>>, id: string) => {
  const set = patched(patches);
  const s = stepOf(set, of(set, id), "chair", true);
  return s.kind === "open" ? s.outcomes.map((o) => o.id) : [];
};

test("an amendment that no longer fits is not offered for adoption, before the vote or during it", () => {
  for (const vote of [{}, { locked: true }]) {
    const patches = { "3a": { ...conflict, ...vote } };
    expect(ids(patches, "3a")).toEqual(["rejected"]);
    const set = patched(patches);
    expect(misfitWords(set, of(set, "3a"))).toContain("It no longer fits #3 as #3 now reads");
  }
});

test("adopted already, it has no Fold in, and the proposal's step says to reopen it", () => {
  const patches = { "3a": { ...conflict, ...decided("adopted") } };
  expect(step(patches, "3a")).toMatchObject({ kind: "decided", fold: false, first: undefined });
  expect(step(patches, "3")).toMatchObject({ kind: "first", child: { id: "3a" }, why: "misfit" });
});

test("while the proposal is itself behind, adoption stays offered", () => {
  const patches = { "3": { behind: { onto: "adopted" as const, result: "rebased" as const } }, "3a": conflict };
  expect(ids(patches, "3a")).toContain("adopted");
});

test("a recorder who is not the chair is not offered it either, and with no other result there is none", () => {
  const set = patched({ "3a": { ...conflict, locked: true } });
  const only = (roles: string[], statuses = set.config.statuses) => ({
    ...set,
    config: { ...set.config, statuses: statuses.map((s) => (s.decided ? { ...s, roles } : s)) },
  });
  const teller = only(["chair", "teller"]);
  expect(stepOf(teller, of(teller, "3a"), "teller")).toMatchObject({ kind: "open", chair: false, outcomes: [{ id: "rejected" }] });
  const adoptOnly = only(
    ["chair"],
    set.config.statuses.filter((s) => s.id !== "rejected"),
  );
  expect(stepOf(adoptOnly, of(adoptOnly, "3a"), "chair")).toMatchObject({ kind: "open", outcomes: [] });
});

test("what cannot be refitted is rejected or withdrawn, and only what is offered is named", () => {
  const words = (locked: boolean, statuses?: SetSnapshot["config"]["statuses"]) => {
    const set = patched({ "3a": { behind: { onto: "3", result: "conflict" }, locked } });
    return misfitWords(statuses ? { ...set, config: { ...set.config, statuses } } : set, of(set, "3a"));
  };
  const adoptOnly = patched().config.statuses.filter((s) => s.id !== "rejected");
  expect(words(false)).toMatch(/ Reject it, or withdraw it\.$/);
  expect(words(true)).toMatch(/ Reject it, or close the vote and withdraw it\.$/);
  expect(words(false, adoptOnly)).toMatch(/ Withdraw it\.$/);
  expect(words(true, adoptOnly)).toMatch(/ Close the vote and withdraw it\.$/);
});

test("an amendment whose change is already in the wording is withdrawn, not decided", () => {
  const empty = under1a({ behind: { onto: "1a", result: "empty" } });
  expect(step({ "1a": decided("adopted"), "1b": empty }, "1a")).toMatchObject({ first: { child: { id: "1b" }, why: "empty" } });
  expect(step({ "1b": { ...empty, locked: true } }, "1a")).toMatchObject({ child: { id: "1b" }, why: "decide" });
});

test("an undecided amendment waiting for its own is passed over for that one", () => {
  expect(step({ "1b": under1a() }, "1")).toMatchObject({ kind: "first", child: { id: "1b" }, why: "decide" });
});

const considered = (id: string, action: "begin" | "release" | "agree", boundRev: number, by = "Ruth") => ({
  id,
  action,
  boundRev,
  by,
  date: "2026-12-30",
});

test("the wording that stands is the reader's own only while nothing changed it after they recorded it", () => {
  const with_ = (revision: number, by: string, over: Partial<SnapProposal> = {}) =>
    ({
      ...of(base, "2"),
      revision,
      considerationHistory: [considered("5", "begin", 3), considered("6", "agree", 4, by)],
      ...over,
    }) as SnapProposal;
  expect(agreedBy(with_(4, "Ruth"), "Ruth")).toBe(true);
  expect(agreedBy(with_(4, "Dev"), "Ruth")).toBe(false);
  expect(agreedBy(with_(4, "Committee member"), "Ruth")).toBe(false); // names hidden
  expect(agreedBy(with_(5, "Ruth"), "Ruth")).toBe(false); // someone changed it since
  expect(agreedBy(with_(5, "Ruth", { wordingFrom: 4 }), "Ruth")).toBe(true); // only its title or its competing versions
  expect(agreedBy(with_(4, "Ruth"), undefined)).toBe(false);
  expect(agreedBy({ ...of(base, "2"), considerationHistory: [considered("5", "begin", 1)] }, "Ruth")).toBe(false);
});

test("a vote is known by the event that opened it or last agreed its wording", () => {
  const p = (over: Partial<SnapProposal>) => ({ ...of(base, "2"), statusHistory: [], considerationHistory: [], ...over }) as SnapProposal;
  expect(voteOpening(p({}))).toBe(0);
  const once = [considered("5", "begin", 1), considered("7", "release", 1)];
  expect(voteOpening(p({ considerationHistory: once }))).toBe(5);
  expect(voteOpening(p({ considerationHistory: [...once, considered("9", "begin", 1)] }))).toBe(9);
  expect(voteOpening(p({ considerationHistory: [...once, considered("9", "begin", 1), considered("12", "agree", 2)] }))).toBe(12);
  // The vote the wording was agreed in, and not one opened again after it.
  const agreed = [considered("9", "begin", 1), considered("12", "agree", 2)];
  expect(agreedLast(p({ considerationHistory: agreed }))).toBe(true);
  expect(agreedLast(p({ considerationHistory: [...agreed, considered("13", "release", 2), considered("14", "begin", 2)] }))).toBe(false);
  const reopened = [entry("14", "recommended"), entry("15", "discussing", { reconsiders: "14" })];
  expect(voteOpening(p({ considerationHistory: once, statusHistory: reopened }))).toBe(15);
});

/** A decision on a proposal's first wording, reopened: its vote is open again, and nothing stands. */
const reopenedAgain = (over: Partial<SnapProposal> = {}): Partial<SnapProposal> => ({
  locked: true,
  status: "discussing",
  wordingRevision: 1,
  statusHistory: [entry("10", "recommended", { boundRev: 1 }), entry("12", "discussing", { reconsiders: "10" })],
  ...over,
});
/** An adopted amendment folded in. */
const folded = (over: Partial<SnapProposal> = {}): Partial<SnapProposal> => ({
  ...decided("adopted"),
  state: "closed",
  folded: true,
  ...over,
});
const above = (patches: Record<string, Partial<SnapProposal>>, id: string, role: string | undefined = "chair") => {
  const set = patched(patches);
  const found = recordAbove(set, of(set, id), role);
  return found && { id: found.above.id, reads: found.reads };
};
/** #3 as #3a's page reads it, turned down and with nothing folded in. */
const reads = (over: Partial<SnapProposal>) => above({ "3": reopenedAgain(over), "3a": decided("rejected") }, "3a")?.reads;

test("the proposal above takes its result straight after its amendment's, adopted and folded or rejected", () => {
  expect(above({ "3": reopenedAgain(), "3a": folded() }, "3a")).toEqual({ id: "3", reads: "amended" });
  expect(above({ "3": reopenedAgain(), "3a": decided("rejected") }, "3a")).toEqual({ id: "3", reads: "unchanged" });
});

test("it reads as amended wherever the record will say so, and unchanged only where its wording is the one decided", () => {
  // Any amendment folded into it, even one before the decision that was reopened: the Worker marks the new decision "as amended".
  const sibling = { "2": folded({ parentId: "3" }) };
  expect(above({ "3": reopenedAgain(), "3a": decided("rejected"), ...sibling }, "3a")).toEqual({ id: "3", reads: "amended" });
  // Edited or agreed anew since, say with the vote closed and opened again.
  expect(reads({ revision: 2, wordingRevision: 2 })).toBe("reworded");
  // The same change restated on a newer text is no new wording.
  expect(reads({ revision: 2, wordingRevision: 1 })).toBe("unchanged");
  // A decision that names no wording: nothing is said of it.
  expect(reads({ statusHistory: [entry("10", "recommended"), entry("12", "discussing", { reconsiders: "10" })] })).toBe("");
});

test("nothing above while something under it is left to settle", () => {
  const at = (sibling: Partial<SnapProposal>) =>
    above({ "3": reopenedAgain(), "3a": decided("rejected"), "2": { parentId: "3", ...sibling } }, "3a");
  expect(at({})).toBeUndefined();
  expect(at(decided("adopted"))).toBeUndefined();
  expect(at(decided("rejected"))).toEqual({ id: "3", reads: "unchanged" });
  // Its own fold refused or unanswered: the step on it still offers Fold in.
  expect(above({ "3": reopenedAgain(), "3a": decided("adopted") }, "3a")).toBeUndefined();
});

test("nothing above unless a decision on it was reopened, the vote is open and the chair asks", () => {
  const result = { "3a": decided("rejected") };
  expect(above({ "3": { locked: true, status: "discussing" }, ...result }, "3a")).toBeUndefined();
  expect(above({ "3": reopenedAgain({ locked: false }), ...result }, "3a")).toBeUndefined();
  expect(above({ "3": decided("recommended"), ...result }, "3a")).toBeUndefined();
  expect(above({ "3": reopenedAgain(), ...result }, "3a", "member")).toBeUndefined();
  expect(above({ "3": reopenedAgain() }, "3a")).toBeUndefined();
  expect(above({ "3": reopenedAgain() }, "3")).toBeUndefined();
});

test("each level offers the one directly above it", () => {
  // #1c amends #1 too, and is out of the way.
  const rejected = { "1b": under1a(decided("rejected")), "1c": decided("rejected") };
  expect(above({ "1": reopenedAgain(), "1a": reopenedAgain(), ...rejected }, "1b")).toEqual({ id: "1a", reads: "unchanged" });
  expect(above({ "1": reopenedAgain(), "1a": decided("rejected"), ...rejected }, "1a")).toEqual({ id: "1", reads: "unchanged" });
});
