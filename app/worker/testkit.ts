// Test-only: the request helpers and the race wrapper the write-endpoint tests share (see propose.test.ts for the original).
import { fingerprint } from "../src/core/members";
import type { D1, D1Statement } from "./d1";
import { handleWrite, type WriteDeps } from "./write";

export const KEY = "test-fingerprint-key";
export const ORIGIN = "https://example.org";
export const NOW = "2026-11-17T09:00:00Z";

export function writeKit(getDb: () => D1) {
  const deps = (over: Partial<WriteDeps> = {}): WriteDeps => ({
    db: getDb(),
    verify: async (r) => ({ email: r.headers.get("x-email") ?? "pat@example.org" }),
    fingerprint: (email) => fingerprint(email, KEY),
    now: () => NOW,
    ...over,
  });
  const call = (path: string, body: Record<string, unknown>, as = "pat@example.org", d: WriteDeps = deps()) =>
    handleWrite(new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, "x-email": as }, body: JSON.stringify(body) }), d) as Promise<Response>;
  /** A D1 that, right after the first standalone read matching `match`, runs `action` once: a write landing between a check and its commit. A wrapped statement cannot go into batch(). */
  const afterRead = (match: string | ((sql: string) => boolean), action: () => Promise<unknown>): D1 => {
    const db = getDb();
    const matches = (sql: string) => (typeof match === "string" ? sql.includes(match) : match(sql));
    let fired = false;
    const wrap = (st: D1Statement): D1Statement => ({
      bind: (...v) => wrap(st.bind(...v)),
      first: async () => {
        const r = await st.first();
        if (!fired) ((fired = true), await action());
        return r as never;
      },
      all: async () => {
        const r = await st.all();
        if (!fired) ((fired = true), await action());
        return r as never;
      },
      run: () => st.run(),
    });
    return { prepare: (sql) => (matches(sql) ? wrap(db.prepare(sql)) : db.prepare(sql)), batch: (s) => db.batch(s) };
  };
  return { deps, call, afterRead };
}

/** A D1 that runs `action` right after its `n`th batch: the 1st is handleWrite's sign-in lookup, the 2nd the handler's reads. Something lands between a check and its commit. */
export const afterBatch = (db: D1, n: number, action: () => Promise<unknown>): D1 => {
  let seen = 0;
  return {
    prepare: (sql) => db.prepare(sql),
    batch: async (s) => {
      const r = await db.batch(s);
      if (++seen === n) await action();
      return r;
    },
  };
};

/** A stand-in for the edge cache that records what happens to it; the Cache API itself is the platform's, the SQL is real. */
export const fakeCache = () => {
  const store = new Map<string, { body: string; headers: Headers }>();
  const log = { matches: 0, puts: 0 };
  return {
    store, log,
    cache: {
      match: async (key: string) => (log.matches++, store.has(key) ? new Response(store.get(key)!.body) : undefined),
      put: async (key: string, res: Response) => (log.puts++, void store.set(key, { body: await res.text(), headers: new Headers(res.headers) })),
    },
  };
};
export const json = async (res: Response) => JSON.parse(await res.text()) as Record<string, unknown>;
