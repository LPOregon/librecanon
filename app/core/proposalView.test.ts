import { afterEach, describe, expect, test } from "vitest";
import {
  amendmentsLine,
  clashTail,
  clashWords,
  documentRules,
  competingChoices,
  decidedTitle,
  eligibleStatuses,
  heldOver,
  rewordedWhen,
  ballotLabel,
  histMeta,
  heldFrom,
  inParent,
  latestRecorded,
  newestEvent,
  placeCite,
  readersLine,
  reportItems,
  statusCount,
  takenInto,
  takenNote,
  withdrawLine,
  withdrawAsk,
  stateWords,
  closedWording,
  closedWith,
  closeNoteText,
  carriedFrom,
  outcomeText,
  differsFromRecommended,
  endedWords,
  recommendedInText,
  shownCarried,
} from "./proposalView";
import { ANONYMOUS } from "./redact";
import { setZone } from "./format";
import { editsOf } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import type { SnapProposal } from "./snapshot";
import type { SetSnapshot, StatusEntry } from "./snapshot";

const entry = (over: Partial<StatusEntry>) => ({ id: 1, status: "adopted", ...over }) as StatusEntry;

test("a status that names no role is the chair's; one that names members is theirs too; no role is offered nothing", () => {
  const set = {
    config: {
      statuses: [
        { id: "open", label: "Open", applies_to: ["proposal"] },
        { id: "parked", label: "Parked", applies_to: ["proposal"], roles: ["member", "chair"] },
        { id: "kept", label: "Kept", applies_to: ["proposal"], decided: true },
      ],
    },
  } as unknown as SetSnapshot;
  const ids = (role: string | undefined) => eligibleStatuses(set, undefined, role).all.map((s) => s.id);
  expect(ids("chair")).toEqual(["open", "parked", "kept"]);
  expect(ids("member")).toEqual(["parked"]);
  expect(ids("alternate")).toEqual([]);
  expect(ids(undefined)).toEqual([]);
});

test("a decided wording is titled with its date when it has one", () => {
  expect(decidedTitle(entry({}))).toBe("Wording decided");
  expect(decidedTitle(entry({ date: "2026-03-01" }))).toMatch(/^Wording decided .+/);
});

test("a history line lists when, which ballot and who recorded it, skipping what is missing", () => {
  expect(histMeta(entry({}))).toEqual([]);
  expect(histMeta(entry({ by: "Pat", ballot: "2", date: "2026-12-30" }))).toEqual(["30 Dec 2026", "ballot 2", "recorded by Pat"]);
  expect(histMeta(entry({ by: "Pat", ballot: "Email ballot 3" }))).toEqual(["Email ballot 3", "recorded by Pat"]);
  expect(histMeta({ by: ANONYMOUS, date: "2026-12-30" })).toEqual(["30 Dec 2026"]); // a name that is not served is not one
});

test("the list's views: next call takes what is under consideration or held over", () => {
  const set = {
    config: { statuses: [{ id: "open" }, { id: "kept", decided: true }] },
    proposals: [] as SnapProposal[],
  } as unknown as SetSnapshot;
  const make = (over: Partial<SnapProposal>) => {
    const p = {
      id: "1",
      author: "Ann",
      state: "open",
      status: "open",
      locked: false,
      stateHistory: [],
      statusHistory: [],
      considerationHistory: [],
      ...over,
    } as unknown as SnapProposal;
    set.proposals.push(p);
    return p;
  };
  make({ id: "1a", author: "Bo", parentId: "1" });
  const held = make({
    id: "2",
    author: "Bo",
    stateHistory: [{ id: "1", event: "held-over", by: "C", date: "2026-12-01", to: "2027-01-14", note: "numbers" }],
  });
  const decided = make({ id: "4", author: "Bo", locked: true, status: "kept", stateHistory: held.stateHistory });
  const restored = make({
    id: "5",
    author: "Bo",
    stateHistory: [...held.stateHistory, { id: "1", event: "restore", by: "C", date: "2026-12-02" }],
  });

  expect(heldOver(set, held)).toEqual({ to: "2027-01-14", note: "numbers" });
  expect([decided, restored].map((p) => heldOver(set, p))).toEqual([null, null]);
});

test("the readers of a post follow the site's setting", () => {
  expect(readersLine("public")).toBe("Anyone can read this, with your name.");
  expect(readersLine("redacted")).toBe("Anyone can read this, without your name.");
  expect(withdrawAsk("private")).toContain("It stays in the record");
  for (const v of ["public", "redacted"] as const) expect(withdrawAsk(v)).toContain("Its words are hidden while anyone can read this site");
  expect(withdrawLine("private")).toBe("You can withdraw it, but it stays readable.");
  for (const v of ["public", "redacted"] as const)
    expect(withdrawLine(v)).toBe("You can withdraw it, which hides its words while anyone can read this site.");
  expect(readersLine("private")).toBe("Only people on this site’s sign-in list can read this, with your name, while this site is private.");
});

test("latest recorded is the newest decision, agreed wording or carried placement, by event id whatever dates were given", () => {
  const set = {
    config: {
      statuses: [
        { id: "open", label: "Open" },
        { id: "adopted", label: "Adopted", decided: true },
      ],
    },
  } as unknown as SetSnapshot;
  const make = (id: string, over: Partial<SnapProposal>) =>
    ({ id, statusHistory: [], considerationHistory: [], stateHistory: [], ...over }) as unknown as SnapProposal;
  const voted = make("5", { statusHistory: [entry({ id: "20", date: "2026-12-20" })] });
  const label = (...ps: SnapProposal[]) => {
    const last = latestRecorded(set, ps);
    return last && [last.p.id, last.label, last.date];
  };
  expect(label()).toBeUndefined();
  expect(label(voted)).toEqual(["5", "Adopted", "2026-12-20"]);
  const held = make("7", { stateHistory: [{ id: "21", event: "held-over", by: "Chair", date: "2026-12-01", to: "2099-01-14" }] });
  const gone = make("8", { stateHistory: [{ id: "23", event: "withdraw", by: "Chair", date: "2026-12-22" }] });
  expect(label(held, gone, voted)).toEqual(["5", "Adopted", "2026-12-20"]);
  const fixed = make("5", {
    statusHistory: [entry({ id: "20", corrections: [{ id: "22", date: "2026-12-21" }] as unknown as StatusEntry["corrections"] })],
  });
  expect(label(held, fixed)?.slice(0, 2)).toEqual(["5", "Adopted"]);
  // Reopened, a decision is no longer what the committee last settled; opening a vote settles nothing.
  const reopened = make("9", {
    statusHistory: [entry({ id: "30" }), entry({ id: "31", status: "open", reconsiders: "30" })],
    considerationHistory: [{ id: "32", action: "begin", boundRev: 1, by: "Chair", date: "2026-12-23" }],
  });
  expect(label(reopened, voted)?.[0]).toBe("5");
  const agreed = make("9", { considerationHistory: [{ id: "33", action: "agree", boundRev: 2, by: "Chair", date: "2026-12-23" }] });
  expect(label(agreed, voted)).toEqual(["9", "Wording agreed", "2026-12-23"]);
  const vote = { decision: "20", question: "q", placement: "reserve", boundRev: 1, by: "Chair", date: "2026-12-24" } as const;
  const placed = make("5", {
    ...voted,
    placementHistory: [
      { ...vote, id: "34", carried: true },
      { ...vote, id: "35", carried: false },
    ],
  });
  expect(latestRecorded(set, [placed])).toMatchObject({ id: 34, label: "only if there is time", placement: true });
  // The meeting begins after the last event of any kind.
  expect(newestEvent({ ...set, proposals: [held, gone, fixed, reopened] })).toBe(32);
  expect(newestEvent({ ...set, proposals: [fixed] })).toBe(22);
});

describe("an amendment whose words are in its parent", () => {
  const M = (more: object = {}) => ({
    id: "M",
    number: 1,
    state: "open",
    status: "open",
    title: "M",
    blanks: {},
    edits: { d: [[0, 1, ["Forty."]]] },
    ...more,
  });
  const a = (more: object = {}) => ({ ...M(), id: "M.a1", number: 2, title: "“sixty” to “forty”", parentId: "M", ...more });
  const setOf = (...proposals: object[]) =>
    ({ config: { statuses: [{ id: "open" }, { id: "kept", decided: true }] }, proposals }) as unknown as SetSnapshot;
  const at = (parent: object, child: object) => {
    const set = setOf(parent, child);
    return inParent(set, set.proposals[1]!);
  };
  const other = { edits: { d: [[0, 1, ["Fifty."]]] } };

  test("is finished while the parent holds them, and open again once it does not", () => {
    expect(at(M(), a({ ...other, behind: { onto: "M", result: "empty" } }))).toBe("M");
    expect(at(M(), a())).toBe("M"); // both brought onto a newer text since
    expect(at(M(), a(other))).toBeUndefined();
    // The text took the parent's words in: neither changes anything now.
    expect(at(M({ edits: { d: [] }, behind: { onto: "adopted", result: "empty" } }), a({ edits: { d: [] } }))).toBe("M");
    expect(at(M({ edits: { d: [] } }), a({ edits: { d: [] } }))).toBeUndefined();
  });
  test("is read on the earlier text where neither fits today's", () => {
    const written = (word: string) => ({
      edits: { d: [] },
      behind: { onto: "M", result: "conflict", written: { d: { base: "Sixty.\n", edits: [[0, 1, [word]]] } } },
    });
    const parent = M(written("Forty."));
    const onParent = (word: string) => ({
      ...written(word),
      behind: { onto: "M", result: "conflict", written: { d: { base: "Sixty.\n", edits: [[0, 1, [word]]] } } },
    });
    expect(at(parent, a(onParent("Forty.")))).toBe("M");
    expect(at(parent, a(onParent("Fifty.")))).toBeUndefined();
  });
  test("still waits while its vote is open, and is not one once withdrawn", () => {
    expect(at(M(), a({ locked: true }))).toBeUndefined();
    expect(at(M(), a({ state: "withdrawn" }))).toBeUndefined();
    const set = setOf(M(), a({ locked: true }));
    expect(takenInto(set, set.proposals[1]!)).toBe("M");
  });
  test("is not counted among the amendments to decide; a single one left is named by its title", () => {
    const line = (...children: object[]) => {
      const set = setOf(M(), ...children);
      return amendmentsLine(set, set.proposals[0]!);
    };
    expect(line(a())).toBe("");
    expect(line(a(), a({ ...other, id: "M.a2" }))).toBe("#M.a2: “sixty” to “forty”");
    expect(line(a(other), a({ ...other, id: "M.a2" }), a({ ...other, id: "M.a3", status: "kept", locked: true }))).toBe(
      "2 amendments to decide",
    );
  });
});

test("a row is numbered as Reports numbers it only where the saved order names it, and the count says what the text already has", () => {
  const p = (id: string, number: number, more: object = {}) =>
    ({
      id,
      number,
      state: "open",
      status: "rec",
      locked: true,
      statusHistory: [{ id: String(number), status: "rec" }],
      edits: {},
      alternatives: [],
      ...more,
    }) as unknown as SnapProposal;
  const rec = { id: "rec", label: "Recommended", decided: true, in_package: true, applies_to: ["proposal"] };
  const set = (order?: string[]) =>
    ({
      config: { statuses: [rec], ...(order && { report_order: order }) },
      proposals: [p("A", 1), p("B", 2), p("C", 3), p("D", 4, { behind: { onto: "adopted", result: "empty" } })],
    }) as unknown as SetSnapshot;
  expect([...reportItems(set())]).toEqual([]);
  expect([...reportItems(set([]))]).toEqual([]);
  expect([...reportItems(set(["C", "A"]))]).toEqual([
    ["C", 1],
    ["A", 2],
  ]);
  // An amendment is numbered with what it amends.
  const amended = set(["C", "A"]);
  amended.proposals.push(p("C.a1", 5, { parentId: "C" }), p("B.a1", 6, { parentId: "B" }));
  expect([...reportItems(amended)]).toEqual([
    ["C", 1],
    ["C.a1", 2],
    ["A", 3],
  ]);
  const all = set().proposals;
  expect(statusCount(set(), all, rec as never)).toBe("4 recommended (1 already in the adopted text)");
  expect(statusCount(set(), all.slice(0, 3), rec as never)).toBe("3 recommended");
});

test("a rule is cited by its own number where that says it all", () => {
  const cite = (article: string, section: string, unit?: string) => placeCite({ article, section, ...(unit && { unit }) });
  expect(cite("1. Living Here", "1.1 Quiet hours", "Rule")).toBe("Rule 1.1");
  expect(cite("VII", "Section 4. Dues")).toBe("Art. VII §4");
  expect(cite("Rule 8", "1. Votes", "Rule")).toBe("Rule 8 Rule 1");
});

// "Books are free." and "Loans last a week." are one paragraph under the Libraries plank.
const PLANKS = "## Rules\n### Libraries\nBooks are free.\nLoans last a week.\n\n### Parks\nParks open at dawn.\n";
const planks = (proposals: Array<[id: string, edits: unknown[], more?: object]>) =>
  ({
    documents: [{ id: "b", base: { text: PLANKS } }],
    config: { statuses: [], documents: [{ id: "b", structure: { level1: "Article", level2: "Plank" } }] },
    proposals: proposals.map(([id, edits, more]) => ({
      id,
      edits: { b: edits },
      alternatives: [],
      state: "open",
      statusHistory: [],
      ...more,
    })),
  }) as unknown as SetSnapshot;

test("a conflict says what the other proposal does at this place, in the document's own heading words", () => {
  const says = (mine: unknown[], theirs: unknown[]) => {
    const set = planks([
      ["1", mine],
      ["2", theirs],
    ]);
    return clashWords(set, "1", "2");
  };
  const mine = [[2, 3, ["Books are cheap."]]];
  expect(says(mine, [[2, 4, []]])).toBe("strikes this paragraph");
  expect(says(mine, [[2, 3, ["Books cost a penny."]]])).toBe("rewrites this paragraph");
  // One sentence of the paragraph goes; the paragraph does not.
  expect(says(mine, [[2, 3, []]])).toBe("rewrites this paragraph");
  expect(says(mine, [[1, 5, []]])).toBe("strikes this plank");
  expect(says([[1, 5, []]], [[4, 4, ["Fines are waived."]]])).toBe("adds after this paragraph");
  expect(says([[2, 4, ["Books are cheap."]]], [[3, 3, ["Fines are waived."]]])).toBe("rewrites this paragraph");
});

test("a conflict names the place once the proposal changes more than one", () => {
  const set = planks([
    [
      "1",
      [
        [2, 3, ["Books are cheap."]],
        [6, 7, ["Parks open at noon."]],
      ],
    ],
    ["2", [[6, 7, ["Parks open at night."]]]],
    [
      "3",
      [
        [2, 3, ["Books are dear."]],
        [6, 7, ["Parks never open."]],
      ],
    ],
  ]);
  expect(clashTail(set, "2", "1")).toBe(", which rewrites this paragraph");
  expect(clashTail(set, "1", "2")).toBe(" at Rules, “Parks”, which rewrites the paragraph");
  expect(clashTail(set, "1", "3")).toBe(
    " at Rules, “Libraries”, which rewrites the paragraph, and at Rules, “Parks”, which rewrites the paragraph",
  );
});

test("each changed document has its own adopting rule, the strictest first", () => {
  const rules = {
    config: {
      documents: [
        { id: "p", title: "Club Policies", structure: { level1: "Part", level2: "Policy" }, default_rule: { label: "Majority" } },
        {
          id: "b",
          title: "Club Bylaws",
          default_rule: { label: "Two-thirds", detail: "Two-thirds of the votes cast" },
          amendment_rules: [{ label: "Two-thirds", articles: ["II"] }],
        },
      ],
    },
  } as unknown as SetSnapshot;
  const bylaws = { docId: "b", base: splitlines("## Article I – Name\nA.\n\n## Article III – Dues\nB.\n"), edits: [] };
  const policies = { docId: "p", base: splitlines("## 1. Members\n### 1.2 Records\nKept.\n"), edits: [] };
  const changed = documentRules(rules, [
    { ...policies, edits: [[2, 3, ["Kept well."]]] },
    { ...bylaws, edits: [[4, 5, ["Five."]]] },
  ]);
  expect(changed).toEqual([
    {
      docId: "b",
      title: "Bylaws",
      places: ["Art. III"],
      label: "Two-thirds",
      detail: "Two-thirds of the votes cast",
      exceptional: false,
    },
    { docId: "p", title: "Policies", places: ["1. Members"], label: "Majority", exceptional: false },
  ]);
  expect(documentRules(rules, [policies, bylaws])).toEqual([]);
});

test("competing versions are chosen from proposals that change the same place, and those already ticked", () => {
  const set = planks([
    ["1", [[2, 3, ["Books are cheap."]]]],
    ["same-plank", [[3, 4, ["Loans last a month."]]]],
    ["other-plank", [[6, 7, ["Parks open at noon."]]]],
    ["ticked", [[6, 7, ["Parks open at night."]]]],
    ["amendment", [[2, 3, ["Books are dear."]]], { parentId: "same-plank" }],
    ["closed", [[2, 3, ["Books are gone."]]], { state: "closed" }],
  ]);
  expect(competingChoices(set, set.proposals[0]!, ["ticked"]).map((x) => x.id)).toEqual(["same-plank", "ticked"]);
  // One it goes with is no choice, unless its box is ticked already: a tick nobody can see could not be taken out.
  const tied = { ...set.proposals[0]!, goesWith: ["same-plank"] };
  expect(competingChoices(set, tied, []).map((x) => x.id)).toEqual([]);
  expect(competingChoices(set, tied, ["same-plank"]).map((x) => x.id)).toEqual(["same-plank"]);
  // What an amendment amends is no version competing with it.
  expect(competingChoices(set, set.proposals[4]!, []).map((x) => x.id)).toEqual(["1"]);
  // Two new planks at the same point compete for that place, whatever each calls itself.
  const added = planks([
    ["1", [[7, 7, ["### Trees", "Plant them."]]]],
    ["2", [[7, 7, ["### Rivers", "Clean them."]]]],
  ]);
  expect(competingChoices(added, added.proposals[0]!, []).map((x) => x.id)).toEqual(["2"]);
});

test("a proposal in conflict competes by the heading it was written under, never by a line number of the earlier text", () => {
  const written = (base: string, edits: unknown[]) => ({
    behind: { onto: "adopted", result: "conflict", written: { b: { base, edits } } },
  });
  const set = planks([
    ["1", [], written("## Rules\n### Libraries\nBooks were free.\n", [[2, 3, ["Books are cheap."]]])],
    ["same-plank", [[3, 4, ["Loans last a month."]]]],
    ["2", [], written("Older.\n".repeat(7), [[7, 7, ["### Trees", "Plant them."]]])],
    ["added-there-now", [[7, 7, ["### Rivers", "Clean them."]]]],
  ]);
  expect(competingChoices(set, set.proposals[0]!, []).map((x) => x.id)).toEqual(["same-plank"]);
  expect(competingChoices(set, set.proposals[2]!, []).map((x) => x.id)).not.toContain("added-there-now");
});

test("a fold names the proposal it folded into", () => {
  expect(stateWords({ parentId: "4.0" } as SnapProposal, "fold")).toBe("Folded into #4.0");
  expect(stateWords({} as SnapProposal, "withdraw")).toBe("Withdrawn");
});

test('a name is shown as typed, and "ballot" goes before a bare number only', () => {
  expect(["7", "email", "Committee meeting 3 Dec", "Email ballot 3"].map(ballotLabel)).toEqual([
    "ballot 7",
    "email",
    "Committee meeting 3 Dec",
    "Email ballot 3",
  ]);
});

describe("a proposal its cycle closed", () => {
  const OLD = "# Rules\n\n## Quorum\n\nA quorum is ten members.\n\n## Dues\n\nDues are due in May.\n";
  const edited = (text: string) => editsOf(splitlines(OLD), splitlines(text));
  const FIFTEEN = OLD.replace("ten", "fifteen");
  const setOf = (text: string, proposals: SnapProposal[] = []) =>
    ({
      id: "s",
      config: { statuses: [{ id: "open" }, { id: "kept", decided: true }], documents: [{ id: "d", title: "Rules" }] },
      documents: [{ id: "d", base: { sha: text === OLD ? "old" : "new", text } }],
      baseTexts: { old: OLD },
      proposals,
    }) as unknown as SetSnapshot;
  const closed = (note: string | undefined, over: Record<string, unknown> = {}) =>
    ({
      id: "A",
      number: 1,
      cycle: "2027",
      state: "closed",
      status: "kept",
      locked: true,
      revision: 1,
      statusHistory: [
        {
          id: "1",
          status: "kept",
          boundRev: 1,
          wording: { boundRev: 1, baseShas: { d: "old" }, blanks: {}, edits: { d: { baseSha: "old", edits: edited(FIFTEEN) } } },
        },
      ],
      stateHistory: [{ id: "2", event: "cycle-closed", by: "C", date: "2027-05-01", ...(note && { note }) }],
      edits: { d: [] },
      ...over,
    }) as unknown as SnapProposal;
  const said = (text: string, p: SnapProposal) => outcomeText(setOf(text), p);

  test("is read by the wording it was decided on, whatever the text says now", () => {
    const want = [{ docId: "d", base: OLD.trimEnd(), edits: edited(FIFTEEN) }];
    expect(closedWording(setOf(OLD), closed("Adopted as recommended"))).toEqual(want);
    expect(closedWording(setOf(FIFTEEN), closed("Adopted as recommended"))).toEqual(want);
  });

  test("without a decision, or with one that cannot be read, is read by its own wording", () => {
    const edits = { d: edited(FIFTEEN) };
    const own = [{ docId: "d", base: OLD, edits: edits.d }];
    expect(closedWording(setOf(OLD), closed("Failed", { status: "open", locked: false, statusHistory: [], edits }))).toEqual(own);
    const lost = [{ id: "1", status: "kept", boundRev: 1, wording: { boundRev: 1, baseShas: {}, blanks: {}, edits: null } }];
    expect(closedWording(setOf(OLD), closed("Failed", { statusHistory: lost, edits }))).toEqual(own);
    const written = { onto: "adopted", result: "conflict", written: { d: { base: OLD, edits: edits.d } } };
    expect(closedWording(setOf(FIFTEEN), closed("Failed", { statusHistory: lost, behind: written }))).toEqual(own);
  });

  test("decided, then brought onto newer adopted text by Update, is read as it was placed there", () => {
    const newer = OLD.replace("in May", "in June");
    const placed = newer.replace("ten", "fifteen");
    const edits = { d: editsOf(splitlines(newer), splitlines(placed)) };
    const p = closed("Adopted as recommended", { revision: 2, wordingRevision: 1, restatedAt: "2027-02-01", edits });
    expect(closedWording(setOf(newer), p)).toEqual([{ docId: "d", base: newer, edits: edits.d }]);
    expect(said(newer, p)).toEqual([]);
    // Behind again on a later text: the restated wording, where it was kept.
    const later = newer.replace("ten", "twenty");
    const written = { d: { base: newer, edits: edits.d } };
    const behind = closed("Adopted as amended", { ...p, edits: { d: [] }, behind: { onto: "adopted", result: "conflict", written } });
    expect(closedWording(setOf(later), behind)).toEqual([{ docId: "d", base: newer, edits: edits.d }]);
    const unkept = closed("Adopted as amended", { ...p, edits: { d: [] }, behind: { onto: "adopted", result: "empty" } });
    expect(closedWording(setOf(later), unkept)).toEqual([{ docId: "d", base: OLD.trimEnd(), edits: edited(FIFTEEN) }]);
    expect(said(later, unkept)).toEqual([]); // that wording is on an older text, so no difference can be told from it
  });

  test("says where the text now differs from what was recommended, only when noted as adopted or already there", () => {
    const now = OLD.replace("ten", "eighteen");
    const want = [{ docId: "d", recommended: "A quorum is fifteen members.", now: "A quorum is eighteen members." }];
    expect(said(now, closed("Adopted as amended"))).toEqual(want);
    expect(said(now, closed("Already in the published text"))).toEqual(want);
    for (const note of ["Failed", "Not reached", undefined]) expect(said(now, closed(note))).toEqual([]);
  });

  test("says nothing where the text is as recommended, has not changed, or no longer has the passage", () => {
    expect(said(FIFTEEN, closed("Adopted as recommended"))).toEqual([]);
    expect(said(FIFTEEN.replace("in May", "in June"), closed("Adopted as recommended"))).toEqual([]);
    expect(said(OLD, closed("Adopted as recommended"))).toEqual([]);
    expect(said(OLD.replace("A quorum is ten members.\n\n", ""), closed("Adopted as amended"))).toEqual([]);
  });

  test("compares a new section with what stands at its place", () => {
    const add = (lines: string) => OLD.replace("## Dues", `${lines}\n\n## Dues`);
    const wording = {
      boundRev: 1,
      baseShas: { d: "old" },
      blanks: {},
      edits: { d: { baseSha: "old", edits: edited(add("Proxies count.")) } },
    };
    const p = closed("Adopted as amended", { statusHistory: [{ id: "1", status: "kept", boundRev: 1, wording }] });
    expect(said(add("Proxies count."), p)).toEqual([]);
    expect(said(add("Proxies never count."), p)).toEqual([{ docId: "d", recommended: "Proxies count.", now: "Proxies never count." }]);
  });

  test("compares by the outcome recorded last", () => {
    const later = { id: "3", event: "outcome", closes: "2", by: "C", date: "2027-06-01", note: "Adopted with changes" };
    const old = closed(undefined);
    const p = { ...old, stateHistory: [...old.stateHistory, later] } as SnapProposal;
    const now = OLD.replace("ten", "twelve");
    expect(said(now, old)).toEqual([]);
    expect(said(now, p)).toEqual([{ docId: "d", recommended: "A quorum is fifteen members.", now: "A quorum is twelve members." }]);
  });

  test("links what it was carried forward as, and shows the outcome without that clause", () => {
    expect(closeNoteText("Failed; carried forward as #41")).toBe("Failed");
    expect(closeNoteText("Carried forward as #41")).toBe("");
    const next = { id: "Z", number: 41, cycle: "2028", state: "open", stateHistory: [] } as unknown as SnapProposal;
    const old = closed("Failed; carried forward as #41");
    expect(closedWith(setOf(OLD, [old, next]), old)).toEqual({ note: "Failed", carried: next });
    // Not in this set: it is not named by its number.
    expect(closedWith(setOf(OLD, [old]), old)).toEqual({ note: "Failed; carried forward", carried: undefined });
    expect(closedWith(setOf(OLD), next)).toBeNull();
  });

  test("a carried proposal names the closed one it came from; an origin that only resembles one does not", () => {
    const old = closed("Failed");
    const from = (origin: string) => carriedFrom(setOf(OLD, [old]), { id: "Z", number: 41, origin } as unknown as SnapProposal);
    expect(from("Carried forward from #1 (A), 2027: Failed")).toBe(old);
    for (const origin of [
      "Carried forward from #9 (A), 2027",
      "Carried forward from #1 (B), 2027",
      "See: Carried forward from #1 (A), 2027",
      "2024 report",
    ])
      expect(from(origin)).toBeUndefined();
    expect(
      carriedFrom(setOf(OLD, [{ ...old, state: "open" }]), { origin: "Carried forward from #1 (A), 2027" } as SnapProposal),
    ).toBeUndefined();
  });
  test("wording stands in the adopted text whatever changed beside it, and whatever number a new section was given", () => {
    const decided = (edits: unknown) =>
      closed("Adopted as recommended", {
        statusHistory: [
          {
            id: "1",
            status: "kept",
            boundRev: 1,
            wording: { boundRev: 1, baseShas: { d: "old" }, blanks: {}, edits: { d: { baseSha: "old", edits } } },
          },
        ],
      });
    const end = splitlines(OLD).length;
    const p = decided([[end, end, ["", "### Proxies", "", "Proxies count."]]]);
    const held = (text: string) => recommendedInText(setOf(text, [p]), p);
    expect(held(OLD)).toBe(false);
    expect(held(`${OLD}\n### Sec. 3. Proxies\n\nProxies count.\n\nA line added beside it.\n`)).toBe(true);
    expect(differsFromRecommended(setOf(OLD, [p]), p)).toBe(true);
    expect(differsFromRecommended(setOf(`${OLD}\n### 2.5 Proxies\n\nProxies count.\n`, [p]), p)).toBe(false);
    // Wording that cannot be read is neither held nor said to differ.
    const unread = closed("Adopted as recommended", { statusHistory: [], edits: {} });
    expect(recommendedInText(setOf(OLD, [unread]), unread)).toBe(false);
    expect(differsFromRecommended(setOf(OLD, [unread]), unread)).toBe(false);
    const struck = decided([[end - 1, end, []]]);
    expect(recommendedInText(setOf(OLD, [struck]), struck)).toBe(false);
    expect(recommendedInText(setOf(splitlines(OLD).slice(0, -1).join("\n"), [struck]), struck)).toBe(true);
  });

  test("says in one line how it ended", () => {
    const set = (...ps: SnapProposal[]) => setOf(OLD, ps);
    const one = (p: SnapProposal) => endedWords(set(p), p);
    expect(one(closed("Failed."))).toBe("Closed with the 2027 cycle: Failed.");
    expect(one(closed(undefined))).toBe("Closed with the 2027 cycle. No outcome was recorded at the close.");
    expect(one(closed(undefined, { behind: { onto: "adopted", result: "empty" } }))).toContain("already in the adopted text");
    const parent = closed("Adopted as recommended", { id: "G" });
    const child = closed(undefined, { id: "G.a1", number: 2, parentId: "G", folded: true });
    expect(endedWords(set(parent, child), child)).toBe("Folded into #G, which ended: Adopted as recommended.");
    const taken = closed(takenNote("G"), { id: "G.a2", number: 3, parentId: "G" });
    expect(endedWords(set(parent, taken), taken)).toBe(
      "Closed with the 2027 cycle: its wording was taken into #G, which ended: Adopted as recommended.",
    );
    expect(one(closed("Adopted with changes: eighteen dollars instead of fifteen"))).toBe(
      "Closed with the 2027 cycle. Adopted with changes: eighteen dollars instead of fifteen.",
    );
    // A carried-to proposal that is not in the record is not named by its internal number.
    expect(one(closed("Carried forward as #41"))).toBe("Closed with the 2027 cycle: Carried forward.");
    expect(one(closed("Failed; carried forward as #41"))).toBe("Closed with the 2027 cycle: Failed; carried forward.");
  });

  test("shows letters where the stored note or origin holds numbers", () => {
    const next = [{ number: 41, id: "AA" }];
    expect(shownCarried("Failed; carried forward as #41", next)).toBe("Failed; carried forward as #AA");
    // One that cannot be found is not named by the stored number.
    expect(shownCarried("Carried forward as #7", next)).toBe("Carried forward");
    expect(shownCarried("Failed; carried forward as #7", next)).toBe("Failed; carried forward");
    expect(shownCarried("Carried forward from #28 (Y), 2027: Failed")).toBe("Carried forward from #Y (2027): Failed");
    expect(shownCarried("Carried forward from #28 (Y), 2027, report 2")).toBe("Carried forward from #Y (2027), report 2");
  });
});

test("a carried proposal's origin gives the reason of the hold that stood, as a sentence", () => {
  expect(heldFrom("Carried forward from #21 (S), 2027: Held over with the reason “Clashes with #O. Sam sorts the wording.”")).toBe(
    "Held over with the reason “Clashes with #O. Sam sorts the wording.”",
  );
  expect(heldFrom("Carried forward from #21 (S), 2027: Not reached")).toBe("");
  expect(heldFrom("Carried forward from #21 (S), 2027: Held over with the reason “Counsel”")).toBe("Held over with the reason “Counsel”.");
  expect(heldFrom(undefined)).toBe("");
});

describe("rewordedWhen", () => {
  const at = (rewordedAt?: string) => ({ rewordedAt }) as unknown as SnapProposal;
  afterEach(() => setZone());

  test("today, yesterday, then nothing; and nothing for wording never changed", () => {
    setZone("UTC");
    expect(rewordedWhen(at("2026-12-09T19:42:00Z"), "2026-12-09")).toBe("today");
    expect(rewordedWhen(at("2026-12-09T19:42:00Z"), "2026-12-10")).toBe("yesterday");
    expect(rewordedWhen(at("2026-12-09T19:42:00Z"), "2026-12-11")).toBeNull();
    expect(rewordedWhen(at(), "2026-12-09")).toBeNull();
  });

  test("a change dated ahead of the reader's own day reads as today", () => {
    setZone("UTC");
    expect(rewordedWhen(at("2026-12-10T00:01:00Z"), "2026-12-09")).toBe("today");
  });

  test("midnight is the instance's, not UTC's", () => {
    setZone("America/Los_Angeles");
    expect(rewordedWhen(at("2026-12-10T03:40:00Z"), "2026-12-09")).toBe("today");
    expect(rewordedWhen(at("2026-12-10T07:59:00Z"), "2026-12-10")).toBe("yesterday");
    expect(rewordedWhen(at("2026-12-10T08:01:00Z"), "2026-12-10")).toBe("today");
  });
});
