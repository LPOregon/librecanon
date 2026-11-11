import { describe, expect, it } from "vitest";
import { parseHash } from "./route";

describe("parseHash", () => {
  it("fails closed on malformed percent sequences", () => {
    expect(parseHash("#/lpo/combine?sel=%")).toEqual({ kind: "combine", set: "lpo", sel: { ids: [], blanks: {} } });
  });
});
