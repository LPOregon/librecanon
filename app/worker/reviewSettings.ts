// Machine review settings (SPEC §15 Instance configuration; §20). The endpoint and key are Cloudflare settings (REVIEW_BASE_URL,
// REVIEW_API_KEY): sending committee text to a new provider takes Cloudflare-account access, never an admin sign-in alone. D1 holds only
// on/off, the host the admin confirmed, the model, instructions, mode and the hourly limits. No read or answer here ever holds the key.
import { MAX_INSTRUCTIONS, type ReviewConfig } from "../core/review";
import { adminGuard, lost, problems } from "./admin";
import { auditRows } from "./auditLog";
import { privately, refuse, type ReadDeps } from "./read";
import { commit, created, guard, HIDDEN, memberOf, type Ctx, type Member } from "./writeKit";

export type ReviewEndpoint = { baseUrl: string; key: string };

/** What the admin log calls each column of a save. */
const LOGGED_AS: Record<string, string> = {
  model: "model",
  instructions: "instructions",
  mode: "mode",
  hourly_limit: "hourlyLimit",
  person_hourly_limit: "personHourlyLimit",
  confirmed_host: "third-party consent",
};
const PRIVATE = { "content-type": "application/json", "cache-control": "private, no-store" };

/** REVIEW_BASE_URL and REVIEW_API_KEY as the Worker uses them, or undefined when either is missing or not of the one accepted form (D8). */
export function endpoint(baseUrl: unknown, key: unknown): ReviewEndpoint | undefined {
  if (typeof baseUrl !== "string" || baseUrl.length === 0 || baseUrl.length > 500) return undefined;
  if (typeof key !== "string" || !/^[\x21-\x7e]{1,1000}$/.test(key)) return undefined;
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return undefined;
  const path = u.pathname.replace(/\/$/, "");
  // The base, not the request address: the Worker appends /chat/completions itself.
  if (u.pathname.includes("//") || path.endsWith("/chat/completions")) return undefined;
  return { baseUrl: `${u.origin}${path}`, key };
}

/** The host reviews would be sent to, or null when Cloudflare has no endpoint. */
export const endpointHost = (deps: ReadDeps): string | null => (deps.review ? new URL(deps.review.baseUrl).host : null);

const SELECT =
  "SELECT enabled, confirmed_host, model, instructions, mode, hourly_limit, person_hourly_limit FROM review_settings WHERE id = 1";
const configOf = (r: Record<string, unknown> | undefined, deps: ReadDeps): ReviewConfig => {
  if (!r) throw new Error("review_settings row is missing");
  const host = endpointHost(deps);
  return {
    configured: host !== null,
    endpointHost: host,
    enabled: r["enabled"] === 1,
    confirmedHost: (r["confirmed_host"] as string | null) ?? null,
    model: (r["model"] as string | null) ?? null,
    instructions: (r["instructions"] as string | null) ?? null,
    mode: r["mode"] === "auto" ? "auto" : "button",
    hourlyLimit: Number(r["hourly_limit"]),
    personHourlyLimit: Number(r["person_hourly_limit"]),
  };
};

/** GET /api/admin/review: the review settings and the instance's visibility, for an admin only. A read: private, uncached, and never spends the write limit. */
export async function adminReviewRead(request: Request, deps: ReadDeps): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  let print: string;
  try {
    print = await deps.fingerprint(who.email);
  } catch {
    return refuse(500, "not-configured");
  }
  let member: Member | undefined;
  try {
    member = await memberOf(deps.db, print);
  } catch {
    console.error("read: members unavailable");
    return refuse(503, "unavailable");
  }
  if (!member) return refuse(403, "not-on-list");
  if (!member.admin) return refuse(403, "forbidden");
  try {
    // The admin right is read again with the settings: a demotion after the check above must not still return them.
    const [settings, instance, still] = (await deps.db.batch([
      deps.db.prepare(SELECT),
      deps.db.prepare("SELECT visibility FROM instance_settings WHERE id = 1"),
      deps.db.prepare("SELECT 1 AS ok FROM members WHERE fingerprint = ? AND admin = 1").bind(print),
    ])) as Array<{ results: Array<Record<string, unknown>> }>;
    if (!still?.results.length) return refuse(403, "forbidden");
    return new Response(
      JSON.stringify({ config: configOf(settings?.results[0], deps), visibility: instance?.results[0]?.["visibility"] }),
      { headers: PRIVATE },
    );
  } catch {
    console.error("read: review settings unavailable");
    return refuse(503, "unavailable");
  }
}

/** A model name: one trimmed line of 1 to 200 characters, with no control, format (bidi, zero-width) or line/paragraph separator character. */
export const modelName = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  const m = v.trim();
  return /^[^\p{C}\u2028\u2029]{1,200}$/u.test(m) ? m : undefined;
};
const limit = (v: unknown, max: number): v is number => Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= max;

/** POST /api/admin/review-settings (admin route). Fields not sent keep their value. Turning review on, or keeping it on after the operator changed the endpoint's host, needs `confirmThirdParty: true` with the host and
 * visibility the admin was shown (`confirmHost`, `confirmVisibility`): consent never covers a host or an exposure they did not see. */
export async function saveReviewSettings(ctx: Ctx): Promise<Response> {
  const { db, deps, member, body } = ctx;
  const wrong = (field: string) => problems(400, "invalid-settings", [`${field} is not valid`]);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (column: string, value: unknown) => (sets.push(`${column} = ?`), params.push(value));

  const enabled = body["enabled"];
  if (enabled !== undefined && typeof enabled !== "boolean") return wrong("enabled");
  if (enabled !== undefined) set("enabled", enabled ? 1 : 0);
  let model: string | null | undefined;
  if (body["model"] !== undefined) {
    model = body["model"] === null ? null : modelName(body["model"]);
    if (model === undefined) return wrong("model");
    set("model", model);
  }
  const instructions = body["instructions"];
  if (instructions !== undefined) {
    if (
      instructions !== null &&
      (typeof instructions !== "string" ||
        instructions.length > MAX_INSTRUCTIONS ||
        instructions.includes("\u0000") ||
        HIDDEN.test(instructions))
    )
      return wrong("instructions");
    set("instructions", instructions === null || instructions.trim() === "" ? null : instructions);
  }
  if (body["mode"] !== undefined) {
    if (body["mode"] !== "button" && body["mode"] !== "auto") return wrong("mode");
    set("mode", body["mode"]);
  }
  if (body["hourlyLimit"] !== undefined) {
    if (!limit(body["hourlyLimit"], 500)) return wrong("hourlyLimit");
    set("hourly_limit", body["hourlyLimit"]);
  }
  if (body["personHourlyLimit"] !== undefined) {
    if (!limit(body["personHourlyLimit"], 100)) return wrong("personHourlyLimit");
    set("person_hourly_limit", body["personHourlyLimit"]);
  }
  if (body["confirmThirdParty"] !== undefined && typeof body["confirmThirdParty"] !== "boolean") return wrong("confirmThirdParty");
  if (body["confirmHost"] !== undefined && typeof body["confirmHost"] !== "string") return wrong("confirmHost");
  if (body["confirmVisibility"] !== undefined && typeof body["confirmVisibility"] !== "string") return wrong("confirmVisibility");
  if (sets.length === 0 && body["confirmThirdParty"] !== true) return wrong("body");

  const [settingsRow, instanceRow] = (await db.batch([
    db.prepare(
      "SELECT enabled, confirmed_host, model, instructions, mode, hourly_limit, person_hourly_limit FROM review_settings WHERE id = 1",
    ),
    db.prepare("SELECT visibility FROM instance_settings WHERE id = 1"),
  ])) as Array<{ results: Array<Record<string, unknown>> }>;
  const current = settingsRow?.results[0];
  const visibility = instanceRow?.results[0]?.["visibility"];
  if (!current || typeof visibility !== "string") throw new Error("settings rows are missing");
  const guards = [adminGuard(db, member.fingerprint)];
  const nextEnabled = enabled ?? current["enabled"] === 1;
  if (nextEnabled) {
    const host = endpointHost(deps);
    if (host === null) return refuse(409, "review-not-configured");
    if (current["enabled"] !== 1 || current["confirmed_host"] !== host) {
      if (body["confirmThirdParty"] !== true || body["confirmHost"] !== host || body["confirmVisibility"] !== visibility)
        return refuse(409, "confirm-third-party");
      set("confirmed_host", host);
      // The visibility the warning was given for still holds when the batch runs.
      guards.push(guard(db, "EXISTS (SELECT 1 FROM instance_settings WHERE id = 1 AND visibility = ?)", visibility));
    }
    // Before the batch, so the schema's CHECK never surfaces as a 503.
    if ((model === undefined ? current["model"] : model) == null) return wrong("model");
  }
  if (sets.length === 0) return wrong("body");

  // The log names the fields whose value this changes, which way review was turned, and a consent this save records (SPEC §10).
  const logged = sets.flatMap((assignment, i) => {
    const column = assignment.slice(0, assignment.indexOf(" "));
    // The host is set only when this save was made to confirm it: said even when it is the host confirmed before.
    if (column !== "confirmed_host" && current[column] === params[i]) return [];
    return [column === "enabled" ? `enabled ${params[i] ? "on" : "off"}` : LOGGED_AS[column]!];
  });
  // Each value compared with is still there when the batch runs, so a changed field is named once however many save it.
  const compared = sets.map((assignment) => assignment.slice(0, assignment.indexOf(" ")));

  // No data_version bump: nothing here is in the snapshot. The guard holds the write to the state the confirmation was judged against.
  const done = await commit(db, [
    ...guards,
    guard(
      db,
      "EXISTS (SELECT 1 FROM review_settings WHERE id = 1 AND enabled = ? AND confirmed_host IS ? AND model IS ?)",
      current["enabled"],
      current["confirmed_host"],
      current["model"],
    ),
    ...compared.map((column) => guard(db, `(SELECT ${column} FROM review_settings WHERE id = 1) IS ?`, current[column] ?? null)),
    db.prepare(`UPDATE review_settings SET ${sets.join(", ")} WHERE id = 1`).bind(...params),
    ...(logged.length ? auditRows(db, ctx.now, member.fingerprint, "review-settings", { detail: logged.join(", ") }) : []),
    db.prepare(SELECT),
  ]);
  if (done.conflict) return lost(db, member.fingerprint);
  return created({ config: configOf(done.results[done.results.length - 1]?.results?.[0], deps) });
}
