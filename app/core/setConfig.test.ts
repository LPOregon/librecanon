import { expect, it } from "vitest";
import { validateSetConfig } from "./setConfig";

it("refuses a convention date that is not on the calendar", () => {
  const said = (date: string) => JSON.stringify(validateSetConfig({ v: 2, convention: { name: "Meeting", date } }));
  expect(said("2027-02-30")).toContain("convention must be");
  expect(said("2027-02-28")).not.toContain("convention must be");
});

it("refuses a default status that carries a result: a new item, and a reopened one, would read as decided, recommended or adopted", () => {
  const said = (more: Record<string, boolean>) =>
    validateSetConfig({ v: 2, statuses: [{ id: "new", label: "New", applies_to: ["proposal", "amendment"], default: true, ...more }] })
      .errors;
  for (const flag of ["decided", "in_package", "enables_fold"]) {
    expect(said({ [flag]: true })).toContain(`status "new": the default status cannot be ${flag}: true`);
    expect(said({ [flag]: false }).join()).not.toContain("default");
  }
  expect(said({ carry_forward: true }).join()).not.toContain("default");
});

it("refuses a set id that is a reserved word", () => {
  const said = (id: string) => validateSetConfig({ v: 2, id }).errors.join("\n");
  for (const id of ["admin", "constructor"]) expect(said(id)).toContain(`id ${id} is a reserved word`);
  for (const id of ["admins", "constructors", "bylaws"]) expect(said(id)).not.toContain("reserved");
});
