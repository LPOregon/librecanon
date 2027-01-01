import { RECOMMEND_A_REPORT } from "./decision";
import { cycleCloseOf, type CycleClose } from "./newTerm";
// The browser's one way to write to the Worker (SPEC.md §7, §10): `POST /api/*` with a JSON body, same origin, the Access session
// as the only credential. Plain data, no Svelte. A write whose result cannot be known is never reported as a refusal and never
// repeated for the caller (SPEC §20): `send` throws `WriteUncertain`, `saveWrite` turns it into an `uncertain` outcome, and the screen
// tells the person to check the record before trying again.
import type { Ranking } from "./ranking";
import { noteVersion } from "./passageUpdates";
import { PROPOSAL_ID } from "./ids";
import { mentionsIn, mentionToast, type Person as Named } from "./mentions";
import type { AuditRow } from "./auditLog";
import { isReviewFailure, type ReviewConfig, type ReviewFailure, type ReviewView } from "./review";
import { checkVersion, loadVersion, type RationaleRecord, type RationaleView, type SetConfig, type Visibility } from "./snapshot";
import {
  accessRefused,
  checkWriteRecord,
  readPassively,
  refreshSnapshot,
  setPrivateRecovery,
  unconfirmedWrite,
  writeRecovery,
} from "./state";
import { session, sessionEpoch } from "./session";
import { SnapshotRefused } from "./snapshotRefused";

export class WriteUncertain extends Error {
  constructor() {
    super("The result could not be confirmed. Check the record before trying again.");
  }
}

/** A 5xx the Worker names that is a definite "not done": the request was refused before anything was written. Any other 5xx may have committed. */
const NOT_DONE = new Set(["access-not-configured"]);

/** A refusal the Worker (or the sign-in in front of it) gave: `error` is its short code (`stale-revision`, `locked`, `forbidden`, …). */
export type Refusal = { status: number; error: string; problems?: string[] };
export type Outcome = { ok: true; status: number; data: Record<string, unknown> } | { ok: false; refusal: Refusal };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The Worker refuses the write if Access now names someone else. */
export const ownerHeader = (owner = session.get()?.activityOwner ?? null): Record<string, string> =>
  owner ? { "x-librecanon-owner": owner } : {};

export async function readFiling(
  set: string,
  filingKey: string,
  owner: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; number: number; bodyHash: string } | null> {
  const res = await fetchImpl(`/api/filing?${new URLSearchParams({ set })}`, {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
    headers: { ...ownerHeader(owner), "x-librecanon-filing-key": filingKey },
  });
  if (!res.ok) throw new Error("Couldn't check the filing. Try again.");
  const data: unknown = await res.json();
  const filing = isObj(data) ? data["filing"] : undefined;
  if (filing === null) return null;
  if (isObj(filing)) {
    const { id, number, bodyHash } = filing;
    if (
      typeof id === "string" &&
      PROPOSAL_ID.test(id) &&
      typeof number === "number" &&
      Number.isSafeInteger(number) &&
      number > 0 &&
      typeof bodyHash === "string" &&
      /^[a-f0-9]{64}$/.test(bodyHash)
    )
      return { id, number, bodyHash };
  }
  throw new Error("Couldn't check the filing. Try again.");
}

/**
 * POST a JSON body. A 2xx answers `{ ok: true, data }`; a 4xx answers `{ ok: false, refusal }`, and the caller keeps the person's draft.
 * An unfollowed Access login redirect is a definite refusal. A network failure, an unrecognized 5xx or a non-JSON
 * response without a refusal status throws `WriteUncertain`.
 */
export async function send(
  path: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
  owner = session.get()?.activityOwner ?? null,
): Promise<Outcome> {
  if (!owner) return { ok: false, refusal: { status: 401, error: "signed-out" } }; // the Worker could not be told whose request this is
  let response: Response;
  try {
    response = await fetchImpl(path, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      headers: { "content-type": "application/json", ...ownerHeader(owner) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new WriteUncertain();
  }
  // Writes never redirect at the Worker. An Access login redirect blocked the write before it reached the Worker.
  if (response.type === "opaqueredirect" || response.status === 401) return { ok: false, refusal: { status: 401, error: "signed-out" } };
  if (response.status === 503 && (response.headers.get("content-type") ?? "").includes("json")) {
    const said = (await response
      .clone()
      .json()
      .catch(() => null)) as Record<string, unknown> | null;
    if (typeof said?.["error"] === "string" && NOT_DONE.has(said["error"]))
      return { ok: false, refusal: { status: 503, error: said["error"] } };
  }
  if (response.status >= 500 || !(response.headers.get("content-type") ?? "").includes("json")) {
    if (response.status === 403) return { ok: false, refusal: { status: 403, error: "signed-out" } };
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
  let error = typeof data["error"] === "string" ? data["error"] : "refused";
  // The status route refuses a declared report one thing only, a recommendation, so it says that (SPEC §5).
  if (path === "/api/status" && error === "minority-report") error = "minority-report-recommend";
  const problems = Array.isArray(data["problems"]) ? data["problems"].filter((p): p is string => typeof p === "string") : undefined;
  return {
    ok: false,
    refusal: {
      status: response.status,
      error,
      ...(problems && { problems }),
    },
  };
}

/** One person on the roster (GET /api/members): the id is the only handle the browser holds; role is null for a person with no role in the set (an admin's view), and `founding` marks an unused founding grant (an admin's view too). */
export type Person = { id: number; name: string; admin: boolean; role: string | null; founding?: boolean };
/** The sign-in list may be out of step with the committee list since `since`, after `step` (SPEC §10). */
export type SignInDrift = { since: string; step: string };
/** What the updater last reported, for chairs and admins (SPEC §7 table 25, §15): the notice, the release it is about (for `reinstall`, the last one that served its wait, or null) and when. */
export type UpdateNotice = { notice: "reinstall" | "rolled back" | "failing" | "stopped"; version: string | null; at: string };
export type Roster =
  | { ok: true; people: Person[]; drift: SignInDrift | null; newTerm?: CycleClose; update?: UpdateNotice }
  | { ok: false; refusal: Refusal | null };
const DRIFT_STEPS: readonly unknown[] = ["remove", "tidy", "held", "missing", "restore"];
const UPDATE_NOTICES: readonly unknown[] = ["reinstall", "rolled back", "failing", "stopped"];

/**
 * GET /api/members?set=<id> (SPEC §10): the set's people, for its chair or an admin; with no set, everyone on the instance, for an admin. A read, so a failure is shown and the screen stays as it
 * was; it is never a write that might have happened. `refusal` is null when the answer could not be had at all.
 */
export async function loadRoster(set: string, fetchImpl: typeof fetch = fetch): Promise<Roster> {
  let response: Response;
  try {
    response = await fetchImpl(set ? `/api/members?set=${encodeURIComponent(set)}` : "/api/members", {
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, refusal: null };
  }
  if (response.status === 401 || response.type === "opaqueredirect") return { ok: false, refusal: { status: 401, error: "signed-out" } };
  const data: unknown = (response.headers.get("content-type") ?? "").includes("json") ? await response.json().catch(() => null) : null;
  if (!isObj(data)) {
    const refusal = response.status === 403 ? { status: 403, error: "forbidden" } : null;
    return { ok: false, refusal };
  }
  if (!response.ok)
    return { ok: false, refusal: { status: response.status, error: typeof data["error"] === "string" ? data["error"] : "refused" } };
  const list = data["people"];
  if (!Array.isArray(list)) return { ok: false, refusal: null };
  const people = list.filter(
    (p): p is Person =>
      isObj(p) &&
      Number.isSafeInteger(p["id"]) &&
      typeof p["name"] === "string" &&
      typeof p["admin"] === "boolean" &&
      (p["role"] === null || typeof p["role"] === "string"),
  );
  const d = data["drift"];
  const drift =
    isObj(d) && typeof d["since"] === "string" && !Number.isNaN(Date.parse(d["since"])) && DRIFT_STEPS.includes(d["step"])
      ? { since: d["since"], step: d["step"] as string }
      : null;
  const newTerm = cycleCloseOf(data["newTerm"]);
  const u = data["update"];
  const update =
    isObj(u) &&
    UPDATE_NOTICES.includes(u["notice"]) &&
    typeof u["at"] === "string" &&
    !Number.isNaN(Date.parse(u["at"])) &&
    (u["version"] === null || typeof u["version"] === "string")
      ? { notice: u["notice"] as UpdateNotice["notice"], version: u["version"], at: u["at"] }
      : null;
  return { ok: true, people, drift, ...(newTerm && { newTerm }), ...(update && { update }) };
}

/** One person with a role in a set, as anyone holding a role there reads them (SPEC §10): a name and a role token, nothing else. */
export type CommitteePerson = { name: string; role: string };
/**
 * GET /api/members?set=<id> as the People page and Help read it: the people holding a role in the set, from either the chair's full roster or the
 * reduced one. Null when it could not be read or was refused (no role in the set, signed out).
 */
export async function loadCommittee(set: string, fetchImpl: typeof fetch = fetch): Promise<CommitteePerson[] | null> {
  try {
    const response = await fetchImpl(`/api/members?set=${encodeURIComponent(set)}`, {
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    const list = isObj(data) && Array.isArray(data["people"]) ? (data["people"] as unknown[]) : null;
    return (
      list
        ?.filter((p): p is CommitteePerson => isObj(p) && typeof p["name"] === "string" && typeof p["role"] === "string")
        .map(({ name, role }) => ({ name, role })) ?? null
    );
  } catch {
    return null;
  }
}

/** What to say once a comment is posted, when it names someone. `people` is the roster if it was already read. */
export async function mentionNotice(set: string, body: string, people: readonly Named[], self: string | undefined): Promise<string | null> {
  if (!body.includes("@")) return null;
  return mentionToast(mentionsIn(body, people.length ? people : ((await loadCommittee(set)) ?? [])), self);
}

/**
 * GET /api/report-rationales (SPEC §5): the committee's view of a proposal's report explanations, pending ones included. Null when this
 * person may not read it (signed out, no role in the set) or the proposal is gone; throws when the answer could not be had.
 */
export async function loadRationales(set: string, number: number, fetchImpl: typeof fetch = fetch): Promise<RationaleView | null> {
  const response = await fetchImpl(`/api/report-rationales?${new URLSearchParams({ set, number: String(number) })}`, {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.type === "opaqueredirect" || [401, 403, 404].includes(response.status)) return null;
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json"))
    throw new Error("Couldn’t read the committee’s report explanations.");
  const data: unknown = await response.json();
  if (!isObj(data) || !Array.isArray(data["rationales"]) || !Array.isArray(data["headings"]) || !isObj(data["current"]))
    throw new Error("Couldn’t read the committee’s report explanations.");
  noteVersion(Number(data["dataVersion"]));
  return data as RationaleView;
}

/** POST /api/proposal/<n>/rationale: a member's explanation for one heading, bound to the decision and revision they saw and the acceptance it replaces. */
export const submitRationale = (
  set: string,
  number: number,
  view: RationaleView,
  heading: string,
  text: string,
  post = send,
): Promise<Outcome> =>
  post(`/api/proposal/${number}/rationale`, {
    set,
    decision: Number(view.decision),
    revision: view.revision,
    heading,
    expected: Number(view.current[heading] ?? 0),
    text,
  });

/** POST /api/proposal/<n>/rationale/accept: the chair accepts a submission as written, for the decision and revision it was reviewed against. */
export const acceptRationale = (set: string, number: number, r: RationaleRecord, post = send): Promise<Outcome> =>
  post(`/api/proposal/${number}/rationale/accept`, { set, id: Number(r.id), decision: Number(r.decision), revision: r.revision });

/** POST /api/proposal/<n>/rationale/decline: the chair says a waiting submission is not for the Report; its writer is told. */
export const declineRationale = (set: string, number: number, r: RationaleRecord, post = send): Promise<Outcome> =>
  post(`/api/proposal/${number}/rationale/decline`, { set, id: Number(r.id), decision: Number(r.decision), revision: r.revision });

/**
 * GET /api/admin/review: the machine-review settings and the instance's visibility, for an admin. Null when signed out or not an
 * admin (an unfollowed Access redirect included); throws when the answer could not be had.
 */
export async function loadReviewConfig(fetchImpl: typeof fetch = fetch): Promise<{ config: ReviewConfig; visibility: Visibility } | null> {
  const response = await fetchImpl("/api/admin/review", { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(15_000) });
  if (response.type === "opaqueredirect" || [401, 403, 404].includes(response.status)) return null;
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json"))
    throw new Error("Couldn’t read the machine review settings.");
  const data: unknown = await response.json();
  if (!isObj(data) || !isObj(data["config"]) || typeof data["visibility"] !== "string")
    throw new Error("Couldn’t read the machine review settings.");
  return data as { config: ReviewConfig; visibility: Visibility };
}

/**
 * GET /api/admin/log: the admin log's rows, newest first, or those before the row `before`. Null when signed out or not an admin; throws when the
 * answer could not be had. `fromTop` says the row `before` is gone (the daily sweep dropped it) and these are the newest ones instead.
 */
export async function loadAdminLog(
  before: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<{ rows: AuditRow[]; more: boolean; fromTop?: true } | null> {
  const query = before === null ? "" : `?before=${encodeURIComponent(before)}`;
  const response = await fetchImpl(`/api/admin/log${query}`, {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.type === "opaqueredirect" || [401, 403, 404].includes(response.status)) return null;
  if (response.status === 400 && before !== null) {
    const newest = await loadAdminLog(null, fetchImpl);
    return newest && { ...newest, fromTop: true };
  }
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json")) throw new Error("Couldn’t read the admin log.");
  const data: unknown = await response.json();
  if (!isObj(data) || !Array.isArray(data["rows"]) || typeof data["more"] !== "boolean") throw new Error("Couldn’t read the admin log.");
  return data as { rows: AuditRow[]; more: boolean };
}

export type ConnectionTest =
  | { ok: true; connected: true; model: string }
  | { ok: true; connected: false; reason: ReviewFailure; status?: number }
  | { ok: false; message: string };
/**
 * POST /api/admin/review-test {model}: one tiny request to the configured endpoint. A diagnostic, not a change to the record: it
 * does not go through `saveWrite`, so it never holds the app-wide write lock or reads the snapshot again.
 */
export async function testReviewConnection(model: string, fetchImpl: typeof fetch = fetch): Promise<ConnectionTest> {
  if (!session.get()?.activityOwner) return { ok: false, message: WORDS["signed-out"]! };
  let response: Response;
  try {
    response = await fetchImpl("/api/admin/review-test", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
      headers: { "content-type": "application/json", ...ownerHeader() },
      body: JSON.stringify({ model }),
    });
  } catch {
    return { ok: false, message: "The test could not be completed. Try again." };
  }
  if (response.type === "opaqueredirect" || response.status === 401) return { ok: false, message: WORDS["signed-out"]! };
  const data: unknown = (response.headers.get("content-type") ?? "").includes("json") ? await response.json().catch(() => null) : null;
  if (!isObj(data)) return { ok: false, message: "The test could not be completed. Try again." };
  if (!response.ok)
    return {
      ok: false,
      message: refusalText({ status: response.status, error: typeof data["error"] === "string" ? data["error"] : "refused" }),
    };
  if (data["connected"] === true && typeof data["model"] === "string") return { ok: true, connected: true, model: data["model"] };
  if (data["connected"] === false && isReviewFailure(data["reason"]))
    return {
      ok: true,
      connected: false,
      reason: data["reason"],
      ...(Number.isSafeInteger(data["status"]) && { status: data["status"] as number }),
    };
  return { ok: false, message: "The test could not be completed. Try again." };
}

export type ReviewRead = { enabled: boolean; runnable: boolean; review: ReviewView | null; stale: boolean };
/**
 * GET /api/review: a proposal's latest machine review. Null when this person may not read it, or signed out, or there is no Worker
 * (a static build): the panel then shows nothing. Throws when it could not be had.
 */
export async function loadReview(set: string, number: number, fetchImpl: typeof fetch = fetch): Promise<ReviewRead | null> {
  const query = new URLSearchParams({ set, number: String(number) });
  const response = await fetchImpl(`/api/review?${query}`, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(15_000) });
  if (response.type === "opaqueredirect" || [401, 403, 404].includes(response.status)) return null;
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json")) throw new Error("Couldn’t read the machine review.");
  const data: unknown = await response.json();
  if (
    !isObj(data) ||
    typeof data["enabled"] !== "boolean" ||
    typeof data["runnable"] !== "boolean" ||
    typeof data["stale"] !== "boolean" ||
    (data["review"] !== null && !isObj(data["review"]))
  )
    throw new Error("Couldn’t read the machine review.");
  return data as ReviewRead;
}

/**
 * POST /api/review: run a review and wait for it (the Worker allows 90 s). Advice, not a change to the record: it never goes through
 * `saveWrite`, so it holds no app-wide write lock and reads no snapshot, and the person can keep editing, commenting and deciding meanwhile.
 */
export async function requestReview(
  set: string,
  number: number,
  expectedRev: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; review: ReviewView } | { ok: false; message: string; reread?: true }> {
  const failed = { ok: false as const, message: "The review could not be completed. Reload or try again.", reread: true as const };
  if (!session.get()?.activityOwner) return { ok: false, message: "You are signed out. Sign in again." };
  let response: Response;
  try {
    response = await fetchImpl("/api/review", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(95_000),
      headers: { "content-type": "application/json", ...ownerHeader() },
      body: JSON.stringify({ set, number, expectedRev }),
    });
  } catch {
    return failed;
  }
  if (response.type === "opaqueredirect" || response.status === 401) return { ok: false, message: "You are signed out. Sign in again." };
  const data: unknown = (response.headers.get("content-type") ?? "").includes("json") ? await response.json().catch(() => null) : null;
  if (response.ok && isObj(data) && isObj(data["review"])) return { ok: true, review: data["review"] as ReviewView };
  if (response.status >= 400 && response.status < 500 && isObj(data) && typeof data["error"] === "string") {
    if (data["error"] === "review-too-large" && Number.isSafeInteger(data["chars"]) && Number.isSafeInteger(data["max"])) {
      return {
        ok: false,
        message: `Too much text to review at once (${(data["chars"] as number).toLocaleString("en-US")} of ${(data["max"] as number).toLocaleString("en-US")} characters).`,
      };
    }
    return { ok: false, message: refusalText({ status: response.status, error: data["error"] }) };
  }
  return failed;
}

/** What a refusal says to a person, by its code. Unknown codes get the generic line; the code itself is never shown as text from the server. */
const WORDS: Record<string, string> = {
  "already-declared": "This proposal is already a minority report.",
  "bad-replacement": "The proposal you named as the replacement is not open, or goes with this one. Choose another, or none.",
  "author-present": "Its author is on the committee, so it cannot be assigned to someone else. Reload to see who it belongs to now.",
  "not-a-member": "That person is no longer a member or chair here. Choose someone else.",
  "no-change-report":
    "This minority report asks for no change, so it cannot be an ordinary proposal or be carried forward. Withdraw this report instead, or let it close with its cycle.",
  "bad-target": "That proposal cannot be answered by a minority report.",
  "not-decided": "The committee has not decided that proposal.",
  "already-answered": "A minority report already answers this proposal, so it cannot be one itself.",
  "has-signers": "You can withdraw your declaration once everyone else has withdrawn their signature.",
  "not-minority-report": "This proposal is not a minority report.",
  "not-permitted": "Minority reports are not permitted here.",
  "stale-report":
    "This minority report or your note on it changed since you opened it (perhaps in another tab). Reload, read it again, then sign.",
  "bad-substitute": "An amendment cannot be a minority report: its wording follows the proposal it amends.",
  "identity-changed": "You are signed in as someone else now. Nothing was saved; reload and check what you were doing.",
  "in-package": "This proposal is the committee's recommendation. Reopen it before declaring it a minority report.",
  "stale-revision": "Someone changed this since you opened it. Your text is kept: reload, then apply it again.",
  "stale-placement": "Someone recorded a change first. Review the history, then try again.",
  "stale-correction": "Someone recorded a change first. Review the history, then try again.",
  "status-changed": "This proposal's status changed since you opened it. Review the status that stands now, then hold it over again.",
  "stale-decision": "The committee's decision changed since you started this. Review it against the decision that stands now.",
  "stale-rationale": "Another explanation was accepted first. Review it, then send yours again if it is still needed.",
  "already-accepted": "That explanation has already been accepted.",
  "already-declined": "That explanation has already been declined.",
  "not-recommended": "Report explanations are for a recommendation the committee put in the report.",
  "stale-voted-revision": "The wording voted on has changed since this was written. Review it against the decision that stands now.",
  "not-rationale": "That heading is not one the report template designates for the explanation.",
  "minority-report": "A minority report keeps the words its signers signed.",
  "minority-report-recommend": RECOMMEND_A_REPORT,
  "not-in-package":
    "Only a recommendation in the report can be placed. To change whether the committee recommends it, reopen its decision.",
  "nothing-to-correct": "That record has no count to correct.",
  "count-unchanged": "That is the count already recorded.",
  "votes-required": "Enter the votes cast: a count with at least one vote, or a roll call with at least one member present.",
  "stale-base": "The text this was written on has changed. Your text is kept: reload and check it.",
  "parent-behind": "Its parent is on an earlier text. Its author, the chair or an admin can update it first.",
  "confirm-required": "Opening the instance needs your explicit confirmation.",
  "needs-wording": "This needs wording that changes the adopted text.",
  "already-filed": "This idea has already been filed.",
  "idea-resolved": "This was resolved or taken back. Reopen it before filing it.",
  "target-behind": "This proposal is on an earlier text. It must be updated before wording can be suggested.",
  "idea-behind":
    "This wording was written on an earlier adopted text, so no change to it can be suggested. Post a reply with your wording instead; its author can write it again on the current text.",
  "stale-suggestion": "The target wording changed. Review the suggestion against the current wording.",
  "suggestion-wording-changed":
    "Your wording no longer matches the suggestion you reviewed, or no longer changes its document. Reopen the suggestion, or continue without it.",
  "suggestion-reviewed": "This suggestion has already been reviewed.",
  "text-unchanged": "The proposed wording is unchanged.",
  "filing-key-used": "This draft has a filing on record with different wording or details. Check the record before proceeding.",
  "visibility-changed": "Who can read this site has changed. Check who will see this, then send it again.",
  "not-closed": "Its cycle has not closed, so it has no outcome yet.",
  "vote-open": "This can be changed once the vote is closed.",
  "settings-changed": "These settings changed since this page was read. Reload the page, then make your change again.",

  "third-degree":
    "The app supports two levels of amendment. Amend the proposal or its first-level amendment instead, or ask the chair to record agreed wording.",
  "amendment-pending":
    "The vote on an amendment to this wording is open. It has to be decided first; otherwise it would lose the wording it amends.",
  "amendment-adopted": "An adopted amendment to this proposal has not been folded in yet. Fold it in first, then record the wording.",
  "manner-required": "Say how it was decided: by consensus, a count of yes and no, a roll call, or without objection.",
  "note-required": "Say why you are acting on someone else's draft.",
  "too-deep": "That would be too many levels of amendment.",
  exists: "That person already has a different role in this set.",
  self: "You cannot do that to yourself.",
  "no-roles": "That person holds no role to change.",
  "already-admin": "That person is already an instance admin, who can import any set.",
  "set-exists": "A set with that id already exists. Choose another id in config.yml, or ask an admin to replace it.",
  "not-empty": "This set already has proposals, so only an admin can change it from here.",
  "has-people": "Someone still holds a role in this set. Remove its people first.",
  "not-found": "That could not be found. It may have been removed.",
  "unknown-alternative": "One of the competing versions named is not in this document set.",
  "too-large": "That is too large to save.",
  "too-many-lines": "This wording has too many lines to save: the limit is twice the adopted document's lines plus 200.",
  "too-many-ideas":
    "There are already 20 open comments and suggested wordings by this person on this document. Resolve or take back one first.",
  "hold-changed": "The hold-over changed while you were looking. Check it and try again.",
  decided: "It has been decided, so that cannot change.",
  folded: "It has been folded into its parent.",
  "out-of-package": "This proposal is no longer recommended.",
  "not-behind": "It is already up to date.",
  "rebase-conflict": "Its change overlaps with the current text. Revise the proposal to resolve the conflict.",
  "already-in-base": "Its change is already in the adopted text.",
  "tables-invalid": "The list of members is not in a state that is safe to change. Ask an admin.",
  "sign-in-busy": "Another change to the sign-in list is still running. Try again in a minute.",
  "no-admin-in-archive": "That backup would leave nobody as an admin, so it was not restored.",
  "bad-date":
    "That date was not accepted. Dates run from 2000 to today. If the date is today's, this device's clock may be ahead: check its date and time.",
  "bad-request":
    "That was not accepted: check what you entered. (For example, text-direction controls and tag characters are invisible and refused, as are quotes or lists nested very deep.)",
  "invalid-archive": "The backup was not accepted because some of its records are not valid. The details are listed below.",
  "bad-yaml": "That is not valid YAML, or it uses aliases (&name and *name), which are not accepted.",
  locked: "Its vote is open or it is decided, so its wording cannot change.",
  closed: "This proposal is closed.",
  "parent-closed": "A proposal it amends is closed.",
  "suggestion-elsewhere":
    "That is not the passage this wording was suggested for. Choose the same words it was made on, or propose your own amendment.",
  "tie-changed": "What one of these goes with changed a moment ago, so nothing was saved. Check it, then try again.",
  "group-full": "No more than 20 proposals can go together.",
  "competing-tie": "Two of these are competing versions of each other, so they cannot go together.",
  "not-open": "It is no longer open: it was withdrawn or its cycle closed.",
  "bad-tie": "That proposal cannot go with this one: it is an amendment, a minority report, withdrawn or closed.",
  "goes-with": "The two go together, so they cannot be competing versions. Take one out under “Goes with” first.",
  "related-alternative": "A proposal and its amendments cannot be competing versions of each other.",
  "amendment-locked": "The vote on an amendment of it is open.",
  "not-withdrawn": "It is not withdrawn.",
  "cycle-over": "Its cycle has closed, so it can’t be restored. Propose it again in this cycle.",
  conflict: "Another change landed first. Reload and try again.",
  "address-in-use": "That address already belongs to someone on the list.",
  "term-incomplete": "Finish the previous new term (clear its committee's roles) before closing another cycle.",
  "cycle-report-too-large":
    "The report of this cycle is too large to store, even with comments left out, usually because of long reasons. Ask authors to shorten long reasons in proposals still being drafted, then try again. The cycle remains open.",
  "invalid-backup-file": "That file is not a backup, or it is incomplete.",
  "backup-interrupted": "The backup transfer was interrupted, and the live record was not changed. Try again.",
  "backup-version-changed": "The records changed during export. Download the backup again.",
  "restore-busy": "Another backup restore is in progress.",
  "restore-conflict":
    "Somebody saved a change while the backup was being read, so nothing was restored. Start again. If it keeps happening, take that person's role away first; History shows who.",
  "restore-expired": "The restore session expired. Start the restore again.",
  "restore-storage-full": "There is not enough database space for this restore. The live record was not changed.",
  "term-advanced": "This new term has already moved on. Check the current record.",
  "archive-changed": "The record changed after the archive was downloaded. Download the cycle archive again before clearing roles.",
  "rows-changed": "The open proposals changed since this list was read. Check the list again.",
  "too-many-open":
    "More than 2,000 proposals are open, which is more than one close can take. Decided ones count and cannot be withdrawn; withdraw undecided ones no longer wanted, then try again.",
  "cycle-used":
    "The cycle cannot be changed this way: filed proposals sit under the current cycle, or that cycle name was used before. To move on, start a new term with an unused name.",
  "passed-first":
    "This wording passed once and is up for ratification as it stands. To change it, re-file it as a new first-passage proposal.",
  "invalid-config": "Some settings were not accepted: check what you entered.",
  forbidden: "Your role does not allow that.",
  "not-on-list": "This address is not on the committee's list.",
  "signed-out": "You are signed out. Sign in again; your text is kept.",
  "rate-limited": "Too many changes at once. Wait a moment and try again.",
  "parent-decided": "The wording it amends has been decided. Reopen that decision first.",
  "not-considering": "Its vote is not open any more.",
  "not-standing": "That decision no longer stands.",
  "group-changed": "Something here changed since the list was read. Nothing was recorded.",
  "fold-conflict":
    "Its change overlaps with a later change to the proposal it amends. Reopen it, close the vote, revise it, then decide it again.",
  "not-adopted": "It has not been adopted, so it cannot be folded in.",
  "reopen-changed": "The decisions this would reopen changed. Review the updated list, then confirm again.",
  "open-amendments": "An amendment to it is still to be decided or folded in. Settle that one first.",
  "access-not-configured": "Adding or removing people is not set up on this site yet. Ask an admin.",
  "base-unavailable": "The text this was based on can no longer be found.",
  "review-not-configured": "Machine review is not set up for this site. Ask an admin.",
  "confirm-third-party": "Confirm that proposal and adopted text may be sent to the review service.",
  "invalid-settings": "Some settings were not accepted: check what you entered.",
  "review-running": "A review is already running.",
  "review-instance-limit": "This site’s hourly review limit is reached.",
  "review-person-limit": "You have reached your hourly review limit.",
  stale: "The wording changed; reload and try again.",
  "review-unconfirmed": "Reviews are paused until an admin confirms the review service.",
  "review-off": "Machine review is turned off.",
};
export const refusalText = (r: Refusal): string =>
  r.error === "group-changed" && r.problems?.length
    ? `Nothing was recorded: ${r.problems.map((id) => `#${id}`).join(", ")} changed since the list was read.`
    : (WORDS[r.error] ?? `The change was refused (${r.status}).`);

/** Stale-tab guard (SPEC §15): read `/api/version` before a write and refuse when this page is not the deployed engine and formats. */
async function ensureFresh(current: () => boolean): Promise<void> {
  let version;
  try {
    version = await loadVersion();
  } catch (e) {
    if (current() && e instanceof SnapshotRefused) {
      // The session ended: reading the record drops it and shows the access-ended screen; the write is never sent. Say "ended"
      // only when that read confirmed it, never over a record still shown.
      await refreshSnapshot().catch(() => {});
      if (accessRefused.get()) throw new Error("Your session has ended. Sign in again to save.");
    }
    throw new Error("Couldn't check the current version. Try again.");
  }
  if (!version) throw new Error("Couldn't check the current version. Try again.");
  if (!checkVersion(version)) throw new Error("A newer version of this site is available — reload before saving.");
}

/** What one browser save came to (SPEC §7, §15). Screens map it to feedback; recovery after `uncertain` or `saved-refresh-failed` only reads the record. */
type SaveOutcome =
  | { kind: "preflight-failed"; message: string }
  | { kind: "refused"; refusal: Refusal }
  | { kind: "uncertain" }
  | { kind: "saved"; data: Record<string, unknown> }
  | { kind: "saved-refresh-failed"; data: Record<string, unknown> };

export type WriteRequest = (post: typeof send, owner: string) => Promise<Outcome>;

/** A set made where none has that id yet; one that has is never replaced (SPEC §10). */
export const createSet =
  (config: SetConfig, files: Record<string, string>): WriteRequest =>
  (post) =>
    post("/api/admin/import-set", { config: JSON.stringify(config), files, create: true });

const DOING: Record<string, string> = {
  title: "Changing the title of",
  assign: "Assigning",
  rebase: "Updating",
  edit: "Saving the change to",
  agree: "Recording the agreed wording on",
  correction: "Correcting the count on",
  "hold-over": "Holding over",
  "hold-over/undo": "Undoing the hold-over of",
  placement: "Recording the placement vote on",
  alternatives: "Saving the competing versions of",
  "minority-report": "Saving the minority report change on",
  rationale: "Saving the report reason for",
  "rationale/accept": "Saving the report reason for",
  "rationale/decline": "Declining the report reason for",
  fold: "Folding in",
};

/** A write on one proposal in words, from what was sent: null for every other write. */
export function writeNamed(path: string, body: unknown): { set: string; number: number; doing: string } | null {
  const b = body as { set?: unknown; number?: unknown; event?: unknown; action?: unknown };
  const own = /^\/api\/proposal\/(\d+)\/(.+)$/.exec(path);
  const number = own ? Number(own[1]) : b?.number;
  const doing = own
    ? own[2] === "withdraw"
      ? b.action === "restore"
        ? "Restoring"
        : "Withdrawing"
      : DOING[own[2]!]
    : path === "/api/status"
      ? b.event === "consider"
        ? "Opening the vote on"
        : "Recording the status of"
      : path === "/api/comment"
        ? "Posting your comment on"
        : path === "/api/admin/outcome"
          ? "Recording what became of"
          : undefined;
  return doing && typeof b?.set === "string" && typeof number === "number" ? { set: b.set, number, doing } : null;
}

/**
 * The one write path: version check (no POST if it fails), one POST, then one snapshot read after a confirmed save.
 * `onConfirmed` runs once, before the refresh, so a screen can clear its draft before the snapshot changes under it.
 * Errors from `request` other than `WriteUncertain` (a screen's own preparation) propagate to the caller.
 * `writeRecovery` is `pending` for the whole span, app-wide, so no screen can start a second write while one is in flight.
 */
export async function saveWrite(
  request: WriteRequest,
  onConfirmed?: (data: Record<string, unknown>) => void,
  readPrivate?: () => Promise<unknown>,
): Promise<SaveOutcome> {
  // One write at a time, app-wide: a recovery or a write in flight forbids another (the screens disable their controls too).
  if (writeRecovery.get() !== null)
    return { kind: "preflight-failed", message: "Wait for the last change to finish, or check the record, before trying again." };
  // With no session held the Worker could not be told whose save this is, and would record it as whoever Access names now.
  const owner = session.get()?.activityOwner;
  if (!owner) return { kind: "preflight-failed", message: "You are not signed in here. Sign in again to save." };
  writeRecovery.set("pending");
  const epoch = sessionEpoch();
  // A sign-out while this save waits drops the lock with the session; a late outcome must not free or open anything in the next one.
  const stale = () => sessionEpoch() !== epoch;
  // A screen must not act on a late outcome in the next session (notices, navigation, clearing a draft): it is told only that the person signed out.
  const signedOutMeanwhile: SaveOutcome = {
    kind: "preflight-failed",
    message: "You signed out while this was saving. Sign in and check the record before trying again.",
  };
  try {
    await ensureFresh(() => !stale());
  } catch (e) {
    if (stale()) return { kind: "preflight-failed", message: "You signed out. Sign in again to save." };
    writeRecovery.set(null);
    return { kind: "preflight-failed", message: e instanceof Error ? e.message : "Couldn't check the current version. Try again." };
  }
  let out: Outcome;
  if (stale()) return { kind: "preflight-failed", message: "You signed out. Sign in again to save." };
  let sent: ReturnType<typeof writeNamed> = null;
  try {
    out = await request((path, body, fetchImpl) => {
      if (stale()) return Promise.reject(new Error(signedOutMeanwhile.message));
      sent = writeNamed(path, body);
      return send(path, body, fetchImpl, owner);
    }, owner);
  } catch (e) {
    if (stale()) return signedOutMeanwhile;
    if (e instanceof WriteUncertain) {
      setPrivateRecovery(readPrivate);
      unconfirmedWrite.set(sent);
      writeRecovery.set("uncertain");
      return { kind: "uncertain" };
    }
    writeRecovery.set(null);
    throw e;
  }
  if (stale()) return signedOutMeanwhile;
  if (!out.ok) {
    writeRecovery.set(null);
    // The form showed an audience that is no longer true: read the record now, so the line is right before the next press.
    if (out.refusal.error === "visibility-changed") void readPassively().catch(() => {});
    return { kind: "refused", refusal: out.refusal };
  }
  try {
    onConfirmed?.(out.data);
  } catch {
    /* the write is confirmed whatever the screen's callback does */
  }
  if (stale()) return signedOutMeanwhile;
  setPrivateRecovery(readPrivate);
  try {
    if (readPrivate) await checkWriteRecord();
    else await refreshSnapshot();
  } catch {
    if (stale()) return signedOutMeanwhile;
    writeRecovery.set("refresh");
    return { kind: "saved-refresh-failed", data: out.data };
  }
  if (stale()) return signedOutMeanwhile;
  setPrivateRecovery();
  writeRecovery.set(null);
  return { kind: "saved", data: out.data };
}

/** The item before the committee (SPEC §5) and the set's newest event; null when no meeting is on, or when this person may not know. */
export async function loadMeetingItem(set: string, fetchImpl: typeof fetch = fetch): Promise<{ item: string; last: number } | null> {
  const response = await fetchImpl("/api/meeting?" + new URLSearchParams({ set }), {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  if (response.type === "opaqueredirect" || [401, 403, 404].includes(response.status)) return null;
  if (response.ok && !response.headers.get("content-type")?.includes("json")) return null;
  if (!response.ok) throw new Error("Couldn’t read the meeting.");
  const data: unknown = await response.json();
  return isObj(data) && typeof data["item"] === "string" ? { item: data["item"], last: Number(data["last"] ?? 0) } : null;
}

export type RankingsView = { rankings: Ranking[]; mine: Omit<Ranking, "name"> | null };
export async function loadRankings(set: string, fetchImpl: typeof fetch = fetch): Promise<RankingsView | null> {
  const response = await fetchImpl("/api/rankings?" + new URLSearchParams({ set }), {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  if (response.type === "opaqueredirect" || [401, 403, 404].includes(response.status)) return null;
  if (response.ok && !response.headers.get("content-type")?.includes("json")) return null;
  if (!response.ok) throw new Error("Couldn’t load rankings.");
  const data = await response.json();
  if (!Array.isArray(data?.rankings)) throw new Error("Invalid rankings.");
  return data;
}
