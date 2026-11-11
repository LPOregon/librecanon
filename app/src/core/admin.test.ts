import { beforeEach, describe, expect, it } from "vitest";
import { decryptAccess } from "./access";
import {
  checkFindOnce,
  checkWordCount,
  cycleSlug,
  duplicateCycleSlugs,
  encryptAccessToken,
  importDocument,
  refPath,
  unknownKeys,
  validateStatuses,
} from "./admin";
import { resetInstanceRepo, setInstanceRepo, UPDATE_BRANCH_INTERVAL_MS } from "./api";
import { commitViaPr, paceSeedBranch, PrResponseError } from "./admin";
import { ENGINE_VERSION, SNAPSHOT_FORMAT_V } from "./snapshot";

beforeEach(() => {
  resetInstanceRepo();
});

describe("cycleSlug (SPEC §11)", () => {
  it("keeps a plain year", () => {
    expect(cycleSlug("2027")).toBe("2027");
  });
  it("maps runs of other characters to one dash", () => {
    expect(cycleSlug("2026-27!")).toBe("2026-27-");
  });
  it("flags duplicate slugs", () => {
    expect(duplicateCycleSlugs(["2027", "2026-27!", "2026-27?"])).toEqual(["2026-27-"]);
  });
});

describe("import validator (SPEC §4)", () => {
  it("rejects double blanks", () => {
    const r = importDocument("# Title\n\nBody one.\n\n\nBody two.\n");
    expect(r.errors.join(" ")).toMatch(/two blank lines/);
  });
  it("rejects a pasted-mismatch word count", () => {
    expect(() => checkWordCount("one two three 4", "one two")).toThrow(/word count/i);
  });
  it("keeps a short (a)-item on one line (bylaws2md.py:106)", () => {
    const r = importDocument("# T\n\n(a) First claim. Second claim.\n");
    expect(r.errors).toEqual([]);
    expect(r.text).toContain("(a) First claim. Second claim.\n");
    expect(r.builtWords).toBe(r.sourceWords);
  });
});

describe("seed checker (SPEC §12)", () => {
  const doc = "Alpha.\nBeta.\nGamma.\n";
  it("fails a find occurring 0 times", () => {
    expect(checkFindOnce(doc, "Missing.")).toMatch(/occurs 0/);
  });
  it("fails a find occurring twice", () => {
    expect(checkFindOnce("Beta.\nBeta.\n", "Beta.")).toMatch(/occurs 2/);
  });
  it("passes exactly once", () => {
    expect(checkFindOnce(doc, "Beta.")).toBeNull();
  });
});

describe("status config validation", () => {
  it("flags duplicate ids", () => {
    const r = validateStatuses([
      { id: "discussing", applies_to: ["proposal"] },
      { id: "discussing", applies_to: ["amendment"] },
    ]);
    expect(r.errors.join(" ")).toMatch(/duplicate/i);
  });
  it("flags two defaults for one kind", () => {
    const r = validateStatuses([
      { id: "a", applies_to: ["proposal"], default: true },
      { id: "b", applies_to: ["proposal"], default: true },
    ]);
    expect(r.errors.join(" ")).toMatch(/default/);
  });
  it("flags a bad charset id", () => {
    const r = validateStatuses([{ id: "Under Review!", applies_to: ["proposal"] }]);
    expect(r.errors.join(" ")).toMatch(/charset|characters/i);
  });
});

describe("config unknown keys", () => {
  it("lists unknown keys as warnings", () => {
    expect(unknownKeys({ cycle: "2027", cyle: "2027" }, ["cycle"])).toEqual(["cyle"]);
  });
});

describe("seed ref path (stacked bases keep slashes)", () => {
  it("leaves slashes raw", () => {
    expect(refPath("lpo/p/4.0-x")).toBe("/git/refs/heads/lpo/p/4.0-x");
    expect(refPath("main")).toBe("/git/refs/heads/main");
  });
});

describe("access encryption (SPEC §10)", () => {
  it("round-trips through decryptAccess with make_access params", async () => {
    const file = await encryptAccessToken("ghp_test-token", "one two three four five", "2027", "2027-04-30");
    expect(file).toMatchObject({ v: 1, kdf: "PBKDF2-SHA256", iter: 600000, cycle: "2027", expires: "2027-04-30" });
    await expect(decryptAccess("one two three four five", file)).resolves.toBe("ghp_test-token");
  });
});

describe("commitViaPr response validation", () => {
  const stubFetch = (prPayload: unknown, mainPayload: unknown = { object: { sha: "base-sha" } }): typeof fetch =>
    (async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("version.json")) {
        return new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: SNAPSHOT_FORMAT_V } }), { status: 200 });
      }
      if (u.includes("/git/refs/heads/main")) return new Response(JSON.stringify(mainPayload), { status: 200 });
      if (u.includes("/git/refs")) return new Response("{}", { status: 201 });
      if (u.includes("/contents/") && init?.method === "PUT") return new Response("{}", { status: 201 });
      if (u.includes("/contents/")) return new Response("{}", { status: 404 });
      if (u.includes("/pulls")) return new Response(JSON.stringify(prPayload), { status: 201 });
      throw new Error(`unexpected fetch ${init?.method ?? "GET"} ${u}`);
    }) as typeof fetch;

  const args = (fetchImpl: typeof fetch) => ({
    token: "t",
    branch: "admin/access-x",
    files: [{ path: "access/lpo.json", text: "{}\n", message: "m" }],
    pr: { title: "t", body: "b" },
    fetchImpl,
  });

  it("passes a valid PR number through", async () => {
    setInstanceRepo("o", "r");
    await expect(commitViaPr(args(stubFetch({ number: 7 })))).resolves.toBe(7);
  });

  it("throws a named error on a malformed PR response", async () => {
    setInstanceRepo("o", "r");
    await expect(commitViaPr(args(stubFetch({})))).rejects.toMatchObject({ name: "PrResponseError" });
    await expect(commitViaPr(args(stubFetch({ number: "7" })))).rejects.toBeInstanceOf(PrResponseError);
  });

  it("throws a named error on a malformed main-ref response", async () => {
    setInstanceRepo("o", "r");
    await expect(commitViaPr(args(stubFetch({ number: 7 }, {})))).rejects.toBeInstanceOf(PrResponseError);
  });
});

describe("seed branch pacing (Update-all 5 s rule)", () => {
  it("waits between branches, never before the first", async () => {
    const calls: number[] = [];
    const record = async (ms: number): Promise<void> => {
      calls.push(ms);
    };
    await paceSeedBranch(0, record);
    expect(calls).toEqual([]);
    await paceSeedBranch(1, record);
    await paceSeedBranch(2, record);
    expect(calls).toEqual([UPDATE_BRANCH_INTERVAL_MS, UPDATE_BRANCH_INTERVAL_MS]);
  });
});
