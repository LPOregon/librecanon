import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { checkVersion, ENGINE_VERSION, isSupported, loadSnapshot, loadVersion, type Snapshot, type VersionInfo } from "./snapshot";
describe("snapshot shape", () => {
  it("fixture snapshot has the D1 shape", () => {
    const snap = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8"));
    const p = snap.sets[0].proposals[0];
    for (const k of ["statusHistory", "considerationHistory", "stateHistory", "revision", "locked", "comments", "updatedAt"])
      expect(p).toHaveProperty(k);
    expect(snap.revision).toBeGreaterThan(0);
    expect(isSupported(snap)).toBe(true);
  });
});

describe("format compatibility", () => {
  it("uses the checked-out revision as the engine version", () => {
    expect(ENGINE_VERSION).toBe(execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());
  });
  it("reads only the current snapshot format", () => {
    expect(isSupported({ v: 2 } as Snapshot)).toBe(true);
    for (const v of [0, 1, -1, 1.5, null, "2", undefined, 3]) {
      expect(isSupported({ v } as Snapshot)).toBe(false);
    }
  });
  it("requires the deployed engine and both formats to match before writes", () => {
    const manifest = { engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2, backup: 2, edition: 2 } };
    expect(checkVersion(manifest)).toBe(true);
    for (const changed of [
      { ...manifest, engine: "other" },
      { ...manifest, formats: { snapshot: 0, config: 1 } },
      { ...manifest, formats: { snapshot: 2, config: 1 } },
      { ...manifest, formats: { snapshot: 1 } },
      { ...manifest, formats: { snapshot: 1, config: 0 } },
      { ...manifest, formats: { snapshot: 1, config: 2 } },
    ])
      expect(checkVersion(changed as VersionInfo)).toBe(false);
  });
  it("generates a v2 local snapshot and matching manifest for both sets", () => {
    const snap = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8"));
    const version = JSON.parse(readFileSync(new URL("../public/data/version.json", import.meta.url), "utf8"));
    expect(snap.v).toBe(2);
    expect(snap.sets.map((set: { id: string }) => set.id)).toEqual(["birthday-party", "lp-national"]);
    expect(version).toEqual({ engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2, backup: 2, edition: 2 } });
  });
});

describe("a refused snapshot read", () => {
  it("is a typed refusal for 401 and 403 and never falls back to the fixture file", async () => {
    const { SnapshotRefused } = await import("./snapshotRefused");
    for (const status of [401, 403]) {
      const calls: string[] = [];
      vi.stubGlobal("fetch", async (url: string) => (calls.push(url), new Response("no", { status })));
      try {
        await expect(loadSnapshot()).rejects.toBeInstanceOf(SnapshotRefused);
        expect(calls).toEqual(["/api/snapshot"]);
        await expect(loadVersion()).rejects.toBeInstanceOf(SnapshotRefused);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });

  it("is a refusal when Access redirects it to the login, and the redirect is never followed", async () => {
    const { SnapshotRefused } = await import("./snapshotRefused");
    const inits: RequestInit[] = [];
    // What a browser hands `redirect: "manual"` for a 302: an opaque answer with status 0.
    const opaque = Object.defineProperties(new Response(null, { status: 200 }), {
      type: { value: "opaqueredirect" },
      status: { value: 0 },
      ok: { value: false },
    });
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => (inits.push(init), opaque));
    try {
      await expect(loadSnapshot()).rejects.toBeInstanceOf(SnapshotRefused);
      expect(inits.map((i) => i.redirect)).toEqual(["manual"]);
      await expect(loadVersion()).rejects.toBeInstanceOf(SnapshotRefused);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it("conditionally reads the held snapshot and learns a new validator at the same revision", async () => {
  const record = { v: 2, revision: 4, visibility: "private" };
  const oldTag = 'W/"old"';
  const newTag = 'W/"new"';
  const fetchSnapshot = vi.fn(async (_url: string, _init: RequestInit) => Response.json(record, { headers: { etag: oldTag } }));
  fetchSnapshot
    .mockResolvedValueOnce(Response.json(record, { headers: { etag: oldTag } }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }))
    .mockResolvedValueOnce(Response.json(record, { headers: { etag: newTag } }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }));
  vi.stubGlobal("fetch", fetchSnapshot);
  try {
    const held = await loadSnapshot();
    expect(await loadSnapshot(held)).toBe(held);
    await loadSnapshot(held);
    expect(await loadSnapshot(held)).toBe(held);
    expect(fetchSnapshot.mock.calls.map(([url, init]) => [url, new Headers(init.headers).get("if-none-match"), init.cache])).toEqual([
      ["/api/snapshot", null, "no-store"],
      ["/api/snapshot", oldTag, "no-store"],
      ["/api/snapshot", oldTag, "no-store"],
      ["/api/snapshot", newTag, "no-store"],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("discards the held validator when an equal snapshot comes from a tagged fixture", async () => {
  const record = { v: 2, revision: 4, visibility: "private" };
  const apiTag = 'W/"api"';
  const fetchSnapshot = vi.fn(async (_url: string, _init: RequestInit) => Response.json(record));
  fetchSnapshot
    .mockResolvedValueOnce(Response.json(record, { headers: { etag: apiTag } }))
    .mockResolvedValueOnce(new Response("static shell"))
    .mockResolvedValueOnce(Response.json(record, { headers: { etag: 'W/"fixture"' } }))
    .mockResolvedValueOnce(new Response("static shell"));
  vi.stubGlobal("fetch", fetchSnapshot);
  try {
    const held = await loadSnapshot();
    const fromFixture = await loadSnapshot(held);
    await loadSnapshot(held);
    await loadSnapshot(fromFixture);
    expect(fetchSnapshot.mock.calls.map(([url, init]) => [url, new Headers(init.headers).get("if-none-match")])).toEqual([
      ["/api/snapshot", null],
      ["/api/snapshot", apiTag],
      ["./data/snapshot.json", null],
      ["/api/snapshot", null],
      ["./data/snapshot.json", null],
      ["/api/snapshot", null],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
