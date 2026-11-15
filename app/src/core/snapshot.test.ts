import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { checkVersion, ENGINE_VERSION, isSupported, type Snapshot, type VersionInfo } from "./snapshot";
describe("snapshot shape", () => {
  it("local snapshot carries M2 fields", () => {
    const snap = JSON.parse(readFileSync("public/data/snapshot.json", "utf8"));
    const p = snap.sets[0].proposals[0];
    for (const k of ["headSha","headRef","baseRef","statusHistory","comments","updatedAt"]) expect(p).toHaveProperty(k);
    expect(isSupported(snap)).toBe(true);
  });
});

describe("format compatibility", () => {
  it("allows older snapshots for reading", () => {
    expect(isSupported({ v: 1 } as Snapshot)).toBe(true);
    expect(isSupported({ v: 2 } as Snapshot)).toBe(false);
  });
  it("requires the deployed engine and both formats to match before writes", () => {
    const manifest = { engine: ENGINE_VERSION, formats: { snapshot: 1, config: 1 } };
    expect(checkVersion(manifest)).toBe(true);
    for (const changed of [
      { ...manifest, engine: "other" },
      { ...manifest, formats: { snapshot: 0, config: 1 } },
      { ...manifest, formats: { snapshot: 2, config: 1 } },
      { ...manifest, formats: { snapshot: 1 } },
      { ...manifest, formats: { snapshot: 1, config: 0 } },
      { ...manifest, formats: { snapshot: 1, config: 2 } },
    ]) expect(checkVersion(changed as VersionInfo)).toBe(false);
  });
  it("generates a v1 local snapshot and matching manifest for both sets", () => {
    const snap = JSON.parse(readFileSync("public/data/snapshot.json", "utf8"));
    const version = JSON.parse(readFileSync("public/data/version.json", "utf8"));
    expect(snap.v).toBe(1);
    expect(snap.sets.map((set: { id: string }) => set.id)).toEqual(["lpo", "lp-national"]);
    expect(version).toEqual({ engine: "0.0.0-local", formats: { snapshot: 1, config: 1 } });
  });
});
