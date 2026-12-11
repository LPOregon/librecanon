import { describe, expect, it } from "vitest";
import { DEFAULT_GROUPS } from "./fake";
import { PERMISSIONS, checkSetupToken, ensureToken } from "./tokens";
import { refused, world, writes } from "./testkit";

const MESSAGE = "the setup token needs Account API Tokens Write (SETUP.md, Before you start)";
const GROUPS = PERMISSIONS.worker;
const named = (w: ReturnType<typeof world>, name: string) => w.state.tokens.filter((t) => t.name === name);

describe("checkSetupToken", () => {
  it("passes for a token that holds Account API Tokens Write, and writes nothing", async () => {
    const w = world();
    await checkSetupToken(w.c);
    expect(writes(w)).toEqual([]);
  });

  it("refuses a token without that group with the fixed message and zero writes", async () => {
    const w = world({ holds: DEFAULT_GROUPS.filter((g) => g !== "Account API Tokens Write") });
    expect(await refused(checkSetupToken(w.c), MESSAGE)).toBe(MESSAGE);
    expect(writes(w)).toEqual([]);
  });

  it("refuses an inactive token", async () => {
    const w = world();
    w.state.tokens[0]!.status = "expired";
    await refused(checkSetupToken(w.c), MESSAGE);
  });

  it("reading permission_groups is not proof", async () => {
    const w = world({ holds: ["Workers Admin"] });
    await refused(checkSetupToken(w.c), MESSAGE);
    expect(w.state.requests.some((r) => r.path.endsWith("/tokens/permission_groups"))).toBe(false);
  });
});

describe("ensureToken", () => {
  const NAME = "librecanon-acme-worker";

  it("mints a new token and hands its value to put and nowhere else", async () => {
    const w = world();
    let got = "";
    expect(await ensureToken(w.c, NAME, GROUPS, false, async (v) => void (got = v))).toBe("made");
    expect(got).toMatch(/^minted-value-/);
    expect(named(w, NAME)).toHaveLength(1);
    expect(JSON.stringify(w.state.requests)).not.toContain(got);
    const body = writes(w).find((r) => r.method === "POST")!.body as {
      policies: { resources: object; permission_groups: { id: string }[] }[];
    };
    expect(Object.keys(body.policies[0]!.resources)).toEqual(["com.cloudflare.api.account.acct"]);
    expect(body.policies[0]!.permission_groups.map((g) => g.id)).toEqual(GROUPS.map((n) => w.state.groups.find((g) => g.name === n)!.id));
  });

  it("leaves a token whose secret is set alone", async () => {
    const w = world();
    await ensureToken(w.c, NAME, GROUPS, false, async () => {});
    const n = w.state.requests.length;
    const put: string[] = [];
    expect(await ensureToken(w.c, NAME, GROUPS, true, async (v) => void put.push(v))).toBe("kept");
    expect(put).toEqual([]);
    expect(writes(w).filter((r) => w.state.requests.indexOf(r) >= n)).toEqual([]);
  });

  it("replaces an orphan: the token without its secret is deleted and minted again, leaving exactly one", async () => {
    const w = world();
    await ensureToken(w.c, NAME, GROUPS, false, async () => {});
    const first = named(w, NAME)[0]!.id;
    let got = "";
    expect(await ensureToken(w.c, NAME, GROUPS, false, async (v) => void (got = v))).toBe("made");
    expect(named(w, NAME)).toHaveLength(1);
    expect(named(w, NAME)[0]!.id).not.toBe(first);
    expect(got).toBe(named(w, NAME)[0]!.value);
  });

  it("an inactive token is an orphan: replaced even though its secret is set", async () => {
    const w = world();
    await ensureToken(w.c, NAME, GROUPS, false, async () => {});
    named(w, NAME)[0]!.status = "expired";
    expect(await ensureToken(w.c, NAME, GROUPS, true, async () => {})).toBe("made");
    expect(named(w, NAME)).toHaveLength(1);
    expect(named(w, NAME)[0]!.status).toBe("active");
  });

  it("refuses an answer without a token value, and puts nothing", async () => {
    const w = world();
    const real = w.fetch;
    const put: string[] = [];
    const c = (await import("./cf")).cf(w.c.accountId, w.state.token, (async (u: any, i: any) => {
      const r = await real(u, i);
      if (i?.method === "POST" && String(u).endsWith("/tokens")) {
        const a = await r.json();
        return new Response(JSON.stringify({ ...a, result: { ...a.result, value: "" } }), { status: r.status });
      }
      return r;
    }) as typeof fetch);
    await refused(
      ensureToken(c, NAME, GROUPS, false, async (v) => void put.push(v)),
      "no token value",
    );
    expect(put).toEqual([]);
  });

  it("never puts a token value into an error, and does not mint when a group is unknown", async () => {
    const w = world();
    await refused(
      ensureToken(w.c, NAME, ["No Such Group"], false, async () => {}),
      "No Such Group",
    );
    expect(named(w, NAME)).toEqual([]);
    let got = "";
    await ensureToken(w.c, NAME, GROUPS, false, async (v) => void (got = v));
    const e = await ensureToken(w.c, "librecanon-acme-updater", PERMISSIONS.updater, false, async () => {
      throw new Error("the secret could not be set");
    }).catch((x: Error) => x);
    expect((e as Error).message).not.toContain(got);
    expect((e as Error).message).not.toMatch(/minted-value/);
  });

  it("refuses a group name that exists twice, without minting", async () => {
    const w = world();
    w.state.groups.push({ id: "dup", name: GROUPS[0]! });
    await refused(
      ensureToken(w.c, NAME, GROUPS, false, async () => {}),
      "2 permission groups",
    );
    expect(named(w, NAME)).toEqual([]);
  });

  it("lists the minted tokens by name: the value is never read back", async () => {
    const w = world();
    await ensureToken(w.c, NAME, GROUPS, false, async () => {});
    expect(JSON.stringify(await w.c.list("/tokens"))).not.toContain("minted-value");
  });
});
