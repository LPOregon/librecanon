import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isSupported } from "./snapshot";
describe("snapshot shape", () => {
  it("local snapshot carries M2 fields", () => {
    const snap = JSON.parse(readFileSync("public/data/snapshot.json", "utf8"));
    const p = snap.sets[0].proposals[0];
    for (const k of ["headSha","headRef","baseRef","statusHistory","comments","updatedAt"]) expect(p).toHaveProperty(k);
    expect(isSupported(snap)).toBe(true);
  });
});
