import { describe, expect, it } from "vitest";
import { fmtDate } from "./format";

describe("fmtDate", () => {
  it("prints a date-time as day, short month, year", () => {
    expect(fmtDate("2026-11-09T14:02:00Z")).toBe("9 Nov 2026");
  });
  it("prints a plain date without shifting the day", () => {
    expect(fmtDate("2026-11-08")).toBe("8 Nov 2026");
  });
  it("returns what it cannot parse", () => {
    expect(fmtDate("after the convention")).toBe("after the convention");
    expect(fmtDate("")).toBe("");
  });
});
