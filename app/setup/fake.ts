import { DatabaseSync } from "node:sqlite";

// A fake Cloudflare for the setup tests: an in-memory account behind a `fetch`. D1 is a real node:sqlite database (all or nothing per call, the
// way D1's query endpoint is assumed to behave: the live gate checks it), the rest is plain data. It answers only what setup calls.

type FakeBinding = { type: string; name: string; [k: string]: unknown };
// `by` is the version's `workers/triggered_by`, as the real API labels it: only an upload carries a `workers/tag`; a secret put or a settings
// change makes a newer version with the code of the one before and no tag (confirmed live, 2026-12-10).
type FakeVersion = { id: string; tag: string | null; by: string; bindings: FakeBinding[]; module: string; meta: any; created: number };
export type FakeScript = {
  versions: FakeVersion[];
  live: string;
  secrets: Map<string, string>;
  crons: string[];
  subdomain: { enabled: boolean; previews_enabled: boolean } | null;
};
type FakeToken = { id: string; name: string; value: string; status: string; policies: any[]; expires_on?: string };
export type FakeState = {
  /** Every call, in order; the path has no query. A secret's `text` is replaced by "<secret>" (the rest is recorded as sent). */
  requests: { method: string; path: string; query: string; body: unknown }[];
  accounts: { id: string; name: string }[];
  subdomain: string | null;
  authDomain: string | null;
  dbs: { id: string; name: string; db: DatabaseSync }[];
  kv: { id: string; title: string; values: Map<string, string> }[];
  scripts: Map<string, FakeScript>;
  idps: any[];
  policies: any[];
  apps: any[];
  tokens: FakeToken[];
  groups: { id: string; name: string }[];
  /** Permission group names the token making the calls holds (what `GET /tokens/{id}` shows for it). */
  holds: string[];
  token: string;
  count: number;
};
export type FakeOpts = {
  token?: string;
  accountId?: string;
  subdomain?: string | null;
  authDomain?: string | null;
  holds?: string[];
  groups?: string[];
};

const SETUP_TOKEN_ID = "setup-token-id";
const ACCOUNT = "acct";

// The groups a hand-made setup token holds in the tests, and the ones the minted tokens use (tokens.ts PERMISSIONS keeps the same names).
export const DEFAULT_GROUPS = [
  "Workers Admin",
  "D1 Write",
  "Workers KV Storage Write",
  "Access: Apps Write",
  "Access: Organizations Identity Providers and Groups Write",
  "Access: Policies Write",
  "Account API Tokens Write",
];

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (result: unknown, info?: object): Response =>
  json(200, { success: true, errors: [], result, ...(info ? { result_info: info } : {}) });
const fail = (status: number, code: number, message: string): Response =>
  json(status, { success: false, errors: [{ code, message }], result: null });

export function fakeCloudflare(opts: FakeOpts = {}): {
  fetch: typeof fetch;
  state: FakeState;
  db(name: string): DatabaseSync;
  script(name: string): FakeScript | undefined;
  app(name: string): any;
  release(name: string, tag: string | null): void;
} {
  const account = opts.accountId ?? ACCOUNT;
  const state: FakeState = {
    requests: [],
    accounts: [{ id: account, name: "account" }],
    subdomain: opts.subdomain === undefined ? "team" : opts.subdomain,
    authDomain: opts.authDomain === undefined ? "team.cloudflareaccess.com" : opts.authDomain,
    dbs: [],
    kv: [],
    scripts: new Map(),
    idps: [],
    policies: [],
    apps: [],
    tokens: [{ id: SETUP_TOKEN_ID, name: "setup", value: opts.token ?? "SETUP-TOKEN-VALUE", status: "active", policies: [] }],
    groups: (opts.groups ?? DEFAULT_GROUPS).map((name, i) => ({ id: `group-${i}`, name })),
    holds: opts.holds ?? DEFAULT_GROUPS,
    token: opts.token ?? "SETUP-TOKEN-VALUE",
    count: 0,
  };
  const id = (kind: string): string => `${kind}${++state.count}`;

  const counted = (x: any): any => {
    if (!("decision" in x)) return x;
    return { ...x, app_count: x.app_count ?? state.apps.filter((a) => (a.policies ?? []).some((p: any) => p.id === x.id)).length };
  };

  const readBody = async (init: RequestInit | undefined): Promise<{ raw: unknown; recorded: unknown }> => {
    const body = init?.body;
    if (typeof body === "string") {
      try {
        return { raw: JSON.parse(body), recorded: JSON.parse(body) };
      } catch {
        return { raw: body, recorded: body };
      }
    }
    if (body instanceof FormData) {
      const form: Record<string, unknown> = {};
      for (const [k, v] of body.entries()) {
        const json = k === "metadata" || k === "settings";
        form[k] = json ? JSON.parse(typeof v === "string" ? v : await v.text()) : typeof v === "string" ? v : `<file ${v.size} bytes>`;
      }
      return { raw: body, recorded: { form } };
    }
    return { raw: undefined, recorded: undefined };
  };

  const crud = (kind: "identity_providers" | "policies" | "apps", store: any[], method: string, rest: string, body: any): Response => {
    const ident = rest.replace(/^\//, "");
    if (ident && !store.some((x) => x.id === ident)) return fail(404, 10001, "not found");
    if (method === "GET") return ok(ident ? counted(store.find((x) => x.id === ident)) : store.map(counted));
    if (method === "DELETE") {
      store.splice(
        store.findIndex((x) => x.id === ident),
        1,
      );
      return ok({ id: ident });
    }
    const old = store.find((x) => x.id === ident);
    const made = state.count + 1;
    const next = { id: ident || id(kind), aud: old?.aud ?? `aud${made}`, ...body };
    if (kind === "apps") {
      // the API answers an application with its policies as objects
      next.policies = (next.policies as string[]).map((i) => ({ id: i, name: state.policies.find((p) => p.id === i)?.name }));
    }
    if (old) store[store.indexOf(old)] = next;
    else store.push(next);
    return ok(next);
  };

  const annotations = (v: FakeVersion) => ({ "workers/triggered_by": v.by, ...(v.tag ? { "workers/tag": v.tag } : {}) });
  const script = (name: string): FakeScript | undefined => state.scripts.get(name);
  const live = (s: FakeScript): FakeVersion => s.versions.find((v) => v.id === s.live)!;
  const shown = (s: FakeScript, v: FakeVersion): FakeBinding[] => [
    ...v.bindings,
    ...[...s.secrets.keys()].map((name) => ({ type: "secret_text", name })),
  ];

  // A secret put or a settings change: a new live version, the same code, bindings as given, no tag.
  const derive = (s: FakeScript, by: string, bindings?: FakeBinding[]): FakeVersion => {
    const from = live(s);
    const v: FakeVersion = { ...from, id: id("version"), tag: null, by, bindings: bindings ?? from.bindings, created: state.count };
    s.versions.push(v);
    s.live = v.id;
    return v;
  };

  const addVersion = (s: FakeScript, meta: any, module: string): FakeVersion => {
    const v: FakeVersion = {
      id: id("version"),
      tag: meta?.annotations?.["workers/tag"] ?? null,
      by: "upload",
      bindings: meta?.bindings ?? [],
      module,
      meta,
      created: state.count,
    };
    s.versions.push(v);
    s.live = v.id;
    return v;
  };

  const route = async (method: string, path: string, query: string, init: RequestInit | undefined, body: any): Promise<Response> => {
    const auth = new Headers(init?.headers).get("authorization");
    if (path.endsWith("/workers/assets/upload"))
      return auth === "Bearer upload-jwt" ? ok({ jwt: "completion-jwt" }) : fail(401, 10000, "bad upload token");
    if (auth !== `Bearer ${state.token}`) return fail(401, 10000, "Authentication error");
    let m: RegExpMatchArray | null;
    if (path === "/accounts" && method === "GET") return ok(state.accounts);
    if (path === "/user/tokens/verify") return fail(404, 1000, "not a user token");
    if (!path.startsWith(`/accounts/${account}/`)) return fail(404, 7003, "no such account");
    const p = path.slice(`/accounts/${account}`.length);

    // Access
    if (p === "/access/organizations" && method === "GET")
      return state.authDomain ? ok({ auth_domain: state.authDomain }) : fail(404, 10001, "no zero trust");
    if ((m = p.match(/^\/access\/(identity_providers|policies|apps)(\/[^/]+)?$/))) {
      const kind = m[1] as "identity_providers" | "policies" | "apps";
      const store = kind === "identity_providers" ? state.idps : kind === "policies" ? state.policies : state.apps;
      return crud(kind, store, method, m[2] ?? "", body);
    }

    // D1
    if (p === "/d1/database" && method === "GET")
      return ok(
        state.dbs.map((d) => ({ uuid: d.id, name: d.name })),
        { total_pages: 1 },
      );
    if (p === "/d1/database" && method === "POST") {
      const row = { id: id("db"), name: String(body.name), db: new DatabaseSync(":memory:") };
      state.dbs.push(row);
      return ok({ uuid: row.id, name: row.name });
    }
    if ((m = p.match(/^\/d1\/database\/([^/]+)\/query$/)) && method === "POST") {
      const row = state.dbs.find((d) => d.id === m![1]);
      if (!row) return fail(404, 7404, "no such database");
      const sql = String(body.sql);
      try {
        if (/^\s*SELECT\b/i.test(sql)) return ok([{ results: row.db.prepare(sql).all(), success: true, meta: {} }]);
        row.db.exec("BEGIN");
        try {
          row.db.exec(sql);
          row.db.exec("COMMIT");
        } catch (e) {
          row.db.exec("ROLLBACK");
          throw e;
        }
        return ok([{ results: [], success: true, meta: {} }]);
      } catch (e) {
        return fail(400, 7500, `${(e as Error).message}: SQLITE_ERROR`);
      }
    }

    // KV
    if (p === "/storage/kv/namespaces" && method === "GET")
      return ok(
        state.kv.map(({ id: i, title }) => ({ id: i, title })),
        { total_pages: 1 },
      );
    if (p === "/storage/kv/namespaces" && method === "POST") {
      const row = { id: id("kv"), title: String(body.title), values: new Map<string, string>() };
      state.kv.push(row);
      return ok({ id: row.id, title: row.title });
    }
    if ((m = p.match(/^\/storage\/kv\/namespaces\/([^/]+)\/values\/([^/]+)$/)) && method === "GET") {
      const value = state.kv.find((k) => k.id === m![1])?.values.get(decodeURIComponent(m[2]!));
      return value === undefined ? fail(404, 10009, "key not found") : new Response(value, { status: 200 });
    }

    // Workers
    if (p === "/workers/subdomain" && method === "GET")
      return state.subdomain ? ok({ subdomain: state.subdomain }) : fail(404, 10007, "no subdomain");
    if (p === "/workers/scripts" && method === "GET") return ok([...state.scripts.keys()].map((i) => ({ id: i })));
    if ((m = p.match(/^\/workers\/scripts\/([^/]+)$/)) && method === "PUT") {
      const form = init?.body as FormData;
      const meta = JSON.parse(await (form.get("metadata") as Blob).text());
      const file = form.get(meta.main_module) as File;
      const name = m[1]!;
      const s = script(name) ?? { versions: [], live: "", secrets: new Map(), crons: [], subdomain: null };
      state.scripts.set(name, s);
      addVersion(s, meta, await file.text());
      return ok({ id: name });
    }
    if (
      (m = p.match(
        /^\/workers\/scripts\/([^/]+)\/(secrets|schedules|subdomain|deployments|settings|assets-upload-session|versions(?:\/[^/]+)?)$/,
      ))
    ) {
      const s = script(m[1]!);
      if (!s) return fail(404, 10007, "no such script");
      const what = m[2]!;
      if (what === "secrets") {
        if (method === "GET") return ok([...s.secrets.keys()].map((name) => ({ name, type: "secret_text" })));
        // as the real API (2026-12-10): no secret while the newest version is not the live one (after a rollback)
        if (s.versions.length && s.versions.at(-1)!.id !== s.live) return fail(400, 10215, "the latest version isn't currently deployed");
        s.secrets.set(String(body.name), String(body.text));
        if (s.versions.length) derive(s, "secret");
        return ok({ name: body.name, type: "secret_text" });
      }
      if (what === "schedules") {
        if (method === "PUT") s.crons = (body as { cron: string }[]).map((c) => c.cron);
        return ok({ schedules: s.crons.map((cron) => ({ cron })) });
      }
      if (what === "subdomain") {
        if (method === "POST") s.subdomain = { enabled: !!body.enabled, previews_enabled: !!body.previews_enabled };
        return ok(s.subdomain ?? { enabled: false, previews_enabled: false });
      }
      if (what === "deployments" && method === "POST") {
        const to = (body.versions as { version_id: string }[])[0]!.version_id;
        if (!s.versions.some((v) => v.id === to)) return fail(404, 10211, "no such version");
        s.live = to;
        return ok({ id: id("deployment") });
      }
      if (what === "deployments")
        return ok({
          deployments: [{ id: "d", created_on: String(1000 + state.count), versions: [{ version_id: s.live, percentage: 100 }] }],
        });
      if (what === "settings" && method === "PATCH") {
        // as the real API (2026-12-24): no settings change while the newest version is not the live one
        if (s.versions.length && s.versions.at(-1)!.id !== s.live) return fail(400, 10214, "the latest version isn't currently deployed");
        // a binding sent as {type:"inherit"} keeps the one already there; every other one is replaced
        const sent: FakeBinding[] = JSON.parse(await ((init?.body as FormData).get("settings") as Blob).text()).bindings ?? [];
        const kept = new Map(live(s).bindings.map((b) => [b.name, b]));
        // the real API labels this version `triggered_by: "upload"` although no code changed
        const v = derive(s, "upload", sent.map((b) => (b.type === "inherit" ? kept.get(b.name)! : b)).filter(Boolean));
        return ok({ bindings: shown(s, v) });
      }
      if (what === "assets-upload-session" && method === "POST")
        return ok({ jwt: "upload-jwt", buckets: [Object.values(body.manifest as Record<string, { hash: string }>).map((f) => f.hash)] });
      if (what === "versions" && method === "POST") {
        // not deployed: a version is only made; bindings sent as {type:"inherit"} take the live version's
        const form = init?.body as FormData;
        const meta = JSON.parse(await (form.get("metadata") as Blob).text());
        const kept = new Map(live(s).bindings.map((b) => [b.name, b]));
        const v: FakeVersion = {
          id: id("version"),
          tag: meta.annotations?.["workers/tag"] ?? null,
          by: "upload",
          bindings: [],
          module: await (form.get(meta.main_module) as Blob).text(),
          meta,
          created: state.count,
        };
        v.bindings = (meta.bindings as FakeBinding[])
          .map((b) => (b.type === "inherit" ? kept.get(b.name) : b))
          .filter(Boolean) as FakeBinding[];
        s.versions.push(v);
        return ok({ id: v.id });
      }
      if (what === "versions" && method === "GET") {
        // newest first, paged like the real list (per_page 10 unless asked otherwise)
        const per = Number(new URLSearchParams(query).get("per_page") ?? 10),
          page = Number(new URLSearchParams(query).get("page") ?? 1);
        const all = [...s.versions].reverse().map((v) => ({ id: v.id, number: s.versions.indexOf(v) + 1, annotations: annotations(v) }));
        return ok({ items: all.slice((page - 1) * per, page * per) });
      }
      if (what.startsWith("versions/")) {
        const v = s.versions.find((x) => x.id === what.split("/")[1]);
        if (!v) return fail(404, 10211, "no such version");
        return ok({ id: v.id, annotations: annotations(v), resources: { script: { etag: `etag:${v.module}` }, bindings: shown(s, v) } });
      }
    }

    // Tokens
    if (p === "/tokens/permission_groups" && method === "GET") return ok(state.groups);
    if (p === "/tokens/verify" && method === "GET")
      return ok({ id: SETUP_TOKEN_ID, status: state.tokens.find((t) => t.id === SETUP_TOKEN_ID)?.status ?? "active" });
    if (p === "/tokens" && method === "GET") return ok(state.tokens.map(({ value: _v, ...rest }) => rest));
    if (p === "/tokens" && method === "POST") {
      const row: FakeToken = {
        id: id("token"),
        name: String(body.name),
        value: `minted-value-${state.count}`,
        status: "active",
        policies: body.policies ?? [],
        ...(body.expires_on ? { expires_on: body.expires_on } : {}),
      };
      state.tokens.push(row);
      return ok({ ...row });
    }
    if ((m = p.match(/^\/tokens\/([^/]+)$/))) {
      if (m[1] === SETUP_TOKEN_ID && method === "GET") {
        const policies = [{ effect: "allow", permission_groups: state.groups.filter((g) => state.holds.includes(g.name)) }];
        return ok({
          id: SETUP_TOKEN_ID,
          name: "setup",
          status: state.tokens.find((t) => t.id === SETUP_TOKEN_ID)?.status ?? "active",
          policies,
        });
      }
      const row = state.tokens.find((t) => t.id === m![1]);
      if (!row) return fail(404, 1000, "no such token");
      if (method === "DELETE") {
        state.tokens.splice(state.tokens.indexOf(row), 1);
        return ok({ id: row.id });
      }
      const { value: _v, ...rest } = row;
      return ok(rest);
    }
    return fail(404, 7000, `fake: no route ${method} ${p}`);
  };

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const path = url.pathname.replace(/^\/client\/v4/, "");
    const { raw, recorded } = await readBody(init);
    const secretPut = /\/secrets$/.test(path) && method === "PUT" && recorded && typeof recorded === "object";
    state.requests.push({ method, path, query: url.search, body: secretPut ? { ...(recorded as object), text: "<secret>" } : recorded });
    return route(method, path, url.search, init, raw);
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    state,
    db: (name) => state.dbs.find((d) => d.name === name)!.db,
    script,
    app: (name) => state.apps.find((a) => a.name === name),
    /** What a code deploy leaves (the updater's): a new live version of new code, with its tag, bindings kept. */
    release: (name: string, tag: string | null) => {
      const s = script(name)!;
      const v = derive(s, "version_upload");
      v.tag = tag;
      v.module = `release ${tag ?? "untagged"} ${v.id}`;
    },
  };
}
