import { expect, it } from "vitest";
import {
  carriedUnticks,
  findThroughout,
  hitsIn,
  inPlace,
  replaceHits,
  replaceRows,
  sameRows,
  type Query,
  type Searched,
} from "./throughout";

const q = (find: string, to = "", anyCase = false): Query => ({ find, to, anyCase });
const at = (line: string, query: Query) => hitsIn(line, query).map((h) => h.at);
const swap = (line: string, find: string, to: string, anyCase = false) => {
  const query = q(find, to, anyCase);
  return replaceHits(line, hitsIn(line, query), query);
};
const doc = (lines: string[], over: Partial<Searched> = {}): Searched => ({
  id: "bylaws",
  lines,
  structure: undefined,
  boxes: [],
  held: [],
  ...over,
});

it("finds whole words, a hyphen or an apostrophe ending one", () => {
  expect(at("Chairman", q("Chair"))).toEqual([]);
  expect(at("The Vice-Chair and the Chair's aide.", q("Chair"))).toEqual([9, 23]);
  expect(at("_Chair_ and **Chair**", q("Chair"))).toEqual([1, 14]);
  expect(at("Éclair clair", q("clair"))).toEqual([7]);
  expect(at("The Chair calls. Ask the Chair", q("Chair"))).toEqual([4, 25]);
  expect(at("None here.", q("Chair"))).toEqual([]);
});

it("minds capitals unless told not to", () => {
  expect(at("Members and members", q("members"))).toEqual([12]);
  expect(at("Members and members", q("members", "", true))).toEqual([0, 12]);
});

it("reads the words as typed, not as a pattern, and nothing typed finds nothing", () => {
  expect(at("Dues (a) and a.", q("(a)"))).toEqual([5]);
  expect(at("axb a.b", q("a.b"))).toEqual([4]);
  expect(at("Dues are 5% of it", q("%"))).toEqual([10]);
  expect(at("anything", q("  "))).toEqual([]);
  expect(swap("The Chair.", "Chair", "$& $1")).toBe("The $& $1.");
});

it("leaves a heading's number, a blank's marker and a link's address alone", () => {
  expect(at("### Section 7. Section duties", q("Section"))).toEqual([15]);
  expect(at("Pay [[Dues]] as Dues", q("Dues"))).toEqual([16]);
  expect(at("See [Dues](https://x.org/Dues) and Dues", q("Dues"))).toEqual([5, 35]);
});

it("follows each hit's capital when capitals are ignored", () => {
  expect(swap("The chairman and the Chairman.", "Chairman", "Chair", true)).toBe("The chair and the Chair.");
  expect(swap("Members vote. The members agree.", "members", "delegates", true)).toBe("Delegates vote. The delegates agree.");
  // The two typed phrases differ in it themselves: that is the change asked for.
  expect(swap("The board and the Board.", "board", "Board of Directors", true)).toBe("The Board of Directors and the Board of Directors.");
  expect(swap("the national committee", "National Committee", "LNC", true)).toBe("the LNC");
});

it("keeps the capital that opens a sentence", () => {
  expect(swap("Chairman presides. Chairman votes, and Chairman signs.", "Chairman", "the chair")).toBe(
    "The chair presides. The chair votes, and the chair signs.",
  );
  expect(swap("(a) Chairman presides.", "Chairman", "the chair")).toBe("(a) The chair presides.");
  expect(swap("(a) chairman;", "chairman", "chair")).toBe("(a) chair;");
});

it("does not match across a line", () => {
  expect(findThroughout(doc(["## Art. I", "", "Ask the Party", "Chair first."]), q("Party Chair"))).toEqual([]);
});

const LINES = ["# Bylaws", "", "## Article I. Secretary", "", "The Secretary writes.", "The Secretary files.", "", "Another Secretary."];

it("lists every place under its heading, with the paragraph or the heading to open for it", () => {
  const rows = findThroughout(doc(LINES), q("Secretary", "Clerk"));
  expect(rows.map((r) => [r.line, r.under, r.open])).toEqual([
    [2, "Article I. Secretary", { start: 2, end: 3, rename: true }],
    [4, "Article I. Secretary", { start: 4, end: 6 }],
    [5, "Article I. Secretary", { start: 4, end: 6 }],
    [7, "Article I. Secretary", { start: 7, end: 8 }],
  ]);
  expect(rows.every((r) => !r.why)).toBe(true);
  expect(replaceRows(LINES, rows.slice(1, 3), q("Secretary", "Clerk"))).toEqual([
    ...LINES.slice(0, 4),
    "The Clerk writes.",
    "The Clerk files.",
    ...LINES.slice(6),
  ]);
});

it("searches what is typed in an open box, not the lines it replaces", () => {
  const boxes = [{ key: 3, start: 4, end: 6, text: "The Clerk writes.\n\nThe Secretary reads.", heading: "" }];
  const rows = findThroughout(doc(LINES, { boxes }), q("Secretary"));
  expect(rows.map((r) => [r.line, r.box])).toEqual([
    [2, undefined],
    [2, { key: 3, field: "text" }],
    [7, undefined],
  ]);
});

it("says why a place cannot be taken: held lines, words put back, words that already read so", () => {
  const held = [{ start: 4, end: 5, why: "Unsent words." }];
  // The whole paragraph is what would be opened, so its other sentence is held too.
  expect(findThroughout(doc(LINES, { held }), q("Secretary")).map((r) => r.why)).toEqual([
    undefined,
    "Unsent words.",
    "Unsent words.",
    undefined,
  ]);
  const back = [{ start: 7, end: 8, why: "Removed.", words: ["The old Secretary.", "And the Secretary."] }];
  expect(
    findThroughout(doc(LINES, { held: back }), q("Secretary"))
      .map((r) => [r.text, r.why])
      .slice(3),
  ).toEqual([
    ["The old Secretary.", "Removed."],
    ["And the Secretary.", "Removed."],
  ]);
  const board = doc(["## Art. I", "", "The Board of Directors and the Board."]);
  expect(findThroughout(board, q("Board", "Board of Directors")).map((r) => !!r.why)).toEqual([true, false]);
  expect(findThroughout(board, q("Board", "Board")).every((r) => r.why)).toBe(true);
  expect(findThroughout(doc(["The Vice-Chair and the Chair."]), q("Chair", "Vice-Chair")).map((r) => !!r.why)).toEqual([true, false]);
});

it("finds either apostrophe and any double quote, and answers in the hit's apostrophe", () => {
  expect(at("The Chair’s aide", q("Chair's"))).toEqual([4]);
  expect(at("The Chair's aide", q("Chair’s"))).toEqual([4]);
  expect(at("The “Board” meets", q('"Board"'))).toEqual([4]);
  expect(swap("The Chair’s aide", "Chair's", "Clerk's")).toBe("The Clerk’s aide");
});

it("finds words in parentheses that only follow a bracket", () => {
  expect(at("[sic](the Secretary)", q("Secretary"))).toEqual([10]);
  expect(at('[x](https://x.org/a "Secretary") Secretary', q("Secretary"))).toEqual([33]);
});

it("answers capitals with capitals, and a name on small letters with small letters", () => {
  expect(swap("DUTIES OF THE CHAIRMAN", "Chairman", "Chair", true)).toBe("DUTIES OF THE CHAIR");
  expect(swap("the national chairman", "National Chairman", "National Chair", true)).toBe("the national chair");
  expect(swap("the chairman", "Chairman", "Presiding Officer", true)).toBe("the presiding officer");
  // Not a title: only the first letter follows.
  expect(swap("the chairman", "Chairman", "Chair of the Party", true)).toBe("the chair of the Party");
});

it("keeps the capital of a heading's first word", () => {
  expect(swap("## Secretary", "Secretary", "clerk")).toBe("## Clerk");
  expect(swap("### Section 7: Secretary", "Secretary", "clerk")).toBe("### Section 7: Clerk");
});

it("does not double a phrase that stands there in other capitals", () => {
  const rows = findThroughout(doc(["The board of directors meets."]), q("board", "Board of Directors"));
  expect(rows.map((r) => r.why)).toEqual(["Already reads this way."]);
});

it("replaces and compares a very long line of many hits", () => {
  const line = "Chair ".repeat(20000);
  const query = q("Chair", "Clerk");
  const rows = findThroughout(doc([line]), query);
  expect(sameRows(rows, findThroughout(doc([line]), query))).toBe(true);
  expect(replaceRows([line], rows, query)[0]).toBe("Clerk ".repeat(20000));
});

it("keeps a place unticked as words are typed before it or it moves into a box, and tells two alike apart", () => {
  const query = q("Secretary", "Clerk");
  const before = findThroughout(doc(LINES), query);
  const typed = findThroughout(doc(["# Bylaws", "", "## Article I. Secretary", "", "Now the Secretary writes.", ...LINES.slice(5)]), query);
  expect([...carriedUnticks(before, new Set([before[1]!.id]), typed)]).toEqual([typed[1]!.id]);
  const boxes = [{ key: 3, start: 4, end: 6, text: "Now The Secretary writes. The Secretary files.", heading: "" }];
  const boxed = findThroughout(doc(LINES, { boxes }), query);
  expect([...carriedUnticks(before, new Set([before[2]!.id]), boxed)]).toEqual([boxed[2]!.id]);
  const twice = findThroughout(doc(["The Secretary signs.", "", "The Secretary signs."]), query);
  expect([...carriedUnticks(twice, new Set([twice[1]!.id]), twice)]).toEqual([twice[1]!.id]);
});

it("pairs the places that have not moved before looking for the one that did", () => {
  const query = q("Secretary", "Clerk");
  const find = (...lines: string[]) => findThroughout(doc(lines), query);
  const two = find("Notify the Secretary by mail.", "", "The minutes go to the Secretary at once.");
  // The unticked word is typed away: the other place is not unticked in its stead.
  const gone = find("Notify the Clerk by mail.", "", "The minutes go to the Secretary at once.");
  expect([...carriedUnticks(two, new Set([two[0]!.id]), gone)]).toEqual([]);
  const alike = find("Ask the Secretary.", "", "Ask the Secretary.");
  const moved = find("Always ask the Secretary.", "", "Ask the Secretary.");
  expect([...carriedUnticks(alike, new Set([alike[0]!.id]), moved)]).toEqual([moved[0]!.id]);
  // Both move down a line: the order tells them apart.
  const down = find("New.", "", "Ask the Secretary.", "", "Ask the Secretary.");
  expect([...carriedUnticks(alike, new Set([alike[1]!.id]), down)]).toEqual([down[1]!.id]);
});

it("keeps a title's small words from deciding, and an abbreviation's capitals to itself", () => {
  expect(swap("the executive board", "Executive Board", "Board of Directors", true)).toBe("the board of directors");
  expect(swap("Ask the LNC.", "lnc", "national committee", true)).toBe("Ask the national committee.");
  expect(swap("## ARTICLE V. THE LNC", "lnc", "national committee", true)).toBe("## ARTICLE V. THE NATIONAL COMMITTEE");
});

it("says what a row's words will read as, capitals and apostrophe included", () => {
  const rows = findThroughout(doc(["Elect the national chairman. Chairman's term is a year."]), q("Chairman", "Chair", true));
  expect(rows.map((r) => inPlace(r, q("Chairman", "Chair", true)))).toEqual(["chair", "Chair"]);
});
