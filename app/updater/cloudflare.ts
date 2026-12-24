import type { Deployed, SiteFile, Upload } from "./policy";

// The six Cloudflare endpoints the updater uses (SPEC §15). Errors name the method, path, status and Cloudflare's numeric codes only:
// the token, an upload jwt and Cloudflare's own messages never reach a log, KV or the database.

export class ApiError extends Error {
  status: number;
  constructor(method: string, path: string, status: number, codes: number[]) {
    const how = status ? `answered ${status}` : "got no answer";
    super(`${method} ${path} ${how}${codes.length ? ` (Cloudflare error ${codes.join(", ")})` : ""}`);
    this.status = status;
  }
}

// `any` is the answer's shape, checked by the caller that reads it.
export type Api = (method: string, path: string, body?: FormData | object, bearer?: string) => Promise<any>;

// `fetcher` is called as a plain function: a Workers `fetch` called as a method of another object throws "Illegal invocation".
export function api(accountId: string, token: string, fetcher: typeof fetch = fetch): Api {
  return async (method, path, body, bearer) => {
    const headers: Record<string, string> = { authorization: `Bearer ${bearer ?? token}` };
    const json = body !== undefined && !(body instanceof FormData);
    if (json) headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers${path}`, {
        method,
        headers,
        body: json ? JSON.stringify(body) : (body as FormData | undefined),
      });
    } catch {
      throw new ApiError(method, path, 0, []);
    }
    const answer: { success?: boolean; result?: unknown; errors?: { code?: unknown }[] } | null = await res.json().catch(() => null);
    if (!res.ok || answer?.success === false) {
      const codes = Array.isArray(answer?.errors)
        ? answer.errors.map((e) => e?.code).filter((c): c is number => typeof c === "number")
        : [];
      throw new ApiError(method, path, res.status, codes);
    }
    return answer?.result;
  };
}

const text = (v: unknown, what: string): string => {
  if (typeof v !== "string" || !v) throw new Error(`Cloudflare's answer has no ${what}`);
  return v;
};

// The version serving 100% now, and its bindings: a new version inherits them (`bindings_inherit=strict` does not guess).
export async function deployed(a: Api, script: string): Promise<Deployed> {
  const list: { created_on?: string; versions?: { version_id?: string; percentage?: number }[] }[] =
    (await a("GET", `/scripts/${script}/deployments`))?.deployments ?? [];
  const newest = [...list].sort((x, y) => String(y.created_on).localeCompare(String(x.created_on)))[0];
  const versionId = text(newest?.versions?.find((v) => v.percentage === 100)?.version_id, "deployed version");
  const bindings: unknown = (await a("GET", `/scripts/${script}/versions/${versionId}`))?.resources?.bindings;
  if (!Array.isArray(bindings)) throw new Error("Cloudflare's answer has no bindings");
  return { versionId, bindings: bindings.map((b) => ({ name: text(b?.name, "binding name"), type: text(b?.type, "binding type") })) };
}

export async function startUpload(a: Api, script: string, site: Record<string, SiteFile>): Promise<{ jwt: string; buckets: string[][] }> {
  const manifest = Object.fromEntries(Object.entries(site).map(([path, s]) => [path, { hash: s.hash, size: s.size }]));
  const r = await a("POST", `/scripts/${script}/assets-upload-session`, { manifest });
  const buckets: unknown = r?.buckets ?? [];
  if (!Array.isArray(buckets) || !buckets.every((b) => Array.isArray(b) && b.every((h) => typeof h === "string")))
    throw new Error("Cloudflare's answer has no upload buckets");
  return { jwt: text(r?.jwt, "upload token"), buckets };
}

// `bodies` hold each file's base64 text; the answer carries the completion token once the last file of the session is in.
export async function uploadBucket(a: Api, jwt: string, files: { hash: string; type: string; body: Blob }[]): Promise<string | null> {
  const form = new FormData();
  for (const f of files) form.append(f.hash, f.body.slice(0, f.body.size, f.type), f.hash);
  const r = await a("POST", "/assets/upload?base64=true", form, jwt);
  return typeof r?.jwt === "string" && r.jwt ? r.jwt : null;
}

export async function uploadVersion(
  a: Api,
  script: string,
  up: Upload,
  module: Blob,
  o: { version: string; inherit: string[]; assetsJwt?: string },
): Promise<string> {
  const assets = o.assetsJwt ? { assets: { ...(up.metadata.assets as object), jwt: o.assetsJwt } } : {};
  // A release declares bindings the site may lack (a new variable); one it already has keeps the instance's value.
  const declared = up.metadata.bindings.filter((b) => !o.inherit.includes(b.name));
  const metadata = {
    ...up.metadata,
    annotations: { "workers/tag": o.version },
    bindings: [...declared, ...o.inherit.map((name) => ({ type: "inherit", name }))],
    ...assets,
  };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append(up.module, module.slice(0, module.size, "application/javascript+module"), up.module);
  return text((await a("POST", `/scripts/${script}/versions?bindings_inherit=strict`, form))?.id, "version id");
}

export async function deploy(a: Api, script: string, versionId: string, message: string): Promise<void> {
  await a("POST", `/scripts/${script}/deployments`, {
    strategy: "percentage",
    versions: [{ version_id: versionId, percentage: 100 }],
    annotations: { "workers/message": message },
  });
}
