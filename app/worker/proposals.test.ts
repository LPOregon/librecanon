import { beforeEach, describe, expect, it } from "vitest";
import { resetTokenCache, type AppConfig } from "./githubApp";
import { postComment, proposalSet } from "./proposals";

const pemOf = (der: ArrayBuffer): string =>
  `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der))).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const PEM = pemOf(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
const cfg: AppConfig = { appId: "12345", privateKey: PEM, repo: "LPOregon/librecanon-sandbox" };

type PrOver = { status?: number; ref?: string; repo?: string | null; extra?: Record<string, unknown> };
function fakeGithub(over: {
  prs?: Record<number, PrOver>;
  instance?: { status?: number; text?: string };
  sets?: Record<string, { status?: number; text?: string }>;
  commentStatus?: number;
} = {}) {
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const f = (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method ?? "GET"} ${u}`);
    if (u.endsWith("/installation")) return new Response(JSON.stringify({ id: 777 }), { status: 200 });
    if (u.endsWith("/access_tokens")) {
      return new Response(JSON.stringify({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() }), { status: 201 });
    }
    const prMatch = u.match(/\/pulls\/(\d+)$/);
    if (prMatch && (init?.method ?? "GET") === "GET") {
      const n = Number(prMatch[1]);
      if (over.prs !== undefined && !(n in over.prs)) return new Response("no such PR number secret-body", { status: 404 });
      const pr = over.prs?.[n] ?? {};
      if ((pr.status ?? 200) !== 200) return new Response("secret-body", { status: pr.status });
      return new Response(
        JSON.stringify({ number: n, head: { ref: pr.ref ?? "lpo/p/7-foo", repo: pr.repo === null ? null : { full_name: pr.repo ?? cfg.repo } }, ...(pr.extra ?? {}) }),
        { status: 200 },
      );
    }
    if (u.includes("/contents/librecanon.yml?ref=main")) {
      return new Response(over.instance?.text ?? "v: 1\nsets: [lpo]\n", { status: over.instance?.status ?? 200 });
    }
    const setMatch = u.match(/\/contents\/texts\/([^/]+)\/config\.yml\?ref=main$/);
    if (setMatch) {
      const setId = setMatch[1]!;
      const s = over.sets?.[setId];
      return new Response(s?.text ?? "statuses: []\ndocuments: []\n", { status: s?.status ?? 200 });
    }
    if (u.match(/\/issues\/\d+\/comments$/) && init?.method === "POST") {
      bodies.push(init.body ? JSON.parse(String(init.body)) : undefined);
      return new Response("{}", { status: over.commentStatus ?? 201 });
    }
    throw new Error(`unexpected request: ${u}`);
  }) as typeof fetch;
  return { f, calls, bodies };
}

beforeEach(resetTokenCache);

describe("proposalSet", () => {
  it("returns the set for an open in-set PR", async () => {
    expect(await proposalSet(cfg, 7, fakeGithub().f)).toBe("lpo");
  });
  it("still returns the set for a closed or merged in-set PR", async () => {
    const g = fakeGithub({ prs: { 7: { extra: { state: "closed" } }, 8: { ref: "lpo/p/8-bar", extra: { state: "closed", merged_at: "2026-11-01T00:00:00Z" } } } });
    expect(await proposalSet(cfg, 7, g.f)).toBe("lpo");
    expect(await proposalSet(cfg, 8, g.f)).toBe("lpo");
  });
  it("returns null for a fork, a deleted fork, or an unknown prefix", async () => {
    const g = fakeGithub({ prs: { 7: { repo: "SomeoneElse/other" }, 8: { ref: "lpo/p/8-x", repo: null }, 9: { ref: "other/p/9-x" } } });
    expect(await proposalSet(cfg, 7, g.f)).toBeNull();
    expect(await proposalSet(cfg, 8, g.f)).toBeNull();
    expect(await proposalSet(cfg, 9, g.f)).toBeNull();
  });
  it("compares the repo case-insensitively", async () => {
    const g = fakeGithub({ prs: { 7: { repo: "LPOREGON/LIBRECANON-SANDBOX" } } });
    expect(await proposalSet(cfg, 7, g.f)).toBe("lpo");
  });
  it("returns null for a PR number that is not a PR", async () => {
    expect(await proposalSet(cfg, 99, fakeGithub({ prs: {} }).f)).toBeNull();
  });
  it("returns null when two sets both match, so it fails closed", async () => {
    const g = fakeGithub({
      prs: { 7: { ref: "lpo/p/ex/p/7-x" } },
      instance: { text: "v: 1\nsets: [lpo, special]\n" },
      sets: { lpo: {}, special: { text: "branch_prefix: lpo/p/ex/\nstatuses: []\ndocuments: []\n" } },
    });
    expect(await proposalSet(cfg, 7, g.f)).toBeNull();
  });
  it("throws on an invalid set id before it reaches a set path", async () => {
    const g = fakeGithub({ instance: { text: "v: 1\nsets: [BAD]\n" } });
    await expect(proposalSet(cfg, 7, g.f)).rejects.toThrow("librecanon.yml");
    expect(g.calls.some((c) => c.includes("/texts/"))).toBe(false);
  });
  it("throws a status-only error on a GitHub failure, never the body", async () => {
    const failed = async (p: Promise<unknown>): Promise<Error> => {
      const err = await p.then((): unknown => null, (e: unknown): unknown => e);
      expect(err).toBeInstanceOf(Error);
      return err as Error;
    };
    expect((await failed(proposalSet(cfg, 7, fakeGithub({ prs: { 7: { status: 500 } } }).f))).message).toBe("proposal lookup: 500");
    const g2 = fakeGithub({ sets: { lpo: { status: 500, text: "secret-body" } } });
    expect((await failed(proposalSet(cfg, 7, g2.f))).message).toBe("texts/lpo/config.yml: 500");
  });
  it("throws on an invalid number without reaching GitHub", async () => {
    const g = fakeGithub();
    const before = g.calls.length;
    await expect(proposalSet(cfg, 0, g.f)).rejects.toThrow("proposal lookup: 400");
    expect(g.calls).toHaveLength(before);
  });
});

describe("postComment", () => {
  it("POSTs the body to the issue comments endpoint", async () => {
    const g = fakeGithub();
    await postComment(cfg, 7, "I agree.", g.f);
    expect(g.calls.at(-1)).toBe(`POST https://api.github.com/repos/${cfg.repo}/issues/7/comments`);
    expect(g.bodies.at(-1)).toEqual({ body: "I agree." });
  });
  it("throws a status-only error on refusal", async () => {
    await expect(postComment(cfg, 7, "hi", fakeGithub({ commentStatus: 403 }).f)).rejects.toThrow("post comment: 403");
  });
});
