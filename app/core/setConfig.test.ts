import { expect, it } from "vitest";
import { validateSetConfig } from "./setConfig";

it("refuses a convention date that is not on the calendar", () => {
  const said = (date: string) => JSON.stringify(validateSetConfig({ v: 2, convention: { name: "Meeting", date } }));
  expect(said("2027-02-30")).toContain("convention must be");
  expect(said("2027-02-28")).not.toContain("convention must be");
});
