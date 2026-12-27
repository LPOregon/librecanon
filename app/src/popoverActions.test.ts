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
const base = { set, pick, docId: set.documents[0]!.id, propose: noop, ask: noop, typed: true as const };

describe("selection menu order", () => {
  it("leads with Change this, then Comment, for a proposer on Text", () => {
    const labels = selectionActions({ ...base, who: member })
      .filter((a) => !("more" in a))
      .map((a) => a.label);
    expect(labels).toEqual(["Change this", "Comment"]);
  });
  it("gives a person who only reads and comments the same on Text, and no proposing elsewhere", () => {
    const labels = (o: object) => selectionActions({ ...base, who: nonvoting, ...o }).map((a) => a.label);
    expect(labels({})).toEqual(["Change this", "Comment"]);
    expect(labels({ typed: undefined })).toEqual(["Comment"]);
  });
  it("puts Comment on #x under More, never among the lead actions", () => {
    const actions = selectionActions({ ...base, who: member, pick: { ...pick, paras: [[0, 400]] } });
    const onOthers = actions.filter((x) => x.label.startsWith("Comment on #"));
    expect(onOthers).not.toHaveLength(0);
    for (const a of onOthers) expect("more" in a).toBe(true);
  });
  it("offers a signed-out reader Change this and Comment on Text, each signing in first", () => {
    expect(selectionActions({ ...base, who: null }).map((a) => a.label)).toEqual(["Change this", "Comment"]);
  });
  it("offers no Amend where Save would refuse it: a declared minority report, or a proposal that is behind", () => {
    const owner = set.proposals.find((p) => p.state === "open" && Object.keys(p.edits).length > 0 && !p.minorityReport)!;
    const doc = Object.keys(owner.edits)[0]!;
    const labels = (p: typeof owner) =>
      selectionActions({
        ...base,
        set: { ...set, proposals: set.proposals.map((x) => (x.id === p.id ? p : x)) },
        docId: doc,
        who: member,
        amend: noop,
        pick: { ...pick, hunks: [{ start: 0, end: 1, owners: [p.id], parentRelative: false }] },
      }).map((a) => a.label);
    expect(labels(owner)).toContain(`Amend #${owner.id}`);
    expect(labels({ ...owner, minorityReport: { for: "1", declaredAt: "n", signers: [] } } as typeof owner)).not.toContain(
      `Amend #${owner.id}`,
    );
    // Nor where depth forbids an amendment of it.
    expect(labels({ ...owner, depth: 2 } as typeof owner)).not.toContain(`Amend #${owner.id}`);
    for (const result of ["conflict", "rebased"])
      expect(labels({ ...owner, behind: { onto: "adopted", result } } as typeof owner)).not.toContain(`Amend #${owner.id}`);
  });
  it("says what Amend does and puts no line under Comment (W9)", () => {
    const owner = set.proposals.find((p) => p.state === "open" && Object.keys(p.edits).length > 0 && !p.minorityReport)!;
    const actions = selectionActions({
      ...base,
      docId: Object.keys(owner.edits)[0]!,
      who: member,
      amend: noop,
      pick: { ...pick, hunks: [{ start: 0, end: 1, owners: [owner.id], parentRelative: false }] },
    });
    const hint = (label: string) => {
      const a = actions.find((x) => x.label === label)!;
      return "hint" in a ? a.hint : undefined;
    };
    expect(hint(`Amend #${owner.id}`)).toBe("File your own change to this proposal. The committee decides, not the author.");
    expect(hint("Comment")).toBeUndefined();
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
    expect(labels({ who: nonvoting })).toEqual(["Change this", "Comment"]);
    expect(labels({ typed: undefined })).toEqual(["Comment"]);
    expect(labels({ typed: undefined, who: null })).toEqual(["Sign in to amend or comment"]);
  });
});
