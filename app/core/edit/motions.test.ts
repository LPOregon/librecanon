import { expect, it } from "vitest";
import { wordChanges } from "./changes";
import { readMotions, splitMotion, type Motion } from "./motions";
import { readDraft } from "./passage";

const base = "Members shall receive 30 days’ notice by mail.";
const draft: Motion = {
  filingKey: "11111111-1111-4111-8111-111111111111",
  wording: "Members shall receive 50 days’ notice by email.",
  title: "Timing",
  sections: [{ heading: "Justification", text: "Timing reason" }],
  blanks: [],
  competing: "",
};
const next = "22222222-2222-4222-8222-222222222222";

it("rejects a filing key that can't be sent in a request header and multiple pending rows", () => {
  expect(readMotions([{ ...draft, filingKey: draft.filingKey + "\n" }])).toBeNull();
  const pending = { ...draft, pendingHash: "f".repeat(64) };
  expect(readMotions([pending, { ...pending, filingKey: next }])).toBeNull();
});

it("prepares each motion against the same wording and restores both independently", () => {
  const selected = new Set([wordChanges(base, draft.wording)[0]!.key]);
  const [timing, delivery] = splitMotion(base, draft, selected, [], next)!;
  expect(timing.wording).toBe("Members shall receive 50 days’ notice by mail.");
  expect(delivery.wording).toBe("Members shall receive 30 days’ notice by email.");
  expect(delivery.sections[0]?.text).toBe("");
  expect(delivery.filingKey).toBe(next);
  expect(
    readDraft("key", 1, {
      getItem: () => JSON.stringify({ text: draft.wording, span: [0, 1], motions: [timing, delivery] }),
    })?.motions,
  ).toEqual([timing, delivery]);
});

it("distinguishes identical changes and never silently reloads a corrupt group as one motion", () => {
  const before = "30 days or 30 days";
  const source = { ...draft, wording: "50 days or 50 days" };
  const selected = new Set([wordChanges(before, source.wording)[1]!.key]);
  expect(splitMotion(before, source, selected, [], next)?.map((row) => row.wording)).toEqual(["30 days or 50 days", "50 days or 30 days"]);
  expect(
    readDraft("key", 1, {
      getItem: () => JSON.stringify({ text: draft.wording, span: [0, 1], motions: [draft, draft] }),
    })?.motionsInvalid,
  ).toBe(true);
});

it("leaves the Depends on line with the first of two, and refuses a group whose line is not text", () => {
  const source = { ...draft, condition: "Only if #9 passes" };
  const selected = new Set([wordChanges(base, draft.wording)[0]!.key]);
  const [first, second] = splitMotion(base, source, selected, [], next)!;
  expect([first.condition, second.condition]).toEqual(["Only if #9 passes", ""]);
  expect(readMotions([first, second])).not.toBeNull();
  expect(readMotions([{ ...draft, condition: 4 }])).toBeNull();
});
