// GET /api/health (SPEC.md §15 Engine updates): what the updater asks before and after it deploys. Open without a sign-in on every visibility, so it answers only the engine and, when something is wrong, which part (never a record, a row id, a secret or an exception's text).
import { ENGINE_VERSION } from "../core/snapshot";
import type { D1 } from "./d1";
import { refuse } from "./read";

declare const __SCHEMA_IDS__: string[] | undefined; // defined by release.mjs and vite.config.ts; a build without it checks no step
/** The `schema_steps` ids this build expects: its base and every step it carries. */
export const BUILT_SCHEMA_IDS: string[] = typeof __SCHEMA_IDS__ === "undefined" ? [] : __SCHEMA_IDS__;

const answer = (status: number, body: object, head: boolean) =>
  new Response(head ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export async function handleHealth(
  request: Request,
  deps: { db: D1; assets: { fetch: (request: Request) => Promise<Response> }; schemaIds: string[] },
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "method-not-allowed", { allow: "GET, HEAD" });
  const head = request.method === "HEAD";
  const failed = async (): Promise<"database" | "steps" | "site" | null> => {
    let done: Set<string>;
    try {
      done = new Set((await deps.db.prepare("SELECT id FROM schema_steps").all<{ id: string }>()).results.map((r) => r.id));
    } catch {
      return "database";
    }
    if (deps.schemaIds.some((id) => !done.has(id))) return "steps";
    try {
      const site = await deps.assets.fetch(new Request(new URL("/", request.url)));
      void site.body?.cancel();
      return site.status === 200 ? null : "site";
    } catch {
      return "site";
    }
  };
  const part = await failed();
  return part
    ? answer(503, { error: "unhealthy", failed: part, engine: ENGINE_VERSION }, head)
    : answer(200, { engine: ENGINE_VERSION }, head);
}
