import { describe, expect, it } from "vitest";
import { hashFor, landsItself, parseHash, screenOf, type Route } from "./route";

describe("parseHash", () => {
  it("fails closed on malformed percent sequences", () => {
    expect(parseHash("#/birthday-party/combine?sel=%")).toEqual({ kind: "combine", set: "birthday-party", sel: { ids: [], blanks: {} } });
  });
});

it("rejects reserved and empty blank keys with null-prototype dictionaries", () => {
  const query = [
    "blank.4.1.X=10",
    "blank.4.2.X=20",
    "blank.__proto__.X=x",
    "blank.constructor.X=x",
    "blank.prototype.X=x",
    "blank.ok.__proto__=x",
    "blank.ok.constructor=x",
    "blank.ok.prototype=x",
    "blank..X=x",
    "blank.ok.=x",
    "blank.4..1.X=x",
  ].join("&");
  const route = parseHash(`#/birthday-party/combine?${query}`);
  if (route.kind !== "combine") throw new Error("wrong route");
  expect(Object.getPrototypeOf(route.sel.blanks)).toBeNull();
  expect(Object.keys(route.sel.blanks)).toEqual(["4.1", "4.2"]);
  expect(Object.getPrototypeOf(route.sel.blanks["4.1"])).toBeNull();
  expect(route.sel.blanks["4.1"]!.X).toBe("10");
  expect(route.sel.blanks["4.2"]!.X).toBe("20");
});

describe("Proposals route owns its selection", () => {
  it("round-trips a link to the pending filter", () => {
    const hash = "#/birthday-party?filter=pending";
    expect(parseHash(hash)).toMatchObject({ kind: "set", filter: "pending" });
    expect(hashFor(parseHash(hash))).toBe(hash);
  });
  it("parses ?sel= on the set route, empty when absent", () => {
    expect(parseHash("#/birthday-party?sel=2,3")).toEqual({ kind: "set", set: "birthday-party", sel: { ids: ["2", "3"], blanks: {} } });
    expect(parseHash("#/birthday-party")).toEqual({ kind: "set", set: "birthday-party", sel: { ids: [], blanks: {} } });
  });
  it("round-trips order, blanks and present through the set route", () => {
    const h = "#/birthday-party?sel=2,3&order=2>3&blank.2.X=10&present=1";
    expect(hashFor(parseHash(h))).toBe(h);
  });
  it("writes no query for an empty selection and keeps the bare combine form", () => {
    expect(hashFor({ kind: "set", set: "birthday-party", sel: { ids: [], blanks: {} } })).toBe("#/birthday-party");
    expect(hashFor({ kind: "set", set: "birthday-party" })).toBe("#/birthday-party");
    expect(hashFor({ kind: "combine", set: "birthday-party", sel: { ids: [], blanks: {} } })).toBe("#/birthday-party/combine?sel=");
  });
});

it("round-trips a Combined passage alongside all selection choices", () => {
  const hash = "#/birthday-party/combine?sel=2,4.2&order=2>4.2&blank.4.2.X=10&present=1&passage=bylaws:42";
  const route = parseHash(hash);
  expect(route).toMatchObject({ kind: "combine", passage: { doc: "bylaws", line: 42 } });
  expect(hashFor(route)).toBe(hash);
  expect(landsItself(route)).toBe(true);
  expect(landsItself(parseHash("#/birthday-party/combine?sel=2,4.2"))).toBe(false);
  expect(parseHash("#/birthday-party/combine?sel=2&passage=bylaws:-1")).not.toHaveProperty("passage");
});

it("`#/<set>/people` is the set's People page, not the Proposals list", () => {
  expect(parseHash("#/birthday-party/people")).toEqual({ kind: "people", set: "birthday-party" });
  expect(hashFor({ kind: "people", set: "birthday-party" })).toBe("#/birthday-party/people");
});

it("`#/admin` is the instance page, and `#/<set>/admin` is still a set's", () => {
  expect(parseHash("#/admin")).toEqual({ kind: "instance" });
  expect(hashFor({ kind: "instance" })).toBe("#/admin");
  expect(parseHash("#/birthday-party/admin")).toEqual({ kind: "admin", set: "birthday-party" });
});

it("`#/admin/setup` is the page that sets a set up from a PDF, and no set's page", () => {
  expect(parseHash("#/admin/setup")).toEqual({ kind: "setup" });
  expect(hashFor({ kind: "setup" })).toBe("#/admin/setup");
  expect(parseHash("#/birthday-party/setup")).toMatchObject({ kind: "set", set: "birthday-party" });
});

it("`#/<set>/reports` is the Reports screen and round-trips", () => {
  expect(parseHash("#/birthday-party/reports")).toEqual({ kind: "reports", set: "birthday-party" });
  expect(hashFor({ kind: "reports", set: "birthday-party" })).toBe("#/birthday-party/reports");
});

it("round-trips the stable committee idea link", () => {
  const ideaId = "82468298-f890-4fd7-9b51-52c97dab8aba";
  const hash = `#/birthday-party/idea/${ideaId}`;
  expect(parseHash(hash)).toEqual({ kind: "idea", set: "birthday-party", ideaId });
  expect(hashFor(parseHash(hash))).toBe(hash);
});

it("round-trips permanent editions, latest, and two-edition comparisons", () => {
  for (const hash of [
    "#/birthday-party/reports/draft-1",
    "#/birthday-party/reports/latest",
    "#/birthday-party/reports/supplement-1?view=complete",
    "#/birthday-party/reports/compare/draft-1/final",
    "#/birthday-party/reports?sel=2&blank.2.X=10",
  ]) {
    expect(hashFor(parseHash(hash))).toBe(hash);
  }
});

describe("proposal activity", () => {
  it("parses and writes the Report explanation landing, and drops an unknown section", () => {
    const route = parseHash("#/birthday-party/p/2?activity=explanation");
    expect(route).toEqual({ kind: "proposal", set: "birthday-party", id: "2", activity: "explanation" });
    expect(hashFor(route)).toBe("#/birthday-party/p/2?activity=explanation");
    expect(parseHash("#/birthday-party/p/2?activity=nope")).toEqual({ kind: "proposal", set: "birthday-party", id: "2" });
  });
});

describe("text route view and note", () => {
  it("round-trips a line, the adopted-only view and an open note", () => {
    const hash = "#/s/text/rules?line=4&view=adopted&note=4.2";
    const route = parseHash(hash);
    expect(route).toMatchObject({ kind: "text", set: "s", doc: "rules", line: 4, view: "adopted", note: "4.2" });
    expect(hashFor(route)).toBe(hash);
  });

  it("ignores an unknown view, a note that is not a proposal id and an old selection", () => {
    expect(parseHash("#/s/text?view=other&note=<x>&sel=2")).toEqual({ kind: "text", set: "s" });
  });
});

describe("screens", () => {
  const screen = (hash: string) => screenOf(parseHash(hash));

  it("a selection, a document, a line or a section stays on the same screen", () => {
    expect(screen("#/s?sel=2")).toBe(screen("#/s"));
    expect(screen("#/s/text/rules?line=4")).toBe(screen("#/s/text"));
    expect(screen("#/s/text?sel=2")).toBe(screen("#/s/text"));
    expect(screen("#/s/p/2?activity=comments")).toBe(screen("#/s/p/2"));
    expect(screen("#/s/reports?sel=2")).toBe(screen("#/s/reports"));
  });

  it("another proposal, ruleset or edition is another screen", () => {
    expect(screen("#/s/p/2")).not.toBe(screen("#/s/p/3"));
    expect(screen("#/s")).not.toBe(screen("#/t"));
    expect(screen("#/s/reports/latest")).not.toBe(screen("#/s/reports"));
  });

  it("a link to a section, a line or an edition lands itself", () => {
    for (const hash of ["#/s/p/2?activity=explanation", "#/s/text/rules?line=4", "#/s/reports/latest", "#/s/reports/compare/a/b"]) {
      expect(landsItself(parseHash(hash)), hash).toBe(true);
    }
    for (const hash of ["#/s", "#/s/p/2", "#/s/text", "#/s/reports"]) expect(landsItself(parseHash(hash)), hash).toBe(false);
  });
});

it("a glance flag rides in the URL only", () => {
  const route: Route = { kind: "combine", set: "birthday-party", sel: { ids: ["G", "1a"], blanks: {} }, glance: true };
  expect(hashFor(route)).toBe("#/birthday-party/combine?sel=G,1a&glance=1");
  expect(parseHash(hashFor(route))).toEqual(route);
  expect(parseHash("#/birthday-party/combine?sel=G")).not.toHaveProperty("glance");
});

describe("the place of a copied link", () => {
  it("goes through the address and back, in any script", () => {
    for (const at of ["shared-places.bikes", "règles.été", "住宅.犬"]) {
      const route = { kind: "text", set: "s", doc: "rules", line: 62, at, view: "adopted" } as const;
      expect(parseHash(hashFor(route))).toEqual(route);
    }
  });
  it("is left out where it could be no heading, and the line still opens", () => {
    for (const at of ["", "a b", "<x>", "a".repeat(251), "%E0%A4%A"])
      expect(parseHash(`#/s/text/rules?line=4&at=${at}`)).toEqual({ kind: "text", set: "s", doc: "rules", line: 4 });
  });
});
