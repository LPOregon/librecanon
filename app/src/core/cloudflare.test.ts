import { describe, expect, it } from "vitest";
import {
  accessAppBody,
  applyAccessPolicy,
  emailsOf,
  findApp,
  loadAccessMembers,
  parseApps,
} from "./cloudflare";

const LIST = {
  success: true,
  errors: [],
  result: [
    {
      id: "app-1",
      name: "Bylaws Broker",
      domain: "lpo.example.pages.dev",
      type: "self_hosted",
      policies: [
        { id: "p1", name: "Committee members", decision: "allow", include: [{ email: { email: "a@example.org" } }] },
        { id: "p2", name: "Deny", decision: "deny", include: [{ email: { email: "x@example.org" } }] },
      ],
    },
  ],
};

describe("accessAppBody", () => {
  it("builds a self-hosted app with an allow-by-email policy", () => {
    expect(accessAppBody({ name: "B", domain: "x.pages.dev", emails: [" a@x.org ", "b@x.org", "a@x.org", "not-an-email"] })).toEqual({
      name: "B",
      domain: "x.pages.dev",
      type: "self_hosted",
      session_duration: "24h",
      policies: [{ name: "Committee members", decision: "allow", include: [{ email: { email: "a@x.org" } }, { email: { email: "b@x.org" } }] }],
    });
  });
});

describe("parseApps", () => {
  it("reads id/name/domain plus member emails", () => {
    expect(parseApps(LIST)).toEqual([{ id: "app-1", name: "Bylaws Broker", domain: "lpo.example.pages.dev", emails: ["a@example.org", "x@example.org"] }]);
  });
  it("accepts legacy uid and skips malformed entries", () => {
    expect(parseApps({ success: true, errors: [], result: [{ uid: "u9", name: "N", domain: "d", policies: [] }, null, { name: "no-id" }] })).toEqual([
      { id: "u9", name: "N", domain: "d", emails: [] },
    ]);
  });
  it("rejects failed envelopes", () => {
    expect(() => parseApps({ success: false, errors: [{ message: "bad token" }], result: [] })).toThrow(/bad token/);
  });
  it("finds apps case-insensitively", () => {
    const apps = parseApps(LIST);
    expect(findApp(apps, "LPO.EXAMPLE.PAGES.DEV")?.id).toBe("app-1");
    expect(findApp(apps, "other.pages.dev")).toBeUndefined();
  });
  it("emailsOf ignores non-email rules", () => {
    expect(emailsOf({ policies: [{ include: [{ email: { email: "a@x" } }, { ip: {} }, "junk"] }] })).toEqual(["a@x"]);
  });
});

const fetchImpl =
  (routes: Array<[method: string, match: string, json: unknown, status?: number]>) =>
  async (url: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    const hit = routes.find(([m, match]) => m === method && url.includes(match));
    if (!hit) throw new Error(`unexpected request ${method} ${url}`);
    return new Response(JSON.stringify(hit[2]), { status: hit[3] ?? 200 });
  };

describe("applyAccessPolicy", () => {
  it("creates when no app guards the domain", async () => {
    const seen: Array<[string, unknown]> = [];
    const fake = async (url: string, init?: RequestInit) => {
      seen.push([`${init?.method ?? "GET"} ${url}`, init?.body ? JSON.parse(init.body as string) : null]);
      if ((init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ success: true, errors: [], result: [] }));
      return new Response(JSON.stringify({ success: true, errors: [], result: {} }));
    };
    const msg = await applyAccessPolicy({ accountId: "acct", token: "tok", name: "B", domain: "x.pages.dev", emails: ["a@x.org"], fetchImpl: fake as typeof fetch });
    expect(msg).toMatch(/created for x\.pages\.dev \(1 member\)/);
    expect(seen[1]![0]).toContain("POST");
    expect(seen[1]![1]).toMatchObject({ type: "self_hosted", domain: "x.pages.dev" });
  });

  it("updates the existing app", async () => {
    const seen: string[] = [];
    const fake = async (url: string, init?: RequestInit) => {
      seen.push(`${init?.method ?? "GET"} ${url}`);
      if ((init?.method ?? "GET") === "GET") return new Response(JSON.stringify(LIST));
      return new Response(JSON.stringify({ success: true, errors: [], result: {} }));
    };
    const msg = await applyAccessPolicy({ accountId: "acct", token: "tok", name: "B", domain: "lpo.example.pages.dev", emails: ["n@x.org"], fetchImpl: fake as typeof fetch });
    expect(msg).toMatch(/updated/);
    expect(seen.some((s) => s.startsWith("PUT") && s.includes("app-1"))).toBe(true);
  });

  it("rejects a bad token plainly", async () => {
    await expect(
      loadAccessMembers({ accountId: "a", token: "t", domain: "x.pages.dev", fetchImpl: fetchImpl([["GET", "/access/apps", { success: false, errors: [{ message: "auth" }] }, 403]]) as unknown as typeof fetch }),
    ).rejects.toThrow(/rejected the API token/);
  });
});
