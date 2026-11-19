import { describe, expect, it } from "vitest";
import { parseHash } from "./route";

describe("parseHash", () => {
  it("fails closed on malformed percent sequences", () => {
    expect(parseHash("#/lpo/combine?sel=%")).toEqual({ kind: "combine", set: "lpo", sel: { ids: [], blanks: {} } });
  });
});

it("rejects reserved and empty blank keys with null-prototype dictionaries", () => {
  const query = [
    "blank.4.1.X=10", "blank.4.2.X=20", "blank.__proto__.X=x",
    "blank.constructor.X=x", "blank.prototype.X=x", "blank.ok.__proto__=x",
    "blank.ok.constructor=x", "blank.ok.prototype=x", "blank..X=x",
    "blank.ok.=x", "blank.4..1.X=x",
  ].join("&");
  const route = parseHash(`#/lpo/combine?${query}`);
  if (route.kind !== "combine") throw new Error("wrong route");
  expect(Object.getPrototypeOf(route.sel.blanks)).toBeNull();
  expect(Object.keys(route.sel.blanks)).toEqual(["4.1", "4.2"]);
  expect(Object.getPrototypeOf(route.sel.blanks["4.1"])).toBeNull();
  expect(route.sel.blanks["4.1"]!.X).toBe("10");
  expect(route.sel.blanks["4.2"]!.X).toBe("20");
});
