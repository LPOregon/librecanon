import { beforeEach, describe, expect, it } from "vitest";
import { parsePrBody } from "../src/core/harness";
import { resetTokenCache, type AppConfig } from "./githubApp";
import { checkPrAttested, postComment, proposal, proposeNew, readSetConfig, readWorkerProposal, ProposeError, syncLabels, type ProposeArgs } from "./proposals";

const pemOf = (der: ArrayBuffer): string =>
  `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der))).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const PEM = pemOf(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
const cfg: AppConfig = { appId: "12345", privateKey: PEM, repo: "LPOregon/librecanon-sandbox" };

const marker = (id: string, cycle = "2027"): string =>
  `<!-- proposal\nv: 1\nid: "${id}"\nset: lpo\ncycle: "${cycle}"\nproposer: Jane Doe\n-->\n\n## Justification\nWhy.\n`;
type PrOver = { status?: number; ref?: string; sha?: string; repo?: string | null; base?: string; body?: string | null; extra?: Record<string, unknown> };
function fakeGithub(over: {
  prs?: Record<number, PrOver>;
  pullsList?: Array<{ ref: string; body?: string | null }>;
  pullsSeq?: Array<Array<{ ref: string; body?: string | null }>>;
  instance?: { status?: number; text?: string };
  sets?: Record<string, { status?: number; text?: string }>;
  files?: Record<string, { sha: string; text: string }>;
  fileStatus?: number;
  baseHead?: string;
  seedRefs?: string[];
  hiddenRefs?: string[];
  hiddenOnce?: string[];
  commentStatus?: number;
  commentBody?: string;
  graphqlStatus?: number;
  graphqlBody?: unknown;
  labelDeleteStatus?: number;
  labelAddStatus?: number;
  putStatus?: number;
  prCreateStatus?: number;
  prNumber?: number;
} = {}) {
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const createdRefs: string[] = [...(over.seedRefs ?? [])];
  const hiddenOnce: string[] = [...(over.hiddenOnce ?? [])];
  let listCalls = 0;
  const f = (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method ?? "GET"} ${u}`);
    if (u.endsWith("/installation")) return new Response(JSON.stringify({ id: 777 }), { status: 200 });
    if (u.endsWith("/access_tokens")) {
      return new Response(JSON.stringify({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() }), { status: 201 });
    }
    const listMatch = u.match(/\/pulls\?state=all/);
    if (listMatch && (init?.method ?? "GET") === "GET") {
      const page = Number(new URL(u).searchParams.get("page") ?? 1);
      const seq = over.pullsSeq ?? (over.pullsList !== undefined ? [over.pullsList] : undefined);
      const items = page === 1 ? (seq ? (seq[Math.min(listCalls++, seq.length - 1)] ?? []) : []) : [];
      return new Response(
        JSON.stringify(items.map((p, i) => ({ number: 100 + i, head: { ref: p.ref }, body: p.body ?? null }))),
        { status: 200 },
      );
    }
    const prMatch = u.match(/\/pulls\/(\d+)$/);
    if (prMatch && (init?.method ?? "GET") === "GET") {
      const n = Number(prMatch[1]);
      if (over.prs !== undefined && !(n in over.prs)) return new Response("no such PR number secret-body", { status: 404 });
      const pr = over.prs?.[n] ?? {};
      if ((pr.status ?? 200) !== 200) return new Response("secret-body", { status: pr.status });
      const body = pr.body === undefined ? marker("7") : pr.body;
      return new Response(
        JSON.stringify({
          number: n,
          state: "open",
          merged_at: null,
          labels: [],
          head: { ref: pr.ref ?? "lpo/p/7-foo", sha: pr.sha ?? "e".repeat(40), repo: pr.repo === null ? null : { full_name: pr.repo ?? cfg.repo } },
          base: { ref: pr.base ?? "main" },
          body,
          ...(pr.extra ?? {}),
        }),
        { status: 200 },
      );
    }
    const refMatch = u.match(/\/git\/ref\/heads\/(.+)$/);
    if (refMatch && (init?.method ?? "GET") === "GET" && !u.includes("/matching-refs/")) {
      return new Response(JSON.stringify({ object: { sha: over.baseHead ?? "b".repeat(40) } }), { status: 200 });
    }
    const claimedMatch = u.match(/\/git\/matching-refs\/heads\/(.+)$/);
    if (claimedMatch && (init?.method ?? "GET") === "GET") {
      const key = decodeURIComponent(claimedMatch[1]!.split("?")[0]!);
      // A trailing slash lists the whole prefix (orphan scan); anything longer is one id's claim check,
      // which also sees a concurrent creator's branch that the scan above did not.
      const seen = key.endsWith("/")
        ? createdRefs
        : [...createdRefs, ...(over.hiddenRefs ?? []), ...hiddenOnce.splice(0).filter((r) => r.startsWith(key))];
      return new Response(JSON.stringify(seen.filter((r) => r.startsWith(key)).map((r) => ({ ref: `refs/heads/${r}` }))), { status: 200 });
    }
    const createMatch = u.match(/\/git\/refs$/);
    if (createMatch && init?.method === "POST") {
      const parsed: unknown = JSON.parse(String(init.body));
      const ref = typeof parsed === "object" && parsed !== null && "ref" in parsed ? String(parsed.ref).replace(/^refs\/heads\//, "") : "";
      createdRefs.push(ref);
      return new Response(JSON.stringify({}), { status: 201 });
    }
    const delRefMatch = u.match(/\/git\/refs\/heads\/(.+)$/);
    if (delRefMatch && init?.method === "DELETE") {
      const idx = createdRefs.indexOf(decodeURIComponent(delRefMatch[1]!));
      if (idx >= 0) createdRefs.splice(idx, 1);
      return new Response(JSON.stringify({}), { status: 200 });
    }
    const fileMatch = u.match(/\/contents\/(.+)\?ref=/);
    if (fileMatch && (init?.method ?? "GET") === "GET" && !fileMatch[1]!.endsWith("config.yml") && fileMatch[1] !== "librecanon.yml") {
      if ((over.fileStatus ?? 200) !== 200) return new Response("secret-body", { status: over.fileStatus });
      const file = over.files?.[fileMatch[1]!] ?? { sha: "a".repeat(40), text: "Line one.\n" };
      const bytes = new TextEncoder().encode(file.text);
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
      return new Response(JSON.stringify({ sha: file.sha, content: btoa(bin) }), { status: 200 });
    }
    if (u.includes("/contents/librecanon.yml?ref=main")) {
      return new Response(over.instance?.text ?? "v: 1\nsets: [lpo]\n", { status: over.instance?.status ?? 200 });
    }
    const setMatch = u.match(/\/contents\/texts\/([^/]+)\/config\.yml\?ref=main$/);
    if (setMatch) {
      const setId = setMatch[1]!;
      const s = over.sets?.[setId];
      return new Response(s?.text ?? "v: 2\nstatuses: []\ndocuments: []\n", { status: s?.status ?? 200 });
    }
    if (u.match(/\/pulls$/) && init?.method === "POST") {
      bodies.push(init.body ? JSON.parse(String(init.body)) : undefined);
      if ((over.prCreateStatus ?? 201) !== 201) return new Response("secret-body", { status: over.prCreateStatus });
      return new Response(JSON.stringify({ number: over.prNumber ?? 42 }), { status: 201 });
    }
    const putMatch = u.match(/\/contents\/.+$/) && init?.method === "PUT";
    if (putMatch) {
      bodies.push(init.body ? JSON.parse(String(init.body)) : undefined);
      return new Response(JSON.stringify({}), { status: over.putStatus ?? 201 });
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
    if (u === "https://api.github.com/graphql" && init?.method === "POST") {
      bodies.push(init.body ? JSON.parse(String(init.body)) : undefined);
      return new Response(JSON.stringify(over.graphqlBody ?? { data: { node: { editor: null } } }), { status: over.graphqlStatus ?? 200 });
    }
    if (u.match(/\/issues\/\d+\/comments\?/) && (init?.method ?? "GET") === "GET") {
      return new Response("[]", { status: 200 });
    }
    if (u.match(/\/compare\//) && (init?.method ?? "GET") === "GET") {
      return new Response(JSON.stringify({ status: "identical", ahead_by: 0, behind_by: 0, files: [] }), { status: 200 });
    }
    if (u.match(/\/issues\/\d+\/comments$/) && init?.method === "POST") {
      bodies.push(init.body ? JSON.parse(String(init.body)) : undefined);
      if (over.commentBody !== undefined) return new Response(over.commentBody, { status: over.commentStatus ?? 201 });
      return new Response(JSON.stringify({ html_url: "https://github.com/LPOregon/librecanon-sandbox/pull/7#issuecomment-1" }), { status: over.commentStatus ?? 201 });
    }
    throw new Error(`unexpected request: ${u}`);
  }) as typeof fetch;
  return { f, calls, bodies, createdRefs };
}

beforeEach(resetTokenCache);

describe("proposal", () => {
  it("returns the set, kind, openness, labels and statuses for an open in-set PR", async () => {
    expect(await proposal(cfg, 7, fakeGithub().f)).toEqual({ set: "lpo", kind: "proposal", open: true, labels: [], statuses: [], id: "7", cycle: "2027", head: { ref: "lpo/p/7-foo", sha: "e".repeat(40) } });
  });
  it("returns the marker id and cycle plus the head ref and sha", async () => {
    const g = fakeGithub({ prs: { 7: { ref: "lpo/p/C-foo", sha: "f".repeat(40), body: marker("C") } } });
    expect(await proposal(cfg, 7, g.f)).toMatchObject({ id: "C", cycle: "2027", head: { ref: "lpo/p/C-foo", sha: "f".repeat(40) } });
  });
  it("returns null id and cycle when the body has no readable marker", async () => {
    for (const body of [null, "No marker here.", "<!-- proposal\nv: 1\nid: 4.2\n-->\n"]) {
      const g = fakeGithub({ prs: { 7: { body } } });
      expect(await proposal(cfg, 7, g.f), String(body)).toMatchObject({ id: null, cycle: null });
    }
  });
  it("throws on a bad branch_prefix before it reaches an API path", async () => {
    const g = fakeGithub({ sets: { lpo: { text: "v: 2\nbranch_prefix: ../evil/\nstatuses: []\ndocuments: []\n" } } });
    await expect(proposal(cfg, 7, g.f)).rejects.toThrow("texts/lpo/config.yml: bad branch_prefix");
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
      instance: { text: "v: 1\nsets: [lpo, special]\n" },
      sets: { lpo: {}, special: { text: "v: 2\nbranch_prefix: lpo/\nstatuses: []\ndocuments: []\n" } },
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
          text: "v: 2\nstatuses:\n  - { id: discussing, label: Discussing, applies_to: [proposal] }\n  - { id: recommended, label: Recommended, applies_to: [proposal], roles: [chair] }\ndocuments: []\n",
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
      const g = fakeGithub({ sets: { lpo: { text: "v: 2\n" + text } } });
      await expect(proposal(cfg, 7, g.f), text).rejects.toThrow("texts/lpo/config.yml: bad statuses");
    }
  });
  it("ignores a malformed statuses list in another set", async () => {
    const g = fakeGithub({
      instance: { text: "v: 1\nsets: [lpo, other]\n" },
      sets: { lpo: {}, other: { text: "v: 2\nstatuses:\n  - { id: Bad!, applies_to: [proposal] }\ndocuments: []\n" } },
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
  it("POSTs the body to the issue comments endpoint and returns the receipt URL", async () => {
    const g = fakeGithub();
    await expect(postComment(cfg, 7, "I agree.", g.f)).resolves.toEqual({
      url: "https://github.com/LPOregon/librecanon-sandbox/pull/7#issuecomment-1",
    });
    expect(g.calls.at(-1)).toBe(`POST https://api.github.com/repos/${cfg.repo}/issues/7/comments`);
    expect(g.bodies.at(-1)).toEqual({ body: "I agree." });
  });
  it("throws a status-only error on refusal", async () => {
    await expect(postComment(cfg, 7, "hi", fakeGithub({ commentStatus: 403 }).f)).rejects.toThrow("post comment: 403");
  });
  it("throws when the 201 response is missing html_url", async () => {
    await expect(postComment(cfg, 7, "hi", fakeGithub({ commentBody: "{}" }).f)).rejects.toThrow("post comment: missing html_url");
  });
  it("throws when the 201 response is invalid JSON", async () => {
    await expect(postComment(cfg, 7, "hi", fakeGithub({ commentBody: "not json" }).f)).rejects.toThrow("post comment: unreadable receipt");
  });
});

describe("checkPrAttested", () => {
  it("passes without a GitHub call when the author is not a bot", async () => {
    const g = fakeGithub();
    await checkPrAttested(cfg, "N1", "alice", ["app-bot"], g.f);
    expect(g.calls.some((c) => c.includes("graphql"))).toBe(false);
  });
  it("passes without a GitHub call when there is no author", async () => {
    const g = fakeGithub();
    await checkPrAttested(cfg, "N1", undefined, ["app-bot"], g.f);
    expect(g.calls.some((c) => c.includes("graphql"))).toBe(false);
  });
  it("passes when nobody edited the bot PR on GitHub", async () => {
    await checkPrAttested(cfg, "N1", "app-bot", ["app-bot"], fakeGithub().f);
  });
  it("passes when the last editor is another bot", async () => {
    const g = fakeGithub({ graphqlBody: { data: { node: { editor: { login: "other-bot" } } } } });
    await checkPrAttested(cfg, "N1", "app-bot", ["app-bot", "other-bot"], g.f);
  });
  it("throws 409 edited-on-github when another account edited the bot PR", async () => {
    const g = fakeGithub({ graphqlBody: { data: { node: { editor: { login: "mallory" } } } } });
    const err = await checkPrAttested(cfg, "N1", "app-bot", ["app-bot"], g.f).catch((e) => e);
    expect(err).toBeInstanceOf(ProposeError);
    expect(err.status).toBe(409);
    expect(err.code).toBe("edited-on-github");
  });
  it("throws 409 edited-on-github when the bot PR has no node id", async () => {
    const err = await checkPrAttested(cfg, undefined, "app-bot", ["app-bot"], fakeGithub().f).catch((e) => e);
    expect(err).toBeInstanceOf(ProposeError);
    expect(err.status).toBe(409);
    expect(err.code).toBe("edited-on-github");
  });
});

describe("readWorkerProposal", () => {
  it("reads a single proposal with the App installation token", async () => {
    const g = fakeGithub({ sets: { lpo: { text: "v: 2\nstatuses: []\ndocuments:\n  - id: bylaws\n    file: bylaws.md\n" } } });
    const p = await readWorkerProposal(cfg, 7, g.f);
    expect(p?.set).toBe("lpo");
    expect(p?.proposal.id).toBe("7");
  });
  it("returns null for a non-proposal PR", async () => {
    await expect(readWorkerProposal(cfg, 7, fakeGithub({ prs: { 7: { body: "just a comment" } } }).f)).resolves.toBeNull();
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

describe("proposeNew", () => {
  const SET_CONFIG = [
    "v: 2", "id: lpo", 'cycle: "2027"',
    "documents:", "  - { id: bylaws, file: bylaws.md }",
    "statuses:",
    "  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }",
    "  - { id: pending, label: Pending, applies_to: [amendment], default: true }",
  ].join("\n") + "\n";
  const withSet = (extra = {}): Parameters<typeof fakeGithub>[0] => ({ sets: { lpo: { text: SET_CONFIG } }, ...extra });
  const args = (over: Partial<ProposeArgs> = {}): ProposeArgs => ({
    set: "lpo", doc: "bylaws", baseSha: "a".repeat(40), text: "Line one.\nLine two.\n",
    title: "Seasoning", sections: [{ heading: "Justification", text: "Why." }],
    byName: "Mem Ber", byId: "0".repeat(64), ...over,
  });
  const refused = async (p: Promise<unknown>): Promise<ProposeError> => {
    const err = await p.then((): unknown => null, (e: unknown): unknown => e);
    expect(err).toBeInstanceOf(ProposeError);
    return err as ProposeError;
  };
  it("opens a proposal as A on an empty repo, with the commit message, PR title, body and default label", async () => {
    const g = fakeGithub(withSet());
    const r = await proposeNew(cfg, args(), g.f);
    expect(r).toEqual({ number: 42, id: "A", labelSynced: true });
    const branch = "lpo/p/A-seasoning";
    expect(g.calls).toContain(`POST https://api.github.com/repos/${cfg.repo}/git/refs`);
    expect(g.createdRefs).toEqual([branch]);
    const put = g.bodies.find((b) => typeof b === "object" && b !== null && "content" in b) as Record<string, unknown>;
    expect(put["message"]).toBe("#A Seasoning — proposed by Mem Ber via LibreCanon");
    expect(put["branch"]).toBe(branch);
    expect(put["sha"]).toBe("a".repeat(40));
    const pr = g.bodies.find((b) => typeof b === "object" && b !== null && "head" in b) as Record<string, unknown>;
    expect(pr["title"]).toBe("#A Seasoning");
    expect(pr["head"]).toBe(branch);
    expect(pr["base"]).toBe("main");
    const { meta, sections } = parsePrBody(String(pr["body"]));
    expect(meta).toMatchObject({ v: 1, id: "A", set: "lpo", cycle: "2027", proposer: "Mem Ber", proposer_id: "0".repeat(64) });
    expect(String(pr["body"])).not.toContain("proposer_id: " + "0".repeat(64) + "\nCommittee");
    expect(sections).toEqual([{ heading: "Justification", text: "Why." }]);
    expect(g.bodies.at(-1)).toEqual({ labels: ["status:discussing"] });
    expect(g.calls.join("\n")).not.toContain("Seasoning");
  });
  it("picks the next letter after A, B, Z and counts a closed C, an unreadable body, but no other cycle", async () => {
    const g = fakeGithub(withSet({
      pullsList: [
        { ref: "lpo/p/A-x", body: marker("A") },
        { ref: "lpo/p/B-x", body: marker("B") },
        { ref: "lpo/p/Z-x", body: marker("Z") },
        { ref: "lpo/p/C-x", body: marker("C") },
        { ref: "lpo/p/D-x", body: marker("D", "2026") },
        { ref: "lpo/p/E-x", body: "junk" },
      ],
    }));
    const r = await proposeNew(cfg, args(), g.f);
    expect(r.id).toBe("AA");
  });
  it("assigns amendment ids C.a1 then C.a2, and C.a1.a1 under C.a1", async () => {
    const parent = { prs: { 7: { ref: "lpo/p/C-foo", body: marker("C") } } };
    const first = fakeGithub(withSet({ ...parent, pullsList: [] }));
    expect((await proposeNew(cfg, args({ parent: 7 }), first.f)).id).toBe("C.a1");
    const second = fakeGithub(withSet({ ...parent, pullsList: [{ ref: "lpo/p/C.a1-x", body: marker("C.a1") }] }));
    expect((await proposeNew(cfg, args({ parent: 7 }), second.f)).id).toBe("C.a2");
    const nested = fakeGithub(withSet({
      prs: { 7: { ref: "lpo/p/C.a1-x", body: marker("C.a1") } },
      pullsList: [{ ref: "lpo/p/C.a1.a1-x", body: marker("C.a1.a1") }],
    }));
    expect((await proposeNew(cfg, args({ parent: 7 }), nested.f)).id).toBe("C.a1.a2");
  });
  it("retires an orphan branch's letter: D claimed by a branch with no PR means the next proposal gets E", async () => {
    const g = fakeGithub(withSet({ pullsList: [], seedRefs: ["lpo/p/D-x"] }));
    const r = await proposeNew(cfg, args(), g.f);
    expect(r).toMatchObject({ id: "E" });
  });
  it("keeps the id when its own branch sorts first in a claim race", async () => {
    const g = fakeGithub(withSet({
      pullsList: [{ ref: "lpo/p/A-x", body: marker("A") }],
      hiddenRefs: ["lpo/p/B-zzz"],
    }));
    const r = await proposeNew(cfg, args({ title: "Aaa" }), g.f);
    expect(r).toMatchObject({ id: "B" });
    expect(g.createdRefs).toEqual(["lpo/p/B-aaa"]);
  });
  it("deletes its branch and retries on a lost race, winning when the fresh list names the taken id", async () => {
    const g = fakeGithub(withSet({
      pullsSeq: [
        [{ ref: "lpo/p/A-x", body: marker("A") }, { ref: "lpo/p/B-x", body: marker("B") }, { ref: "lpo/p/C-x", body: marker("C") }],
        [{ ref: "lpo/p/A-x", body: marker("A") }, { ref: "lpo/p/B-x", body: marker("B") }, { ref: "lpo/p/C-x", body: marker("C") }, { ref: "lpo/p/D-x", body: marker("D") }],
      ],
      hiddenOnce: ["lpo/p/D-aaa"],
    }));
    const r = await proposeNew(cfg, args({ title: "Zzz" }), g.f);
    expect(r).toMatchObject({ id: "E" });
    expect(g.createdRefs).toEqual(["lpo/p/E-zzz"]);
    expect(g.calls.filter((c) => c.startsWith("DELETE")).length).toBe(1);
  });
  it("gives up after three lost races with a 503 and no PR", async () => {
    const g = fakeGithub(withSet({
      pullsList: [{ ref: "lpo/p/A-x", body: marker("A") }],
      hiddenRefs: ["lpo/p/B-aaa"],
    }));
    const err = await refused(proposeNew(cfg, args({ title: "Zzz" }), g.f));
    expect(err).toMatchObject({ status: 503, code: "busy" });
    expect(g.calls.filter((c) => c.startsWith("DELETE")).length).toBe(3);
    expect(g.calls.filter((c) => c.startsWith("POST") && c.endsWith("/pulls"))).toEqual([]);
    expect(g.createdRefs).toEqual([]);
  });
  it("refuses a moved base, an unchanged text and changed front matter, writing nothing", async () => {
    const moved = fakeGithub(withSet({ files: { "texts/lpo/bylaws.md": { sha: "b".repeat(40), text: "Line one.\n" } } }));
    expect(await refused(proposeNew(cfg, args(), moved.f))).toMatchObject({ status: 409, code: "base-moved" });
    expect(moved.calls.some((c) => c.includes("/git/refs") && c.startsWith("POST"))).toBe(false);
    const same = fakeGithub(withSet());
    expect(await refused(proposeNew(cfg, args({ text: "Line one.\n", baseSha: "a".repeat(40) }), same.f))).toMatchObject({ status: 400, code: "no-change" });
    const fm = fakeGithub(withSet({ files: { "texts/lpo/bylaws.md": { sha: "c".repeat(40), text: "---\ntitle: T\n---\nLine one.\n" } } }));
    expect(await refused(proposeNew(cfg, args({ baseSha: "c".repeat(40), text: "---\ntitle: X\n---\nLine one.\n" }), fm.f))).toMatchObject({ status: 400, code: "front-matter" });
  });
  it("refuses undeclared and missing blanks, and records declared ones in the body", async () => {
    const undeclared = fakeGithub(withSet());
    expect(await refused(proposeNew(cfg, args({ text: "Line one.\nSee [[X]].\n" }), undeclared.f))).toMatchObject({ status: 400, code: "bad-blanks" });
    const missing = fakeGithub(withSet());
    expect(await refused(proposeNew(cfg, args({ blanks: { X: { label: "L", candidates: ["a"] } } }), missing.f))).toMatchObject({ status: 400, code: "bad-blanks" });
    const g = fakeGithub(withSet());
    const r = await proposeNew(cfg, args({ text: "Line one.\nVote [[X]] now.\n", blanks: { X: { label: "L", candidates: ["a".repeat(100)] } } }), g.f);
    expect(r).toMatchObject({ id: "A" });
    const pr = g.bodies.find((b) => typeof b === "object" && b !== null && "head" in b) as Record<string, unknown>;
    const { meta } = parsePrBody(String(pr["body"]));
    expect(meta["blanks"]).toEqual({ X: { label: "L", candidates: ["a".repeat(100)] } });
    expect(String(pr["body"])).toContain("- " + "a".repeat(100));
  });
  it("refuses a missing, foreign, closed or unreadable parent", async () => {
    const missing = fakeGithub(withSet({ prs: {} }));
    expect(await refused(proposeNew(cfg, args({ parent: 7 }), missing.f))).toMatchObject({ status: 404, code: "not-found" });
    const foreign = fakeGithub(withSet({ prs: { 7: { ref: "other/p/7-x", body: marker("7") } } }));
    expect(await refused(proposeNew(cfg, args({ parent: 7 }), foreign.f))).toMatchObject({ status: 404, code: "not-found" });
    const closed = fakeGithub(withSet({ prs: { 7: { ref: "lpo/p/C-foo", body: marker("C"), extra: { state: "closed" } } } }));
    expect(await refused(proposeNew(cfg, args({ parent: 7 }), closed.f))).toMatchObject({ status: 409, code: "closed" });
    const unreadable = fakeGithub(withSet({ prs: { 7: { ref: "lpo/p/C-foo", body: "junk" } } }));
    expect(await refused(proposeNew(cfg, args({ parent: 7 }), unreadable.f))).toMatchObject({ status: 409, code: "parent-unreadable" });
  });
  it("refuses a future config before creating a proposal", async () => {
    const g = fakeGithub({ sets: { lpo: { text: SET_CONFIG.replace("v: 2", "v: 3") } } });
    await expect(proposeNew(cfg, args(), g.f)).rejects.toThrow(/config.yml v3/);
    expect(g.calls.filter(c => /^(POST|PUT|PATCH|DELETE) /.test(c) && c.includes("/repos/"))).toEqual([]);
  });
  it("refuses creation when any configured set remains legacy", async () => {
    const g = fakeGithub(withSet({ instance: { text: "v: 1\nsets: [lpo, other]\n" }, sets: { lpo: { text: SET_CONFIG }, other: { text: "v: 1\n" } } }));
    await expect(proposeNew(cfg, args(), g.f)).rejects.toThrow(/migrate config/);
    expect(g.calls.filter(c => /^(POST|PUT|PATCH|DELETE) /.test(c) && c.includes("/repos/"))).toEqual([]);
  });
  it("refuses an unknown document and a bad file or prefix in config", async () => {
    expect(await refused(proposeNew(cfg, args({ doc: "rules" }), fakeGithub(withSet()).f))).toMatchObject({ status: 400, code: "bad-doc" });
    const badFile = fakeGithub({ sets: { lpo: { text: SET_CONFIG.replace("file: bylaws.md", "file: sub/dir.md") } } });
    await expect(proposeNew(cfg, args(), badFile.f)).rejects.toThrow("texts/lpo/config.yml: bad documents");
    const badPrefix = fakeGithub({ sets: { lpo: { text: `branch_prefix: "../evil/"\n` + SET_CONFIG } } });
    await expect(proposeNew(cfg, args(), badPrefix.f)).rejects.toThrow("texts/lpo/config.yml: bad branch_prefix");
  });
  it("deletes the branch when the file write or PR create fails, and reports a 502 without detail", async () => {
    const put = fakeGithub(withSet({ putStatus: 500 }));
    await expect(proposeNew(cfg, args(), put.f)).rejects.toThrow("file write: 500");
    expect(put.createdRefs).toEqual([]);
    const pr = fakeGithub(withSet({ prCreateStatus: 500 }));
    await expect(proposeNew(cfg, args(), pr.f)).rejects.toThrow("PR create: 500");
    expect(pr.createdRefs).toEqual([]);
  });
  it("still succeeds when the label step fails, flagging the sync", async () => {
    const g = fakeGithub(withSet({ labelAddStatus: 500 }));
    const r = await proposeNew(cfg, args(), g.f);
    expect(r).toEqual({ number: 42, id: "A", labelSynced: false });
  });
  it("refuses without a default status for the kind, before creating any branch", async () => {
    const noDefault = fakeGithub({ sets: { lpo: { text: SET_CONFIG.replace(", default: true", "") } } });
    await expect(proposeNew(cfg, args(), noDefault.f)).rejects.toThrow("no default status");
    expect(noDefault.createdRefs).toEqual([]);
    expect(noDefault.calls.some((c) => c.includes("/git/refs") && c.startsWith("POST"))).toBe(false);
  });
  it("writes nothing for an invalid parent number", async () => {
    const g = fakeGithub(withSet());
    await expect(proposeNew(cfg, { ...args(), parent: 0 }, g.f)).rejects.toThrow("proposal lookup: 400");
    expect(g.calls.filter((c) => (c.startsWith("POST") || c.startsWith("PUT")) && c.includes("/repos/"))).toEqual([]);
    expect(g.createdRefs).toEqual([]);
  });
});

describe("config version boundaries", () => {
  it("refuses direct reads and proposal writes against legacy set configuration", async () => {
    const g = fakeGithub({ sets: { lpo: { text: "v: 1\nstatuses: []\ndocuments: []\n" } } });
    await expect(readSetConfig(cfg, "lpo", g.f)).rejects.toThrow(/migrate config/);
    await expect(proposal(cfg, 7, g.f)).rejects.toThrow(/migrate config/);
    expect(g.calls.filter(c => /^(POST|PUT|PATCH|DELETE) /.test(c) && c.includes("/repos/"))).toEqual([]);
  });
  it.each(["direct", "lookup"])("hides malformed YAML in %s errors without writes", async (mode) => {
    const g = fakeGithub({ sets: { lpo: { text: "v: [secret-marker\n" } } });
    const error = await (mode === "direct" ? readSetConfig(cfg, "lpo", g.f) : proposal(cfg, 7, g.f)).catch((e: unknown) => e);
    expect(String(error)).toContain("texts/lpo/config.yml");
    expect(String(error)).not.toContain("secret-marker");
    expect(g.calls.filter(c => /^(POST|PUT|PATCH|DELETE) /.test(c) && c.includes("/repos/"))).toEqual([]);
  });
  it.each(["v: 3\n", "v: secret-value\n"])("rejects %s in direct set reads before writes", async (version) => {
    const text = version + 'cycle: "2027"\ndocuments: [{id: bylaws, file: bylaws.md}]\nstatuses: []\n';
    const g = fakeGithub({ sets: { lpo: { text } } });
    await expect(readSetConfig(cfg, "lpo", g.f)).rejects.toThrow(/config.yml.*(v2|invalid version)/);
    expect(g.calls.filter(c => /^(PUT|PATCH|DELETE) /.test(c) || (c.startsWith("POST ") && !c.includes("/access_tokens")))).toEqual([]);
  });
  it.each(["v: 3\n", "v: secret-value\n", "- invalid\n"])("rejects %s in any set during proposal lookup", async (text) => {
    const g = fakeGithub({ instance: { text: "sets: [lpo, second]\n" }, sets: { second: { text } } });
    await expect(proposal(cfg, 7, g.f)).rejects.toThrow(/texts\/second\/config.yml/);
    expect(g.calls.filter(c => /^(PUT|PATCH|DELETE) /.test(c) || (c.startsWith("POST ") && !c.includes("/access_tokens")))).toEqual([]);
  });
});
