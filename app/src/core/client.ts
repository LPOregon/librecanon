// The browser's one way to write to the Worker (SPEC.md §7, §10): `POST /api/*` with a JSON body, same origin, the Access session
// as the only credential. Plain data, no Svelte. A write whose result cannot be known is never reported as a refusal and never
// repeated for the caller (SPEC §20): it throws `WriteUncertain`, and the screen tells the person to refresh before trying again.
import { checkVersion, loadVersion } from "./snapshot";

export class WriteUncertain extends Error {
  constructor() {
    super("The result could not be confirmed. Refresh before trying again.");
  }
}

/** A 5xx the Worker names that is a definite "not done": the request was refused before anything was written. Any other 5xx may have committed. */
const NOT_DONE = new Set(["access-not-configured"]);

/** A refusal the Worker (or the sign-in in front of it) gave: `error` is its short code (`stale-revision`, `locked`, `forbidden`, …). */
export type Refusal = { status: number; error: string; problems?: string[] };
export type Outcome = { ok: true; status: number; data: Record<string, unknown> } | { ok: false; refusal: Refusal };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * POST a JSON body. A 2xx answers `{ ok: true, data }`; a 4xx answers `{ ok: false, refusal }`, and the caller keeps the person's draft.
 * A network failure, a 5xx, a redirect (an expired Access session sends the browser to the login page) or an answer that is not
 * the Worker's JSON throws `WriteUncertain`, except a 401 or 403 that does say so, which is a refusal (`signed-out`, `not-on-list`).
 */
export async function send(path: string, body: Record<string, unknown>, fetchImpl: typeof fetch = fetch): Promise<Outcome> {
  let response: Response;
  try {
    response = await fetchImpl(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new WriteUncertain();
  }
  // The Worker's own 401 (an expired or missing token that reached it) is the same fact as a login page: the person is signed out.
  if (response.status === 401) return { ok: false, refusal: { status: 401, error: "signed-out" } };
  if (response.status === 503 && (response.headers.get("content-type") ?? "").includes("json")) {
    const said = (await response.clone().json().catch(() => null)) as Record<string, unknown> | null;
    if (typeof said?.["error"] === "string" && NOT_DONE.has(said["error"])) return { ok: false, refusal: { status: 503, error: said["error"] } };
  }
  if (response.redirected || response.status >= 500 || !(response.headers.get("content-type") ?? "").includes("json")) {
    if (response.status === 401 || response.status === 403) return { ok: false, refusal: { status: response.status, error: "signed-out" } };
    throw new WriteUncertain();
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new WriteUncertain();
  }
  if (!isObj(data)) throw new WriteUncertain();
  if (response.ok) return { ok: true, status: response.status, data };
  const problems = Array.isArray(data["problems"]) ? data["problems"].filter((p): p is string => typeof p === "string") : undefined;
  return { ok: false, refusal: { status: response.status, error: typeof data["error"] === "string" ? data["error"] : "refused", ...(problems && { problems }) } };
}

/** What a refusal says to a person, by its code. Unknown codes get the generic line; the code itself is never shown as text from the server. */
const WORDS: Record<string, string> = {
  "stale-revision": "Someone changed this since you opened it. Your text is kept: reload, then apply it again.",
  "stale-base": "The text this was written on has changed. Your text is kept: reload and check it.",
  "parent-behind": "Its parent is behind the adopted text. Update the parent first; its author or the chair can.",
  "confirm-required": "Opening the instance needs your explicit confirmation.",
  "missing-section": "A required section is empty.",
  "too-deep": "That would be too many levels of amendment.",
  exists: "That person already has a different role in this set.",
  self: "You cannot do that to yourself.",
  "no-roles": "That person holds no role to change.",
  "not-found": "That could not be found. It may have been removed.",
  "unknown-alternative": "An alternative named there is not in this set.",
  "too-large": "That is too large to save.",
  decided: "It has been decided, so that cannot change.",
  folded: "It has been folded into its parent.",
  "not-behind": "It is already up to date.",
  "already-in-base": "Its change is already in the adopted text.",
  "tables-invalid": "The list of members is not in a state that is safe to change. Ask an admin.",
  "no-admin-in-archive": "That backup would leave nobody as an admin, so it was not restored.",
  "bad-request": "That was not accepted: check what you entered.",
  locked: "This is under consideration or decided, so its wording cannot change.",
  closed: "This proposal is closed.",
  "parent-closed": "Its parent is closed.",
  "amendment-locked": "An amendment of it is under consideration.",
  "not-withdrawn": "It is not withdrawn.",
  conflict: "Another change landed first. Reload and try again.",
  forbidden: "Your role does not allow that.",
  "not-on-list": "This address is not on the committee's list.",
  "signed-out": "You are signed out. Sign in again; your text is kept.",
  "rate-limited": "Too many changes at once. Wait a moment and try again.",
  "parent-decided": "Its parent has been decided.",
  "open-amendments": "It has open amendments.",
  "access-not-configured": "Changing the committee's list is not set up on this instance: its Access policy settings are missing. Ask an admin.",
  "base-unavailable": "The text this was based on can no longer be found.",
};
export const refusalText = (r: Refusal): string => WORDS[r.error] ?? `The change was refused (${r.status}).`;

/** Stale-tab guard (SPEC §15): read `/api/version` before a write and refuse when this page is not the deployed engine and formats. */
export async function ensureFresh(): Promise<void> {
  let version;
  try {
    version = await loadVersion();
  } catch {
    throw new Error("Couldn't check the current version. Try again.");
  }
  if (!version) throw new Error("Couldn't check the current version. Try again.");
  if (!checkVersion(version)) throw new Error("A newer version of this site is available — reload before saving.");
}
