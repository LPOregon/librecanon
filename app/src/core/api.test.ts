import { describe, expect, it, beforeEach } from "vitest";
import { snapshot } from "./state";
import { ENGINE_VERSION, type Snapshot } from "./snapshot";
import {
  apiFetch,
  backoff,
  instanceBase,
  buildIssueComment,
  buildStatusComment,
  canFold,
  foldIn,
  labelSyncOps,
  parseStatusComment,
  postComment,
  RateLimited,
  resetInstanceRepo,
  resetRateState,
  retryDelay,
  setInstanceRepo,
  setStatus,
  shouldStopLive,
  throttle,
  trackLimits,
  updateBranch,
  withdrawPr,
} from "./api";

beforeEach(() => {
  snapshot.set({ v: 2 } as Snapshot);
  resetRateState();
  resetInstanceRepo();
});

it("refuses direct mutations from a legacy snapshot", async () => {
  setInstanceRepo("o", "r");
  snapshot.set({ v: 1 } as Snapshot);
  const paths: string[] = [];
  const fetchImpl = (async (url) => { paths.push(String(url)); return new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2 } })); }) as typeof fetch;
  await expect(postComment({ number: 1, body: "test" }, fetchImpl)).rejects.toThrow(/reload|migration/i);
  expect(paths).toEqual(["./data/version.json"]);
});

it("checks deployed formats before a direct mutation from a v2 snapshot", async () => {
  setInstanceRepo("o", "r");
  snapshot.set({ v: 2 } as Snapshot);
  const paths: string[] = [];
  const fetchImpl = (async (url) => { paths.push(String(url)); return new Response(JSON.stringify({ engine: "old", formats: { snapshot: 1, config: 1 } })); }) as typeof fetch;
  await expect(postComment({ number: 1, body: "test" }, fetchImpl)).rejects.toThrow(/reload/i);
  expect(paths).toEqual(["./data/version.json"]);
});

it("refuses raw mutations when the snapshot is absent or deployment is stale", async () => {
  setInstanceRepo("o", "r");
  snapshot.set(null);
  const paths: string[] = [];
  const fetchImpl = (async (url) => { paths.push(String(url)); return new Response(JSON.stringify({ engine: "old", formats: { snapshot: 1, config: 1 } })); }) as typeof fetch;
  await expect(apiFetch("/issues/1/comments", { method: "POST" }, fetchImpl)).rejects.toThrow();
  expect(paths).toEqual([]);
  snapshot.set({ v: 2 } as Snapshot);
  await expect(apiFetch("/issues/1/comments", { method: "POST" }, fetchImpl)).rejects.toThrow(/reload/i);
  expect(paths).toEqual(["./data/version.json"]);
});


describe("issue comments", () => {
  it("writes marker + quote + body", () => {
    expect(buildIssueComment("Jane Doe", "old text", "agree")).toBe(
      "<!-- by: Jane Doe -->\n> old text\n\nagree\n",
    );
  });

  it("omits the quote block without a selection", () => {
    expect(buildIssueComment("Jane Doe", undefined, "agree")).toBe(
      "<!-- by: Jane Doe -->\nagree\n",
    );
  });
});

describe("status comments", () => {
  it("round-trips a note starting with # (regression: parsed as null)", () => {
    const parsed = parseStatusComment(buildStatusComment("adopted", { note: "#7 adopted" }));
    expect(parsed["note"]).toBe("#7 adopted");
    expect(parsed["status"]).toBe("adopted");
    expect(parsed["v"]).toBe(1);
  });

  it("throws without the marker", () => {
    expect(() => parseStatusComment("just a comment")).toThrow("no status marker");
  });

  it("refuses newer block versions but accepts a missing v as 1", () => {
    expect(() => parseStatusComment("<!-- status\nv: 2\nstatus: adopted\n-->")).toThrow("unsupported block v");
    expect(parseStatusComment("<!-- status\nstatus: adopted\n-->")["status"]).toBe("adopted");
  });
});

describe("task 5: comment / status / fold", () => {
  const statuses = [
    { id: "pending", label: "Pending", applies_to: ["amendment"] as Array<"proposal" | "amendment"> },
    { id: "adopted", label: "Adopted", applies_to: ["amendment"] as Array<"proposal" | "amendment">, enables_fold: true },
  ];

  it("gates fold on enables_fold", () => {
    expect(canFold(statuses, "adopted")).toBe(true);
    expect(canFold(statuses, "pending")).toBe(false);
  });

  it("label sync drops the old status:* when setting a new one", () => {
    expect(labelSyncOps(["status:pending", "topic:x"], "adopted")).toEqual({
      add: ["status:adopted"],
      remove: ["status:pending"],
    });
  });

  it("posts comment, status + labels, merge PUT, withdraw PATCH", async () => {
    setInstanceRepo("owner", "repo");
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith("version.json")) return new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2 } }));
      const base = "https://api.github.com/repos/owner/repo";
      const path = String(url).replace(base, "");
      let body: unknown;
      try {
        body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
      } catch {
        body = init?.body;
      }
      calls.push({ method: (init?.method ?? "GET").toUpperCase(), path, body });
      if (path === "/issues/43") {
        return new Response(JSON.stringify({ labels: [{ name: "status:pending" }] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;
    const headers = { authorization: "Bearer t" };
    await postComment({ number: 43, quote: "old text", body: "agree", headers }, fetchImpl);
    await setStatus({ number: 43, status: "adopted", record: { note: "ok" }, headers }, fetchImpl);
    await foldIn({ number: 43, headers }, fetchImpl);
    await withdrawPr({ number: 43, headers }, fetchImpl);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /issues/43/comments",
      "GET /issues/43",
      "POST /issues/43/comments",
      "POST /issues/43/labels",
      "DELETE /issues/43/labels/status%3Apending",
      "PUT /pulls/43/merge",
      "PATCH /pulls/43",
    ]);
    expect(calls[0]!.body).toEqual({ body: "> old text\n\nagree\n" });
  });
});

describe("rate budget", () => {
  it("stops live reads under 10% of 5000", () => {
    const now = Date.now();
    expect(shouldStopLive({ remaining: 400, resetAt: 0, blockedUntil: 0 }, now)).toBe(true);
    expect(shouldStopLive({ remaining: 5000, resetAt: 0, blockedUntil: 0 }, now)).toBe(false);
  });

  it("stops while blocked", () => {
    const now = Date.now();
    expect(shouldStopLive({ remaining: 5000, resetAt: 0, blockedUntil: now + 1000 }, now)).toBe(true);
  });

  it("clamps a negative remaining header to zero", () => {
    trackLimits(
      new Response(null, {
        headers: { "x-ratelimit-remaining": "-5", "x-ratelimit-reset": "1234567890" },
      }),
    );
    expect(backoff.remaining).toBe(0);
  });

  it("stops GET reads under 10% of the shared budget but lets writes through", async () => {
    setInstanceRepo("o", "r");
    try {
      trackLimits(
        new Response(null, {
          headers: { "x-ratelimit-remaining": "400", "x-ratelimit-reset": "1234567890" },
        }),
      );
      const fetchImpl = (async (url) => new Response(String(url).endsWith("version.json") ? JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2 } }) : "{}", { status: 200 })) as typeof fetch;
      await expect(apiFetch("/pulls", {}, fetchImpl)).rejects.toBeInstanceOf(RateLimited);
      await expect(apiFetch("/pulls", { method: "POST" }, fetchImpl)).resolves.toBeInstanceOf(Response);
    } finally {
      resetInstanceRepo();
    }
  });

  it("tracks remaining/reset from every response", () => {
    trackLimits(
      new Response(null, {
        headers: { "x-ratelimit-remaining": "4999", "x-ratelimit-reset": "1234567890" },
      }),
    );
    expect(backoff.remaining).toBe(4999);
    expect(backoff.resetAt).toBe(1234567890 * 1000);
  });

  it("throws without a configured repo, never a relative URL", async () => {
    await expect(apiFetch("/pulls")).rejects.toThrow("no repo configured");
    expect(instanceBase).toThrow("no repo configured");
  });

  it("prefers retry-after on 403", async () => {
    setInstanceRepo("o", "r");
    const before = Date.now();
    const reset = Math.floor(before / 1000) + 999;
    const fetchImpl = (async () =>
      new Response(null, {
        status: 403,
        headers: { "retry-after": "30", "x-ratelimit-reset": String(reset) },
      })) as typeof fetch;
    await expect(apiFetch("/pulls", {}, fetchImpl)).rejects.toBeInstanceOf(RateLimited);
    expect(backoff.blockedUntil).toBeGreaterThanOrEqual(before + 30_000);
    expect(backoff.blockedUntil).toBeLessThan(before + 31_000);
  });

  it("falls back to x-ratelimit-reset, then +60s", async () => {
    setInstanceRepo("o", "r");
    const reset = 1_800_000_000;
    const f1 = (async () =>
      new Response(null, { status: 429, headers: { "x-ratelimit-reset": String(reset) } })) as typeof fetch;
    const err = await apiFetch("/x", {}, f1).catch((e) => e);
    expect(err).toBeInstanceOf(RateLimited);
    expect((err as RateLimited).retryAt).toBe(reset * 1000);
    const before = Date.now();
    const f2 = (async () => new Response(null, { status: 429 })) as typeof fetch;
    await expect(apiFetch("/x", {}, f2)).rejects.toBeInstanceOf(RateLimited);
    expect(backoff.blockedUntil).toBeGreaterThanOrEqual(before + 60_000);
  });

  it("backs off exponentially with a cap", () => {
    expect(retryDelay(1)).toBe(1000);
    expect(retryDelay(2)).toBe(2000);
    expect(retryDelay(3)).toBe(4000);
    expect(retryDelay(7)).toBe(60_000);
    expect(retryDelay(20)).toBe(60_000);
  });

  it("raises the floor across consecutive throttles, resets on success", async () => {
    setInstanceRepo("o", "r");
    const throttled = (async () =>
      new Response(null, { status: 429, headers: { "retry-after": "1" } })) as typeof fetch;
    const ok = (async () => new Response("{}", { status: 200 })) as typeof fetch;
    const before = Date.now();
    await expect(apiFetch("/x", {}, throttled)).rejects.toBeInstanceOf(RateLimited);
    await expect(apiFetch("/x", {}, throttled)).rejects.toBeInstanceOf(RateLimited);
    await expect(apiFetch("/x", {}, throttled)).rejects.toBeInstanceOf(RateLimited);
    expect(throttle.attempts).toBe(3);
    expect(backoff.blockedUntil).toBeGreaterThanOrEqual(before + 4000);
    await apiFetch("/x", {}, ok);
    expect(throttle.attempts).toBe(0);
  });

  it("sends base URL + auth passthrough + accept", async () => {
    setInstanceRepo("owner", "repo");
    let gotUrl = "";
    let gotInit: RequestInit = {};
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      gotUrl = String(url);
      gotInit = init ?? {};
      return new Response("{}", { status: 200, headers: { "x-ratelimit-remaining": "4999" } });
    }) as typeof fetch;
    await apiFetch("/pulls?state=all", { headers: { authorization: "Bearer secret" } }, fetchImpl);
    expect(gotUrl).toBe("https://api.github.com/repos/owner/repo/pulls?state=all");
    expect(new Headers(gotInit.headers).get("accept")).toBe("application/vnd.github+json");
    expect(new Headers(gotInit.headers).get("authorization")).toBe("Bearer secret");
    expect(backoff.remaining).toBe(4999);
  });
});

describe("updateBranch", () => {
  const args = {
    branch: "7-fix-typo",
    baseHead: "base-sha",
    branchHead: "branch-sha",
    baseTree: "base-tree-sha",
    message: "Update 7-fix-typo onto main",
    changes: [{ path: "texts/lpo/bylaws.md", text: "new text\n" }],
  };

  it("commits blobs → tree on the new base tree → merge commit → ref move", async () => {
    setInstanceRepo("owner", "repo");
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const shas = { blob: "blob-sha", tree: "tree-sha", commit: "commit-sha" };
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith("version.json")) return new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2 } }));
      calls.push({ url: String(url), init: init ?? {} });
      const body = calls.length === 1 ? { sha: shas.blob }
        : calls.length === 2 ? { sha: shas.tree }
        : { sha: shas.commit };
      return new Response(JSON.stringify(body), { status: calls.length < 4 ? 201 : 200 });
    }) as typeof fetch;
    await expect(updateBranch(args, fetchImpl)).resolves.toBe("commit-sha");
    expect(calls.map((c) => [c.init.method, c.url.replace("https://api.github.com/repos/owner/repo", "")])).toEqual([
      ["POST", "/git/blobs"],
      ["POST", "/git/trees"],
      ["POST", "/git/commits"],
      ["PATCH", "/git/refs/heads/7-fix-typo"],
    ]);
    const bodies = calls.map((c) => JSON.parse(c.init.body as string));
    expect(bodies[0]).toEqual({ content: "new text\n", encoding: "utf-8" });
    expect(bodies[1]).toEqual({
      base_tree: "base-tree-sha",
      tree: [{ path: "texts/lpo/bylaws.md", mode: "100644", type: "blob", sha: "blob-sha" }],
    });
    expect(bodies[2]).toEqual({ message: "Update 7-fix-typo onto main", tree: "tree-sha", parents: ["branch-sha", "base-sha"] });
    expect(bodies[3]).toEqual({ sha: "commit-sha" });
  });

  it("refuses an empty change list instead of committing an empty merge", async () => {
    setInstanceRepo("owner", "repo");
    const fetchImpl = (async () => new Response("{}", { status: 201 })) as typeof fetch;
    await expect(updateBranch({ ...args, changes: [] }, fetchImpl)).rejects.toThrow("at least one changed document");
  });
});
