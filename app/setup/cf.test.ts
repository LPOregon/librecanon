import { describe, expect, it } from "vitest";
import { ApiError } from "../updater/cloudflare";
import { CfError, PER_PAGE, cf } from "./cf";
import { fakeCloudflare } from "./fake";

const answer = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

describe("the Cloudflare REST client", () => {
  it("follows result_info.total_pages", async () => {
    const pages: Record<string, number[]> = { "1": [1], "2": [2] };
    const seen: string[] = [];
    const f = (async (url: string) => {
      seen.push(url);
      const n = new URL(url).searchParams.get("page")!;
      return answer({ success: true, result: pages[n], result_info: { total_pages: 2 } });
    }) as unknown as typeof fetch;
    expect(await cf("a", "t", f).list("/access/apps")).toEqual([1, 2]);
    expect(seen[0]).toBe(`https://api.cloudflare.com/client/v4/accounts/a/access/apps?page=1&per_page=${PER_PAGE}`);
  });

  it("asks again after a full page when the list reports no total", async () => {
    const f = (async (url: string) => {
      const n = Number(new URL(url).searchParams.get("page"));
      return answer({ success: true, result: n === 1 ? Array.from({ length: PER_PAGE }, (_, i) => i) : [PER_PAGE] });
    }) as unknown as typeof fetch;
    expect((await cf("a", "t", f).list("/access/policies")).length).toBe(PER_PAGE + 1);
  });

  it("stops at a list that ignores page", async () => {
    const f = (async () => answer({ success: true, result: Array.from({ length: PER_PAGE }, (_, i) => i) })) as unknown as typeof fetch;
    expect((await cf("a", "t", f).list("/workers/scripts")).length).toBe(PER_PAGE);
  });

  it("throws an ApiError whose message has no token, body or Cloudflare text", async () => {
    const f = (async () =>
      answer({ success: false, errors: [{ code: 10000, message: "bad for ada@example.org" }] }, 403)) as unknown as typeof fetch;
    const error = await cf("a", "SECRET-TOKEN", f)("POST", "/tokens", { name: "BODY-TEXT" }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe("POST /tokens answered 403 (Cloudflare error 10000)");
    expect(error.message).not.toMatch(/SECRET-TOKEN|BODY-TEXT|ada@/);
    expect((error as CfError).detail).toBe("bad for [hidden]");
  });

  it("reports a network failure without the cause", async () => {
    const f = (async () => {
      throw new Error("connect ECONNREFUSED with SECRET");
    }) as unknown as typeof fetch;
    const error = await cf("a", "t", f)("GET", "/x?y=1").catch((e) => e);
    expect(error.message).toBe("GET /x got no answer");
  });

  it("passes a multipart body through untouched and sends JSON as JSON", async () => {
    const bodies: unknown[] = [];
    const heads: Record<string, string>[] = [];
    const f = (async (_u: string, init: RequestInit) => {
      bodies.push(init.body);
      heads.push(init.headers as Record<string, string>);
      return answer({ success: true, result: {} });
    }) as unknown as typeof fetch;
    const form = new FormData();
    form.append("metadata", "{}");
    await cf("a", "t", f)("PUT", "/workers/scripts/x", form);
    await cf("a", "t", f)("POST", "/tokens", { name: "n" });
    expect(bodies[0]).toBe(form);
    expect(heads[0]!["content-type"]).toBeUndefined();
    expect(bodies[1]).toBe('{"name":"n"}');
    expect(heads[1]!["content-type"]).toBe("application/json");
  });

  it("reads absolute paths and a raw text answer", async () => {
    const urls: string[] = [];
    const f = (async (url: string) => {
      urls.push(url);
      return new Response(url.includes("/values/") ? "raw" : JSON.stringify({ success: true, result: [] }), {
        status: url.includes("gone") ? 404 : 200,
      });
    }) as unknown as typeof fetch;
    const c = cf("a", "t", f);
    await c("GET", "/accounts");
    await c("GET", "/user/tokens/verify");
    expect(urls).toEqual(["https://api.cloudflare.com/client/v4/accounts", "https://api.cloudflare.com/client/v4/user/tokens/verify"]);
    expect(await c.text("/storage/kv/namespaces/k/values/last")).toBe("raw");
    expect(await c.text("/storage/kv/namespaces/k/values/gone")).toBeNull();
  });

  it("the fake refuses a wrong token the way Cloudflare does", async () => {
    const fake = fakeCloudflare();
    const error = await cf("acct", "wrong", fake.fetch)("GET", "/workers/subdomain").catch((e) => e);
    expect(error.message).toBe("GET /workers/subdomain answered 401 (Cloudflare error 10000)");
    expect(await cf("acct", fake.state.token, fake.fetch)("GET", "/workers/subdomain")).toEqual({ subdomain: "team" });
  });
});
