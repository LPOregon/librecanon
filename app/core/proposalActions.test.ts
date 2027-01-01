import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { authorless, offersOn, recordable, recordWaitsWords, tieOffer, type Offered } from "./proposalActions";
import type { Session } from "./session";
import type { SetSnapshot, Snapshot, SnapProposal } from "./snapshot";

const data = readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8");
const SET = "birthday-party";
const as = (role?: string, name = "Pat Member", admin = false): Session => ({ name, admin, roles: role ? { [SET]: role } : {} });
const get = (set: SetSnapshot, id: string) => set.proposals.find((p) => p.id === id)!;

/** What #2, by Pat Member and with an amendment #1a, offers `who`. */
function offered(
  who: Session | null,
  patch: Partial<SnapProposal> = {},
  more: (set: SetSnapshot, snap: Snapshot) => void = () => {},
  seen: { proposer: "self" | "other" | null } | null = null,
): Offered[] {
  const snap = JSON.parse(data) as Snapshot;
  const set = snap.sets.find((s) => s.id === SET)!;
  Object.assign(get(set, "2"), { author: "Pat Member", ...patch });
  Object.assign(get(set, "1a"), { parentId: "2", depth: 1 });
  more(set, snap);
  return [...offersOn(snap, set, get(set, "2"), who, seen)];
}
const report = { for: "1", declaredAt: "2026-11-20T00:00:00Z", declaredBy: "Dee", signers: [{ name: "Dee" }] };

describe("offersOn", () => {
  it("offers nothing to a visitor or to an admin with no role here, except that the admin may update", () => {
    const behind = { behind: { onto: "adopted", result: "rebased" } } as Partial<SnapProposal>;
    expect(offered(null)).toEqual([]);
    expect(offered(as(undefined, "Root", true))).toEqual([]);
    expect(offered(null, behind)).toEqual([]);
    expect(offered(as(undefined, "Root", true), behind)).toEqual(["update"]);
  });

  it("keeps Edit for the author, Withdraw for the author and the chair, and recording for the chair", () => {
    const of = (who: Session) => offered(who).filter((x) => ["edit", "withdraw", "record", "try", "amend"].includes(x));
    expect(of(as("member"))).toEqual(["amend", "try", "edit", "withdraw"]);
    expect(of(as("chair", "Ada Chair"))).toEqual(["amend", "record", "withdraw"]);
    expect(of(as("member", "Lee"))).toEqual(["amend", "try"]);
    expect(of(as("nonvoting"))).toEqual([]);
  });

  it("offers anyone who may propose what the author may do where names are redacted", () => {
    const redact = (_: SetSnapshot, snap: Snapshot) => void (snap.visibility = "redacted");
    expect(offered(as("member", "Lee"), {}, redact)).toContain("edit");
    expect(offered(as("nonvoting", "Lee"), {}, redact)).not.toContain("edit");
  });

  it("offers the chair the title of any open proposal, decided or not, but not while the vote is open nor of a report", () => {
    const has = (who: Session, patch: Partial<SnapProposal> = {}) => offered(who, patch).includes("title");
    const chair = as("chair", "Ada Chair");
    expect([has(chair), has(chair, { locked: true, status: "recommended" }), has(chair, { passedFirst: "2025" })]).toEqual([
      true,
      true,
      true,
    ]);
    expect([has(chair, { locked: true }), has(chair, { minorityReport: report }), has(chair, { state: "withdrawn" })]).toEqual([
      false,
      false,
      false,
    ]);
    expect([has(as("member")), has(as(undefined, "Root", true))]).toEqual([false, false]);
  });

  it("offers the chair the Depends on line of a decided proposal, and of nothing else", () => {
    const has = (who: Session, patch: Partial<SnapProposal> = {}) => offered(who, patch).includes("condition");
    const chair = as("chair", "Ada Chair");
    const decided = { locked: true, status: "recommended" };
    expect(has(chair, decided)).toBe(true);
    expect([has(chair), has(chair, { locked: true }), has(chair, { ...decided, minorityReport: report })]).toEqual([false, false, false]);
    expect([has(chair, { ...decided, state: "withdrawn" }), has(as("member"), decided)]).toEqual([false, false]);
  });

  it("offers an admin, with a role here or not, the outcome of a proposal closed with its cycle", () => {
    const close = { id: "900", event: "cycle-closed", by: "Root", date: "2027-12-31" } as const;
    const closed: Partial<SnapProposal> = { state: "closed", stateHistory: [close] };
    expect(offered(as(undefined, "Root", true), closed)).toEqual(["outcome"]);
    expect(offered(as("member", "Root", true), closed)).toContain("outcome");
    expect(offered(as("chair"), closed)).not.toContain("outcome");
    expect(offered(as(undefined, "Root", true), { ...closed, folded: true })).toEqual([]);
    expect(offered(as(undefined, "Root", true))).toEqual([]);
  });

  it("stops Edit, Update, Withdraw and competing versions once the vote is open", () => {
    const now = offered(as("chair"), { locked: true, behind: { onto: "adopted", result: "rebased" } });
    for (const what of ["edit", "update", "withdraw"] as const) expect(now).not.toContain(what);
  });

  it("keeps a declared report's wording, and takes a name or the declaration back even where reports are barred", () => {
    const barred = (set: SetSnapshot) => void (set.config.minority_report = { allowed: false });
    const signer = offered(as("member", "Dee"), { minorityReport: report }, barred);
    expect(signer).toEqual(expect.arrayContaining(["unsign", "undeclare"]));
    for (const what of ["sign", "change-reservation", "edit", "record", "amend"] as const) expect(signer).not.toContain(what);
    expect(offered(as("member", "Lee"), { minorityReport: report })).toContain("sign");
  });

  it("offers neither on a report of a closed cycle, whatever became of it, and both on one withdrawn or folded this cycle", () => {
    const signer = (patch: Partial<SnapProposal>, more?: (set: SetSnapshot, snap: Snapshot) => void) =>
      offered(as("member", "Dee"), { minorityReport: report, ...patch }, more).filter((x) => x === "unsign" || x === "undeclare");
    expect(signer({ state: "withdrawn" })).toEqual(["unsign", "undeclare"]);
    expect(signer({ state: "closed", folded: true })).toEqual(["unsign", "undeclare"]);
    expect(signer({ state: "closed" })).toEqual([]);
    expect(signer({ state: "withdrawn", cycle: "an earlier one" })).toEqual([]);
    expect(signer({ state: "closed" }, (_, snap) => void (snap.visibility = "redacted"))).toEqual([]);
  });

  it("offers no Edit on a proposal behind its text while a vote is open below: only Update can save", () => {
    const behind = { onto: "adopted", result: "rebased" } as SnapProposal["behind"];
    const now = offered(as("member"), { behind }, (set) => void (get(set, "1a").locked = true));
    expect(now).toContain("update");
    expect(now).not.toContain("edit");
    expect(offered(as("member"), { behind })).toContain("edit");
  });

  it("gives the chair the preview while recording waits for an amendment below", () => {
    const now = offered(as("chair", "Ada Chair"), {}, (set) => void (get(set, "1a").locked = true));
    expect(now).toContain("try");
    expect(now).not.toContain("record");
  });

  it("offers only the re-filing of wording one convention has passed", () => {
    const now = offered(as("member"), { passedFirst: "2025" } as Partial<SnapProposal>);
    expect(now).toContain("refile");
    for (const what of ["edit", "amend", "record", "try"] as const) expect(now).not.toContain(what);
  });

  it("assigns only once the committee's record has said that no author is left", () => {
    const chair = as("chair", "Ada Chair");
    expect(offered(chair)).not.toContain("assign");
    expect(offered(chair, {}, undefined, { proposer: "other" })).not.toContain("assign");
    expect(offered(chair, {}, undefined, { proposer: null })).toContain("assign");
  });
});

it("records agreed wording only where Save takes it", () => {
  const at = (id: string, patch: (set: SetSnapshot) => void) => {
    const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === SET)!;
    Object.assign(get(set, "1a"), { parentId: "2", depth: 1 });
    patch(set);
    return recordable(set, get(set, id));
  };
  const on = (id: string, over: object) => (set: SetSnapshot) => void Object.assign(get(set, id), over);
  expect(at("2", () => {})).toBe(true);
  expect(at("2", on("2", { minorityReport: report }))).toBe(false);
  expect(at("2", on("2", { passedFirst: "2025" }))).toBe(false);
  expect(at("2", on("1a", { locked: true }))).toBe(false);
  expect(at("2", on("1a", { locked: true, status: "adopted" }))).toBe(false);
  expect(at("2", on("2", { behind: { onto: "adopted", result: "conflict" } }))).toBe(false);
  expect(at("2", on("2", { behind: { onto: "adopted", result: "rebased" } }))).toBe(true);
  expect(at("1a", on("2", { behind: { onto: "adopted", result: "rebased" } }))).toBe(false);
  expect(at("1a", on("2", { state: "withdrawn", behind: { onto: "adopted", result: "rebased" } }))).toBe(false);
});

it("says what recording waits for, and nothing where settling it would not help", () => {
  const words = (id: string, ...patches: Array<[string, object]>) => {
    const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === SET)!;
    Object.assign(get(set, "1a"), { parentId: "2", depth: 1 });
    for (const [of, over] of patches) Object.assign(get(set, of), over);
    return recordWaitsWords(set, get(set, id));
  };
  expect(words("2")).toBe("");
  expect(words("2", ["1a", { locked: true }])).toContain("has its vote open");
  expect(words("2", ["1a", { locked: true, status: "adopted" }])).toContain("not folded in yet");
  expect(words("1a", ["2", { behind: { onto: "adopted", result: "rebased" } }])).toContain("#2 is on an earlier text");
  expect(words("2", ["1a", { locked: true }], ["2", { minorityReport: report }])).toBe("");
});

it("calls no declared report, closed proposal or unread record authorless", () => {
  const p = (over: object) => ({ state: "open", ...over }) as SnapProposal;
  expect(authorless(p({}), { proposer: null })).toBe(true);
  expect(authorless(p({}), null)).toBe(false);
  expect(authorless(p({ minorityReport: report }), { proposer: null })).toBe(false);
  expect(authorless(p({ state: "closed" }), { proposer: null })).toBe(false);
});

describe("Goes with (SPEC §5)", () => {
  const tied = (set: SetSnapshot) => {
    get(set, "2").goesWith = ["6"];
    get(set, "6").goesWith = ["2"];
  };
  const chair = as("chair", "Ada Chair");

  it("offers the author and the chair the tie, and a member who wrote neither nothing", () => {
    expect(offered(as("member"))).toContain("tie");
    expect(offered(chair)).toContain("tie");
    expect(offered(as("member", "Lee"))).not.toContain("tie");
    expect(offered(as("nonvoting"))).not.toContain("tie");
  });

  it("lets the author or the chair take it out, and the author of another only add to it", () => {
    const of = (who: Session) => {
      const snap = JSON.parse(data) as Snapshot;
      const set = snap.sets.find((s) => s.id === SET)!;
      Object.assign(get(set, "2"), { author: "Pat Member" });
      get(set, "7").author = "Lee";
      tied(set);
      const { leave, choices } = tieOffer(snap, set, get(set, "2"), who);
      return [leave, choices.map((q) => q.id)];
    };
    expect(of(as("member"))[0]).toBe(true);
    expect(of(chair)[0]).toBe(true);
    expect(of(as("member", "Lee"))).toEqual([false, ["7"]]);
  });
});
