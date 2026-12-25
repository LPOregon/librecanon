import { expect, test } from "vitest";
import { mentionQuery, mentionsIn, mentionToast, namesReader, pickMention, type Person } from "./mentions";

const people: Person[] = [
  { name: "Wren Ashby", role: "member" },
  { name: "Nat", role: "chair" },
];

test("a mention is @ plus a whole roster name or chair, after white space; the longest name wins", () => {
  expect(mentionsIn("Ask @Wren Ashby and @chair", people)).toEqual(["Wren Ashby", "chair"]);
  const nested = [...people, { name: "Wren Ash", role: "member" }, { name: "Wren", role: "member" }];
  expect(mentionsIn("Ask @Wren Ashby and @chair", nested)).toEqual(["Wren Ashby", "chair"]);
  expect(mentionsIn("me@Wren Ashby", people)).toEqual([]);
  expect(mentionsIn("@Wren Ashbyfoo @wren ashby @chairs @Natalie", people)).toEqual([]);
  expect(mentionsIn("@Wren Ashby's, @Nat.\n@Wren Ashby", people)).toEqual(["Wren Ashby", "Nat"]);
  expect(mentionsIn("@J. (Jo) [x] and @Jx", [{ name: "J. (Jo) [x]" }])).toEqual(["J. (Jo) [x]"]);
});

test("a reader is named by their own name, or by @chair when they chair", () => {
  expect(namesReader("@chair look", { name: "Nat", role: "chair" }, [])).toBe(true);
  expect(namesReader("@chair look", { name: "Nat", role: "member" }, [])).toBe(false);
  expect(namesReader("@Nat look", { name: "Nat", role: undefined }, [])).toBe(true);
  expect(namesReader("@Wren Ashby look", { name: "Wren Ash", role: "member" }, [])).toBe(false);
  expect(namesReader("@chair look", { name: "chair", role: "member" }, [])).toBe(false);
});

test("the name being typed at the caret is found, and picking one replaces it", () => {
  expect(mentionQuery("see @Wr", 7)).toEqual({ from: 4, query: "Wr" });
  expect(mentionQuery("@Wren As", 8)).toEqual({ from: 0, query: "Wren As" });
  expect(["a@Wr", "@ Wr", "@Wr\nx", "none"].map((t) => mentionQuery(t, t.length))).toEqual([null, null, null, null]);
  expect(mentionQuery("@Wr", 0)).toBeNull();
  expect(pickMention("see @Wr", { from: 4, query: "Wr" }, "Wren Ashby")).toEqual({ text: "see @Wren Ashby ", caret: 16 });
  expect(pickMention("@Wr now", { from: 0, query: "Wr" }, "Wren Ashby")).toEqual({ text: "@Wren Ashby now", caret: 12 });
});

test("a longer name on the roster is not the reader whose name starts it", () => {
  const people = [{ name: "Ann" }, { name: "Ann Lee" }];
  expect(namesReader("@Ann Lee see this", { name: "Ann", role: "member" }, people)).toBe(false);
  expect(namesReader("@Ann Lee see this", { name: "Ann Lee", role: "member" }, people)).toBe(true);
});

test("the toast joins the names and leaves out the author", () => {
  expect(mentionToast(["Wren Ashby", "chair", "Nat"], "Nat")).toBe(
    "Wren Ashby and the chair will find this under Waiting for you the next time they open the document.",
  );
  expect(mentionToast(["chair"], "Nat")).toMatch(/^The chair will/);
  expect(mentionToast(["Nat"], "Nat")).toBeNull();
});
