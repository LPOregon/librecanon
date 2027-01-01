import { afterEach, describe, expect, it } from "vitest";
import {
  addDays,
  dayOf,
  DOT,
  fmtDate,
  fmtDateTime,
  fmtLocalDate,
  fmtRelative,
  fmtTime,
  recordHeader,
  setZone,
  today,
  unbroken,
  upcomingConvention,
  goToLine,
  nextStepLine,
} from "./format";

afterEach(() => setZone());

describe("the instance's zone", () => {
  const evening = "2026-12-10T03:40:00Z"; // 9 Dec, 19:40 in Los Angeles
  it("decides which day a moment falls on, everywhere a bare date is made from a time", () => {
    setZone("America/Los_Angeles");
    expect(dayOf(evening)).toBe("2026-12-09");
    expect(dayOf(new Date(evening))).toBe("2026-12-09");
    expect([fmtDate(evening), fmtLocalDate(evening)]).toEqual(["9 Dec 2026", "9 Dec 2026"]);
    setZone("Pacific/Kiritimati");
    expect(dayOf(evening)).toBe("2026-12-10");
    setZone("Etc/GMT+12");
    expect(dayOf(evening)).toBe("2026-12-09");
  });
  it("leaves a time of day on the reader's clock, and a calendar date as it is", () => {
    const own = [fmtLocalDate(evening, true), fmtTime(evening)];
    setZone("Pacific/Kiritimati");
    expect([fmtLocalDate(evening, true), fmtTime(evening)]).toEqual(own);
    expect(own[1]).toMatch(/^\d\d:\d\d$/);
    setZone("America/Los_Angeles");
    expect([dayOf("2026-11-08"), fmtDate("2026-11-08"), fmtLocalDate("2026-11-08")]).toEqual(["2026-11-08", "8 Nov 2026", "2026-11-08"]);
  });
  it("is the reader's own where none is set, or where this browser does not know it", () => {
    const own = dayOf(evening);
    const d = new Date(evening);
    expect(own).toBe(`2026-12-${String(d.getDate()).padStart(2, "0")}`);
    setZone("America/Los_Angeles");
    expect(() => setZone("Mars/Base")).not.toThrow();
    expect(dayOf(evening)).toBe(own);
    expect(today()).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
  it("counts days across a clock change and a year's end", () => {
    setZone("America/Los_Angeles");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
  });
});

describe("fmtDate", () => {
  it("prints a date-time as day, short month, year", () => {
    const d = new Date("2026-11-09T12:00:00Z"); // shown in the reader's timezone, so build the expectation locally
    expect(fmtDate("2026-11-09T12:00:00Z")).toBe(`${d.getDate()} Nov ${d.getFullYear()}`);
  });
  it("prints a plain date without shifting the day", () => {
    expect(fmtDate("2026-11-08")).toBe("8 Nov 2026");
  });
  it("returns what it cannot parse", () => {
    expect(fmtDate("after the convention")).toBe("after the convention");
    expect(fmtDate("")).toBe("");
  });
});

describe("fmtDateTime", () => {
  it("adds the UTC time", () => expect(fmtDateTime("2026-11-09T14:02:00Z")).toBe("9 Nov 2026, 14:02 UTC"));
  it("passes through junk and empty", () => {
    expect(fmtDateTime("soon")).toBe("soon");
    expect(fmtDateTime("")).toBe("");
  });
});

describe("fmtRelative", () => {
  const now = Date.parse("2026-11-19T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  it("counts up from minutes to days, switching at the exact boundaries", () => {
    expect(fmtRelative(ago(30_000), now)).toBe("just now");
    expect(fmtRelative(ago(MIN), now)).toBe("1 minute ago");
    expect(fmtRelative(ago(59 * MIN), now)).toBe("59 minutes ago");
    expect(fmtRelative(ago(60 * MIN), now)).toBe("1 hour ago");
    expect(fmtRelative(ago(23 * HOUR), now)).toBe("23 hours ago");
    expect(fmtRelative(ago(24 * HOUR), now)).toBe("1 day ago");
    expect(fmtRelative(ago(2 * DAY), now)).toBe("2 days ago");
  });
  it("shows relative text for the last week only (DESIGN §10)", () => {
    expect(fmtRelative(ago(7 * DAY - MIN), now)).toBe("6 days ago");
    expect(fmtRelative(ago(7 * DAY), now)).toBe(fmtDate(ago(7 * DAY)));
  });
  it("tolerates a client clock a little behind the server", () => {
    expect(fmtRelative(new Date(now + 30_000).toISOString(), now)).toBe("just now");
    expect(fmtRelative(new Date(now + 6 * MIN).toISOString(), now)).toBe(fmtDate(new Date(now + 6 * MIN).toISOString()));
  });
  it("passes unparseable text through", () => expect(fmtRelative("later", now)).toBe("later"));
});

describe("upcomingConvention", () => {
  it("counts from the day it is given", () => {
    const config = { convention: { name: "C", date: "2001-05-01" } };
    expect(upcomingConvention(config, "2001-05-01")).toEqual(config.convention);
    expect(upcomingConvention(config, "2001-05-02")).toBeNull();
  });
});

describe("recordHeader", () => {
  it("names the organization, the set and a convention still ahead, without repeating a name", () => {
    const config = { name: "Platform Committee", convention: { name: "Spring Convention", date: "2999-03-12" } };
    expect(recordHeader("The Party", config)).toBe("The Party · Platform Committee · Spring Convention, 12 Mar 2999");
    expect(recordHeader("Platform Committee", config)).toBe("Platform Committee · Spring Convention, 12 Mar 2999");
  });
  it("leaves out an unset organization and a convention that has passed", () => {
    expect(recordHeader(undefined, { name: "Platform Committee", convention: { name: "Old", date: "2000-01-01" } })).toBe(
      "Platform Committee",
    );
  });
});

it("names the meeting a recommendation goes to as a sentence does", () => {
  const to = (name: string) => ({ convention: { name, date: "2027-05-01" } });
  expect(goToLine(to("Annual Members' Meeting"), "2027-01-01")).toBe(
    "The committee’s recommendations go to the Annual Members' Meeting on 1 May 2027.",
  );
  expect(nextStepLine(to("the 2027 convention"), "2027-01-01")).toBe(
    "Next: the committee decides, then it can go to the 2027 convention on 1 May 2027.",
  );
  expect([goToLine({}), nextStepLine(to("X"), "2027-05-02")]).toEqual(["", ""]);
});

describe("unbroken", () => {
  it("holds a dot to the words either side", () => {
    expect(unbroken("Bylaws · Article II · Membership")).toBe(`Bylaws${DOT}Article II${DOT}Membership`);
  });
  it("keeps a date, an article and a section number whole", () => {
    expect(unbroken("Art. III §4, 9 Dec 2026, 30 Sept 2026")).toBe("Art.\u00a0III\u00a0§4, 9\u00a0Dec\u00a02026, 30\u00a0Sept\u00a02026");
  });
  it("keeps a heading word with its number", () =>
    expect(unbroken("5. Training and Events Policy 5.3; Policies 1.2")).toBe("5. Training and Events Policy\u00a05.3; Policies\u00a01.2"));
  it("leaves other words as they are", () => expect(unbroken("2 Mayors in 2027")).toBe("2 Mayors in 2027"));
});
