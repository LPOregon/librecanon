import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { selectionActions } from "./popoverActions";
import type { Session } from "../core/session";
import type { Snapshot } from "../core/snapshot";

const snapshot = JSON.parse(readFileSync(fileURLToPath(new URL("../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot;
const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
const member: Session = { name: "Member", admin: false, roles: { [set.id]: "member" } };
const nonvoting: Session = { name: "Reader", admin: false, roles: { [set.id]: "nonvoting" } };
const noop = () => undefined;
// Unchanged text on a line no proposal touches, so only the lead actions appear.
const pick = { quote: "x", paras: [[0, 1]] as Array<[number, number]>, hunks: [] };
const base = { set, pick, docId: set.documents[0]!.id, propose: noop, ask: noop, idea: noop };

describe("selection menu order", () => {
  it("leads with Change this, then Comment, for a proposer on Text", () => {
    const labels = selectionActions({ ...base, who: member })
      .filter((a) => !("more" in a))
      .map((a) => a.label);
    expect(labels).toEqual(["Change this", "Comment"]);
  });
  it("gives a person who only reads and comments Comment and Suggest wording on text no proposal touches, and no proposing", () => {
    const labels = (o: object) => selectionActions({ ...base, who: nonvoting, ...o }).map((a) => a.label);
    expect(labels({})).toEqual(["Comment", "Suggest wording"]);
    expect(labels({ idea: undefined })).toEqual(["Comment"]);
  });
  it("puts Comment on #x under More, never among the lead actions", () => {
    const actions = selectionActions({ ...base, who: member, pick: { ...pick, paras: [[0, 400]] } });
    for (const a of actions.filter((x) => x.label.startsWith("Comment on #"))) expect("more" in a).toBe(true);
  });
  it("offers a signed-out reader Change this and Comment on Text, each signing in first", () => {
    expect(selectionActions({ ...base, who: null }).map((a) => a.label)).toEqual(["Change this", "Comment"]);
  });
  // Changed words are still changed by typing, on the adopted paragraph they are drawn in (review finding, slice 1).
  it("offers Change this on a changed sentence on Text, and only there", () => {
    const owner = set.proposals.find((p) => p.state === "open" && Object.keys(p.edits).length > 0)!;
    const changed = { ...pick, hunks: [{ start: 0, end: 1, owners: [owner.id], parentRelative: false }] };
    const labels = (o: object) =>
      selectionActions({ ...base, pick: changed, who: member, ...o })
        .filter((a) => !("more" in a))
        .map((a) => a.label);
    expect(labels({})).toEqual(["Change this", "Comment"]);
    expect(labels({ who: null })).toEqual(["Change this", "Comment"]);
    expect(labels({ who: nonvoting })).toEqual(["Comment"]);
    expect(labels({ idea: undefined })).toEqual(["Comment"]);
    expect(labels({ idea: undefined, who: null })).toEqual(["Sign in to amend or comment"]);
  });
});
