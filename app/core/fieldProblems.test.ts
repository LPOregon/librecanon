import { describe, expect, it } from "vitest";
import { committeeFieldErrors, settingsFieldErrors } from "./fieldProblems";
import { validateSetConfig } from "./setConfig";

describe("settingsFieldErrors", () => {
  it("names the field and says why, for each field the Worker names", () => {
    expect(
      Object.keys(
        settingsFieldErrors(["organization.url is not valid", "branding.accent is not valid", "minorityReport.minSigners is not valid"]),
      ).sort(),
    ).toEqual(["brand-accent", "min-signers", "org-url"]);
    expect(settingsFieldErrors(["branding.accent is not valid"])["brand-accent"]).toMatch(/#fed000/);
  });
  it("places a refused time zone on its picker", () => {
    expect(settingsFieldErrors(["organization.timeZone is not valid"])).toEqual({ "org-zone": "Choose a time zone from the list." });
  });
  it("leaves out a problem that names no field of the form", () => {
    expect(settingsFieldErrors(["visibility is not valid", "organization is not valid", "body is not valid"])).toEqual({});
  });
});

describe("committeeFieldErrors", () => {
  const typed = { convName: "", convDate: "" };
  const errorsOf = (raw: Record<string, unknown>) =>
    validateSetConfig({
      v: 2,
      id: "x",
      name: "X",
      short: "X",
      cycle: "2027",
      documents: [{ id: "d", file: "d.md", title: "D" }],
      statuses: [{ id: "s", label: "S", applies_to: ["proposal"], default: true }],
      template: [],
      ...raw,
    }).errors;
  it("maps what the config check says today, so a reworded message cannot silently lose its field", () => {
    expect(Object.keys(committeeFieldErrors(errorsOf({ cycle: "" }), typed))).toEqual(["committee-cycle"]);
    expect(Object.keys(committeeFieldErrors(errorsOf({ committee_rules: { quorum: { detail: "x" } } }), typed)).sort()).toEqual([
      "rule-quorum-basis",
      "rule-quorum-label",
    ]);
    expect(
      committeeFieldErrors(errorsOf({ committee_rules: { recommendation: { label: "L" } } }), typed)["rule-recommendation-basis"],
    ).toMatch(/where the rule comes from/);
  });
  it("keeps the first reason when a field is named twice, and marks the date when both fields hold something", () => {
    expect(committeeFieldErrors(["cycle must be a", "cycle must be b"], { convName: "", convDate: "" })).toEqual({
      "committee-cycle": 'Enter the cycle on one line, such as "2027".',
    });
    expect(
      Object.keys(committeeFieldErrors(["convention must be { name, date }"], { convName: "Annual", convDate: "2027-04-17" })),
    ).toEqual(["committee-conv-date"]);
  });
  it("tells the convention's two fields apart by what was typed", () => {
    const bad = errorsOf({ convention: { name: "", date: "2027-04-17" } });
    expect(Object.keys(committeeFieldErrors(bad, { convName: "", convDate: "2027-04-17" }))).toEqual(["committee-conv-name"]);
    expect(Object.keys(committeeFieldErrors(bad, { convName: "Annual", convDate: "" }))).toEqual(["committee-conv-date"]);
  });
});

it("refuses half of a surrogate pair in a configuration's text, and keeps a whole emoji", () => {
  const named = (name: string) => validateSetConfig({ name }).errors.filter((e) => e.startsWith("name"));
  expect(named("Party \u{1F600}")).toEqual([]);
  expect(named("Party \uD83D")).toHaveLength(1);
});
