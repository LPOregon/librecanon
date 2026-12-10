import { describe, expect, it } from "vitest";
import { listChanges } from "./listChanges";

const p = (id: string, status = "pending", state = "open") => ({ id, status, state }) as never;
const rows = (...proposals: unknown[]) => ({ proposals: proposals as never[] });

describe("listChanges", () => {
  it("is empty when nothing the list shows moved, or there is nothing to compare", () => {
    expect(listChanges(rows(p("1")), rows(p("1")))).toBe("");
    expect(listChanges(undefined, rows(p("1")))).toBe("");
  });
  it("names new proposals and changed statuses", () => {
    expect(listChanges(rows(p("1"), p("5")), rows(p("1"), p("5", "recommended"), p("6"), p("7")))).toBe(
      "2 new proposals, #5 changed status",
    );
    expect(listChanges(rows(p("1")), rows(p("1"), p("2")))).toBe("1 new proposal");
  });
  it("counts a withdrawal as a status change and sums a long run", () => {
    expect(listChanges(rows(p("1")), rows(p("1", "pending", "withdrawn")))).toBe("#1 changed status");
    const ids = ["1", "2", "3", "4"];
    expect(listChanges(rows(...ids.map((i) => p(i))), rows(...ids.map((i) => p(i, "no"))))).toBe("4 proposals changed status");
  });
});
