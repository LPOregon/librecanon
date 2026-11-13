import { beforeEach, describe, expect, it } from "vitest";
import { resetTokenCache, type AppConfig } from "./githubApp";
import { postComment, proposal, syncLabels } from "./proposals";

const pemOf = (der: ArrayBuffer): string =>
  `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der))).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const PEM = pemOf(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
const cfg: AppConfig = { appId: "12345", privateKey: PEM, repo: "LPOregon/librecanon-sandbox" };

type PrOver = { status?: number; ref?: string; repo?: string | null; base?: string; extra?: Record<string, unknown> };
function fakeGithub(over: {
  prs?: Record<number, PrOver>;
  instance?: { status?: number; text?: string };
  sets?: Record<string, { status?: number; text?: string }>;
  commentStatus?: number;
  labelDeleteStatus?: number;
  labelAddStatus?: number;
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
        JSON.stringify({
          number: n,
          state: "open",
          merged_at: null,
          labels: [],
          head: { ref: pr.ref ?? "lpo/p/7-foo", repo: pr.repo === null ? null : { full_name: pr.repo ?? cfg.repo } },
          base: { ref: pr.base ?? "main" },
          ...(pr.extra ?? {}),
        }),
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
    if (u.match(/\/issues\/\d+\/labels$/) && init?.method === "POST") {
      bodies.push(init.body ? JSON.parse(String(init.body)) : undefined);
      return new Response("[]", { status: over.labelAddStatus ?? 201 });
    }
    const delMatch = u.match(/\/issues\/(\d+)\/labels\/(.+)$/);
    if (delMatch && init?.method === "DELETE") {
      bodies.push(decodeURIComponent(delMatch[2]!));
      return new Response("{}", { status: over.labelDeleteStatus ?? 200 });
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

describe("proposal", () => {
  it("returns the set, kind, openness, labels and statuses for an open in-set PR", async () => {
    expect(await proposal(cfg, 7, fakeGithub().f)).toEqual({ set: "lpo", kind: "proposal", open: true, labels: [], statuses: [] });
  });
  it("still resolves the set for a closed or merged in-set PR, but marks it closed", async () => {
    const g = fakeGithub({ prs: { 7: { extra: { state: "closed" } }, 8: { ref: "lpo/p/8-bar", extra: { state: "closed", merged_at: "2026-11-01T00:00:00Z" } } } });
    expect(await proposal(cfg, 7, g.f)).toMatchObject({ set: "lpo", kind: "proposal", open: false });
    expect(await proposal(cfg, 8, g.f)).toMatchObject({ set: "lpo", kind: "proposal", open: false });
  });
  it("returns null for a fork, a deleted fork, or an unknown prefix", async () => {
    const g = fakeGithub({ prs: { 7: { repo: "SomeoneElse/other" }, 8: { ref: "lpo/p/8-x", repo: null }, 9: { ref: "other/p/9-x" } } });
    expect(await proposal(cfg, 7, g.f)).toBeNull();
    expect(await proposal(cfg, 8, g.f)).toBeNull();
    expect(await proposal(cfg, 9, g.f)).toBeNull();
  });
  it("compares the repo case-insensitively", async () => {
    const g = fakeGithub({ prs: { 7: { repo: "LPOREGON/LIBRECANON-SANDBOX" } } });
    expect(await proposal(cfg, 7, g.f)).toMatchObject({ set: "lpo" });
  });
  it("returns null for a PR number that is not a PR", async () => {
    expect(await proposal(cfg, 99, fakeGithub({ prs: {} }).f)).toBeNull();
  });
  it("returns null when two sets both match, so it fails closed", async () => {
    const g = fakeGithub({
      prs: { 7: { ref: "lpo/p/ex/p/7-x" } },
      instance: { text: "v: 1\nsets: [lpo, special]\n" },
      sets: { lpo: {}, special: { text: "branch_prefix: lpo/p/ex/\nstatuses: []\ndocuments: []\n" } },
    });
    expect(await proposal(cfg, 7, g.f)).toBeNull();
  });
  it("reports an amendment whose base is the set's branch, and null for any other base", async () => {
    const g = fakeGithub({
      prs: {
        7: { ref: "lpo/p/7.a1-x", base: "lpo/p/7-foo" },
        8: { base: "other/p/1-x" },
        9: { base: "some-random-branch" },
        10: { base: "zzz/p/1-x" },
      },
    });
    expect(await proposal(cfg, 7, g.f)).toMatchObject({ set: "lpo", kind: "amendment", open: true });
    expect(await proposal(cfg, 8, g.f)).toBeNull();
    expect(await proposal(cfg, 9, g.f)).toBeNull();
    expect(await proposal(cfg, 10, g.f)).toBeNull();
  });
  it("returns the PR's label names, string or object form", async () => {
    const g = fakeGithub({ prs: { 7: { extra: { labels: [{ name: "status:pending" }, "topic:x"] } } } });
    expect(await proposal(cfg, 7, g.f)).toMatchObject({ labels: ["status:pending", "topic:x"] });
  });
  it("returns the matched set's statuses list", async () => {
    const g = fakeGithub({
      sets: {
        lpo: {
          text: "statuses:\n  - { id: discussing, label: Discussing, applies_to: [proposal] }\n  - { id: recommended, label: Recommended, applies_to: [proposal], roles: [chair] }\ndocuments: []\n",
        },
      },
    });
    expect(await proposal(cfg, 7, g.f)).toMatchObject({
      statuses: [
        { id: "discussing", applies_to: ["proposal"] },
        { id: "recommended", applies_to: ["proposal"], roles: ["chair"] },
      ],
    });
  });
  it("throws on a malformed statuses list or entry, without the body", async () => {
    for (const text of [
      "documents: []\n",
      "statuses: {}\ndocuments: []\n",
      "statuses:\n  - { id: Bad!, applies_to: [proposal] }\ndocuments: []\n",
      "statuses:\n  - { id: discussing, applies_to: [] }\ndocuments: []\n",
      "statuses:\n  - { id: discussing }\ndocuments: []\n",
      "statuses:\n  - { id: discussing, applies_to: [proposal, bogus] }\ndocuments: []\n",
      "statuses:\n  - { id: discussing, applies_to: [proposal], roles: chair }\ndocuments: []\n",
    ]) {
      const g = fakeGithub({ sets: { lpo: { text } } });
      await expect(proposal(cfg, 7, g.f), text).rejects.toThrow("texts/lpo/config.yml: bad statuses");
    }
  });
  it("ignores a malformed statuses list in another set", async () => {
    const g = fakeGithub({
      instance: { text: "v: 1\nsets: [lpo, other]\n" },
      sets: { lpo: {}, other: { text: "statuses:\n  - { id: Bad!, applies_to: [proposal] }\ndocuments: []\n" } },
    });
    expect(await proposal(cfg, 7, g.f)).toMatchObject({ set: "lpo", statuses: [] });
  });
  it("throws on an invalid set id before it reaches a set path", async () => {
    const g = fakeGithub({ instance: { text: "v: 1\nsets: [BAD]\n" } });
    await expect(proposal(cfg, 7, g.f)).rejects.toThrow("librecanon.yml");
    expect(g.calls.some((c) => c.includes("/texts/"))).toBe(false);
  });
  it("throws a status-only error on a GitHub failure, never the body", async () => {
    const failed = async (p: Promise<unknown>): Promise<Error> => {
      const err = await p.then((): unknown => null, (e: unknown): unknown => e);
      expect(err).toBeInstanceOf(Error);
      return err as Error;
    };
    expect((await failed(proposal(cfg, 7, fakeGithub({ prs: { 7: { status: 500 } } }).f))).message).toBe("proposal lookup: 500");
    const g2 = fakeGithub({ sets: { lpo: { status: 500, text: "secret-body" } } });
    expect((await failed(proposal(cfg, 7, g2.f))).message).toBe("texts/lpo/config.yml: 500");
  });
  it("throws on an invalid number without reaching GitHub", async () => {
    const g = fakeGithub();
    const before = g.calls.length;
    await expect(proposal(cfg, 0, g.f)).rejects.toThrow("proposal lookup: 400");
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

describe("syncLabels", () => {
  it("POSTs the added labels, then DELETEs each removed name URL-encoded", async () => {
    const g = fakeGithub();
    await syncLabels(cfg, 7, ["status:adopted"], ["status:pending", "topic:x y"], g.f);
    expect(g.calls.slice(-3)).toEqual([
      `POST https://api.github.com/repos/${cfg.repo}/issues/7/labels`,
      `DELETE https://api.github.com/repos/${cfg.repo}/issues/7/labels/status%3Apending`,
      `DELETE https://api.github.com/repos/${cfg.repo}/issues/7/labels/topic%3Ax%20y`,
    ]);
    expect(g.bodies[0]).toEqual({ labels: ["status:adopted"] });
    expect(g.bodies.slice(1)).toEqual(["status:pending", "topic:x y"]);
  });
  it("counts a 404 on delete as done", async () => {
    const g = fakeGithub({ labelDeleteStatus: 404 });
    await syncLabels(cfg, 7, ["status:adopted"], ["status:gone"], g.f);
    expect(g.calls.at(-1)).toContain("/labels/status%3Agone");
  });
  it("throws a status-only error on refusal", async () => {
    await expect(syncLabels(cfg, 7, ["status:x"], [], fakeGithub({ labelAddStatus: 403 }).f)).rejects.toThrow("sync labels: 403");
    await expect(syncLabels(cfg, 7, ["status:x"], ["status:y"], fakeGithub({ labelDeleteStatus: 500 }).f)).rejects.toThrow("sync labels: 500");
  });
  it("throws on an invalid number without reaching GitHub", async () => {
    const g = fakeGithub();
    await expect(syncLabels(cfg, 0, ["status:x"], [], g.f)).rejects.toThrow("sync labels: 400");
    expect(g.calls).toHaveLength(0);
  });
});
