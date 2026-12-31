import { describe, expect, it } from "vitest";
import { composeDocument } from "./admin";
import { configId, storedAdopted } from "./adminFiles";

describe("the set a config.yml names", () => {
  it.each([
    ["a plain id", "v: 2\nid: birthday-party\n", "birthday-party"],
    ["a quoted key", '"id": birthday-party\nv: 2\n', "birthday-party"],
    ["a quoted id with a comment", 'v: 2\nid: "birthday-party" # the party\n', "birthday-party"],
    ["one mapping on one line", "{ v: 2, id: birthday-party }", "birthday-party"],
    ["an id below another key only", "v: 2\ndocuments:\n  - id: bylaws\n", undefined],
    ["an id inside a block of text", "v: 2\nname: |\n  x\n  id: other\nid: birthday-party\n", "birthday-party"],
    ["a number", "id: 7\n", undefined],
    ["no YAML at all", "id: [\n", undefined],
    ["an empty file", "", undefined],
  ])("reads %s", (_, config, id) => {
    expect(configId(config)).toBe(id);
  });
});

describe("when and by whom a stored text was adopted", () => {
  it("reads the line an import wrote", () => {
    const line = 'Special meeting, 12 December: "corrected" copy';
    expect(storedAdopted(composeDocument({ front: [], text: "A.\n" }, "---\ntitle: T\n---\nB.\n", line))).toBe(line);
  });
  it("reads a bare date as it is written, and nothing where the text does not say", () => {
    expect(storedAdopted("---\nadopted: 2026-12-12\n---\nA.\n")).toBe("2026-12-12");
    expect(storedAdopted("---\ntitle: T\n---\nadopted: no\n")).toBe("");
    expect(storedAdopted("adopted: 2026\n")).toBe("");
  });
});
