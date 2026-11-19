import { describe, expect, it } from "vitest";
import type { SnapProposal } from "./snapshot";
import { closeSelection } from "./select";
import { hashFor, parseHash } from "./route";
const p = (id: string, parentId?: string) => ({ id, parentId }) as SnapProposal;
describe("closeSelection", () => {
  it("drops a redundant ancestor, keeps the child", () => {
    const byId = new Map([["4.0", p("4.0")], ["4.0.a1", p("4.0.a1", "4.0")]]);
    expect(closeSelection(byId, ["4.0", "4.0.a1"])).toEqual(["4.0.a1"]);
  });
  it("pulls in an unselected ancestor", () => {
    const byId = new Map([["4.0", p("4.0")], ["4.0.a1", p("4.0.a1", "4.0")]]);
    expect(closeSelection(byId, ["4.0.a1"])).toEqual(["4.0", "4.0.a1"]);
  });
});
it("selection URL round-trips", () => {
  const h = "#/lpo/combine?sel=2,3,4.2&order=2>9&blank.4.1.X=10";
  expect(hashFor(parseHash(h))).toBe(h);
});
