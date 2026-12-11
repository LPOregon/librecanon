import { ApiError } from "../updater/cloudflare";

// The Cloudflare REST client of the setup CLI (SPEC.md §15, "Instance setup"). No dependency: `fetch` and JSON.
// A call never puts a request body or header into an error, so a token or a secret cannot reach a log through one.

/** A fixed, safe message for the operator (never a token, an address or Cloudflare's raw answer). */
export class SetupError extends Error {}

/** An ApiError that also keeps Cloudflare's own message in `detail` (scrubbed), for code that must tell two failures apart; it is not in `message`. */
export class CfError extends ApiError {
  detail: string;
  constructor(method: string, path: string, status: number, errors: { code?: unknown; message?: unknown }[]) {
    super(
      method,
      path,
      status,
      errors.map((e) => e?.code).filter((c): c is number => typeof c === "number"),
    );
    const said = errors.map((e) => (typeof e?.message === "string" ? e.message : "")).find(Boolean) ?? "";
    this.detail = said.replace(/\S+@\S+|[0-9a-f]{32,}/gi, "[hidden]").slice(0, 200);
  }
}

export type Cf = {
  /** The `result` of one call; `path` is relative to `/accounts/{accountId}` (a path starting `/user/`, `/zones` or `/accounts` is absolute). */
  (method: string, path: string, body?: object | FormData | string): Promise<any>;
  /** A GET that returns a paged list, followed to its last page. */
  list(path: string): Promise<any[]>;
  /** The raw text of a GET (a KV value); null when the answer is 404. */
  text(path: string): Promise<string | null>;
  accountId: string;
};

export const PER_PAGE = 50;
const BASE = "https://api.cloudflare.com/client/v4";
const absolute = (path: string): boolean => /^\/(user\/|zones|accounts)/.test(path);

// `fetcher` is called as a plain function: a Workers `fetch` called as a method of another object throws "Illegal invocation".
export function cf(accountId: string, token: string, fetcher: typeof fetch = fetch): Cf {
  const send = async (method: string, path: string, body?: object | FormData | string): Promise<Response> => {
    const headers: Record<string, string> = { authorization: `Bearer ${token}` };
    const json = body !== undefined && typeof body !== "string" && !(body instanceof FormData);
    if (json) headers["content-type"] = "application/json";
    try {
      return await fetcher(BASE + (absolute(path) ? path : `/accounts/${accountId}${path}`), {
        method,
        headers,
        body: json ? JSON.stringify(body) : (body as FormData | string | undefined),
      });
    } catch {
      throw new CfError(method, path.split("?")[0]!, 0, []);
    }
  };
  const answer = async (res: Response): Promise<any> => (await res.json().catch(() => null)) ?? {};
  const fail = (method: string, path: string, status: number, a: any): CfError =>
    new CfError(method, path.split("?")[0]!, status, Array.isArray(a?.errors) ? a.errors : []);

  const call = (async (method: string, path: string, body?: object | FormData | string) => {
    const res = await send(method, path, body);
    const a = await answer(res);
    if (!res.ok || a.success === false) throw fail(method, path, res.status, a);
    return a.result;
  }) as Cf;

  call.accountId = accountId;
  call.text = async (path) => {
    const res = await send("GET", path);
    if (res.status === 404) return null;
    if (!res.ok) throw fail("GET", path, res.status, await answer(res));
    return res.text();
  };
  call.list = async (path) => {
    const items: any[] = [];
    for (let page = 1; page <= 100; page++) {
      const res = await send("GET", `${path}${path.includes("?") ? "&" : "?"}page=${page}&per_page=${PER_PAGE}`);
      const a = await answer(res);
      if (!res.ok || a.success === false) throw fail("GET", path, res.status, a);
      const result: unknown = a.result;
      if (!Array.isArray(result)) return result === undefined ? items : [result];
      if (result.length && items.length && JSON.stringify(items[0]) === JSON.stringify(result[0])) return items; // a list that ignores `page` answers the same page again
      items.push(...result);
      const pages: unknown = a.result_info?.total_pages; // not every list reports it: then a full page means ask again
      if (typeof pages === "number" && pages > 0 ? page >= pages : result.length < PER_PAGE) return items;
    }
    throw new SetupError(`Cloudflare API GET ${path.split("?")[0]} failed: the list does not end`);
  };
  return call;
}
