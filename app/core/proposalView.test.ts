import { describe, expect, test } from "vitest";
import {
  clashWords,
  competingChoices,
  decidedTitle,
  eligibleStatuses,
  heldOver,
  ballotLabel,
  histMeta,
  latestRecorded,
  onForNextCall,
  readersLine,
  withdrawLine,
  withdrawAsk,
  stateWords,
  closedWording,
  closedWith,
  closeNoteText,
  carriedFrom,
  outcomeText,
  placeToday,
  differsFromRecommended,
  endedWords,
  recommendedInText,
  shownCarried,
} from "./proposalView";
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

test("a history line lists who, when and which ballot, skipping what is missing", () => {
  expect(histMeta(entry({}))).toEqual([]);
  expect(histMeta(entry({ by: "Pat", ballot: "2" }))).toEqual(["Pat", "ballot 2"]);
  expect(histMeta(entry({ by: "Pat", ballot: "Email ballot 3" }))).toEqual(["Pat", "Email ballot 3"]);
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
  const mine = make({});
  make({ id: "1a", author: "Bo", parentId: "1" });
  const held = make({
    id: "2",
    author: "Bo",
    stateHistory: [{ id: "1", event: "held-over", by: "C", date: "2026-12-01", to: "2027-01-14", note: "numbers" }],
  });
  const considering = make({ id: "3", author: "Bo", locked: true });
  const decided = make({ id: "4", author: "Bo", locked: true, status: "kept", stateHistory: held.stateHistory });
  const restored = make({
    id: "5",
    author: "Bo",
    stateHistory: [...held.stateHistory, { id: "1", event: "restore", by: "C", date: "2026-12-02" }],
  });

  expect(onForNextCall(set, make({ id: "2a", parentId: "2" }))).toBe(true);
  expect(heldOver(set, held)).toEqual({ to: "2027-01-14", note: "numbers" });
  expect([decided, restored].map((p) => heldOver(set, p))).toEqual([null, null]);
  expect([mine, held, considering, decided, restored].map((p) => onForNextCall(set, p))).toEqual([false, true, true, false, false]);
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

test("latest recorded is the highest event id of any kind, whatever dates were given", () => {
  const set = { config: { statuses: [{ id: "adopted", label: "Adopted" }] } } as unknown as SetSnapshot;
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
  expect(label(held, voted)).toEqual(["7", "Held over", "2026-12-01"]);
  const fixed = make("5", {
    statusHistory: [entry({ id: "20", corrections: [{ id: "22", date: "2026-12-21" }] as unknown as StatusEntry["corrections"] })],
  });
  expect(label(held, fixed)).toEqual(["5", "Count corrected", "2026-12-21"]);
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

  test("finds the passage in the text as it stands today", () => {
    const now = `## New opening\n\nA line.\n\n${OLD}`;
    const at = placeToday(setOf(now), closed("Failed"))!;
    expect(splitlines(now)[at.line]).toBe("A quorum is ten members.");
  });
});
