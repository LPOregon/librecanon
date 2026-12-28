// The status and lock a proposal is in, derived from its event history (SPEC §5, Status and committee decisions).
import { describe, expect, it } from "vitest";
import { deriveState, type StateEvent, type StatusConfig } from "./deriveState";

const statuses: StatusConfig[] = [
  { id: "discussing", applies_to: ["proposal"], default: true },
  { id: "tabled", applies_to: ["proposal"] },
  { id: "recommended", applies_to: ["proposal"], decided: true },
  { id: "not-recommended", applies_to: ["proposal"], decided: true },
  { id: "pending", applies_to: ["amendment"], default: true },
  { id: "adopted", applies_to: ["amendment"], decided: true, enables_fold: true },
];
let n = 0;
const ev = (kind: StateEvent["kind"], status = "discussing", reconsiders: number | null = null): StateEvent => ({
  id: ++n,
  kind,
  status,
  reconsiders,
});
const run = (events: StateEvent[], kind: "proposal" | "amendment" = "proposal") => deriveState(events, statuses, kind);

describe("deriveState", () => {
  it("starts at the kind's default status, as a draft", () => {
    expect(run([])).toEqual({ status: "discussing", lock: "draft" });
    expect(run([], "amendment")).toEqual({ status: "pending", lock: "draft" });
  });

  it("follows ordinary statuses", () => {
    expect(run([ev("status", "tabled")])).toEqual({ status: "tabled", lock: "draft" });
    expect(run([ev("status", "tabled"), ev("status", "discussing")])).toEqual({ status: "discussing", lock: "draft" });
  });

  it("locks on a decided status", () => {
    expect(run([ev("status", "recommended")])).toEqual({ status: "recommended", lock: "decided" });
  });

  it("does not let a later ordinary status or decision replace a decision", () => {
    expect(run([ev("status", "recommended"), ev("status", "tabled")])).toEqual({ status: "recommended", lock: "decided" });
    expect(run([ev("status", "recommended"), ev("status", "not-recommended")])).toEqual({ status: "recommended", lock: "decided" });
  });

  it("returns to the default, under consideration, only through a reconsideration of that decision", () => {
    const decision = ev("status", "recommended");
    expect(run([decision, ev("status", "discussing", decision.id)])).toEqual({ status: "discussing", lock: "considering" });
    expect(run([decision, ev("status", "discussing", 999)])).toEqual({ status: "recommended", lock: "decided" });
  });

  it("is released from a reconsideration to a draft only by return_to_drafting, and a second consider changes nothing", () => {
    const decision = ev("status", "recommended");
    const reopened = ev("status", "discussing", decision.id);
    expect(run([decision, reopened, ev("consider")])).toEqual({ status: "discussing", lock: "considering" });
    expect(run([decision, reopened, ev("return_to_drafting")])).toEqual({ status: "discussing", lock: "draft" });
  });

  it("ignores a reconsideration of something that is not the standing decision", () => {
    const first = ev("status", "recommended");
    const redo = ev("status", "discussing", first.id);
    const second = ev("status", "not-recommended");
    expect(run([first, redo, second, ev("status", "discussing", first.id)])).toEqual({ status: "not-recommended", lock: "decided" });
  });

  it("can be decided again after a reconsideration", () => {
    const first = ev("status", "recommended");
    expect(run([first, ev("status", "discussing", first.id), ev("status", "not-recommended")])).toEqual({
      status: "not-recommended",
      lock: "decided",
    });
  });

  it("locks while under formal consideration, keeping the status", () => {
    expect(run([ev("status", "tabled"), ev("consider")])).toEqual({ status: "tabled", lock: "considering" });
  });

  it("lets an ordinary status change while considering, but the lock stays", () => {
    expect(run([ev("consider"), ev("status", "tabled")])).toEqual({ status: "tabled", lock: "considering" });
  });

  it("releases a consideration with return_to_drafting, and only that", () => {
    expect(run([ev("consider"), ev("return_to_drafting")])).toEqual({ status: "discussing", lock: "draft" });
    expect(run([ev("return_to_drafting")])).toEqual({ status: "discussing", lock: "draft" });
  });

  it("lets a decision made under consideration end it with the decision lock", () => {
    expect(run([ev("consider"), ev("status", "recommended")])).toEqual({ status: "recommended", lock: "decided" });
  });

  it("never releases a decision with return_to_drafting, and ignores consider on a decision", () => {
    expect(run([ev("status", "recommended"), ev("return_to_drafting")])).toEqual({ status: "recommended", lock: "decided" });
    expect(run([ev("status", "recommended"), ev("consider")])).toEqual({ status: "recommended", lock: "decided" });
  });

  it("ignores a second consider", () => {
    expect(run([ev("consider"), ev("consider"), ev("return_to_drafting")])).toEqual({ status: "discussing", lock: "draft" });
  });

  it("is not changed by withdraw, restore, fold, cycle-closed, a placement vote, a correction or a new author", () => {
    const decided = [ev("status", "recommended")];
    for (const kind of ["withdraw", "restore", "fold", "cycle-closed", "placement", "correction", "assigned"] as const)
      expect(run([...decided, ev(kind)])).toEqual({ status: "recommended", lock: "decided" });
    expect(run([ev("withdraw"), ev("restore")])).toEqual({ status: "discussing", lock: "draft" });
  });

  it("ignores a status that is unknown or belongs to the other kind", () => {
    expect(run([ev("status", "nonesuch")])).toEqual({ status: "discussing", lock: "draft" });
    expect(run([ev("status", "adopted")])).toEqual({ status: "discussing", lock: "draft" });
    expect(run([ev("status", "adopted")], "amendment")).toEqual({ status: "adopted", lock: "decided" });
  });

  it("leaves status and lock alone when wording is agreed, on a draft and under consideration", () => {
    expect(run([ev("agree")])).toEqual({ status: "discussing", lock: "draft" });
    expect(run([ev("consider"), ev("agree")])).toEqual({ status: "discussing", lock: "considering" });
    const decided = run([ev("status", "recommended"), ev("agree")]);
    expect(decided).toEqual({ status: "recommended", lock: "decided" });
  });

  it("reads events in id order whatever order it is given", () => {
    const a = ev("status", "tabled");
    const b = ev("status", "discussing");
    expect(run([b, a])).toEqual({ status: "discussing", lock: "draft" });
  });

  it("says when there is no default for the kind", () => {
    expect(() => deriveState([], [{ id: "x", applies_to: ["proposal"] }], "proposal")).toThrow(/default/);
  });
});
