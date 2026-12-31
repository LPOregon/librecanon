import { SAMPLE, sampleAsked } from "./sample";
import {
  accessRefused,
  COMMENT_DRAFTS,
  forgetRecord,
  readInto,
  readPassively,
  refreshSnapshot,
  resumeRecordAccess,
  snapshot,
  setPrivateRecovery,
  writeRecovery,
} from "./state";
import { atom } from "nanostores";
import { ownedDraftPrefix, signoutClears } from "./edit/draft";
import { ACTIVITY_PREFIX, keptAtSignOut } from "./activityKeys";
import { SUGGESTION_DRAFTS } from "./edit/suggestionDraft";
import type { SelectionHit } from "./edit/selection";
import { hashFor, parseHash } from "./route";
import { ROLES } from "./members";

/** `founding`: the founding-chair grant (SPEC §10): "" may import one new set, a set id may replace or seed that set while it is empty. */
export type Session = { name: string; admin: boolean; roles: Record<string, string>; founding?: string; activityOwner?: string };
export const session = atom<Session | null>(null);
/** Signed in at Access but not in the committee's tables (`403 not-on-list`): the app shows a standing banner, never a dead Sign in (SPEC §8). */
export const notOnList = atom<boolean>(false);
/** That person's own storage key, so their unsent wording can be shown to them. It is no session: no name, roles or rights. */
export const notOnListOwner = atom<string | undefined>(undefined);
/** That person's own address, for them to read: in memory only. undefined until it is asked for, null when it could not be read. */
export const notOnListAddress = atom<string | null | undefined>(undefined);

export const SIGNOUT_KEY = "librecanon:sign-out";
let signedOutInBrowser = false;
let requestId = 0;
let epoch = 0;
let lastOwner: string | undefined;
/** A save that began before sign-out or an account switch must not touch the next session. */
export const sessionEpoch = (): number => epoch;
let pendingSession: Promise<void> | undefined;
let answered!: () => void;
/** Settles once the first session answer is in (or a sign-out decides it): until then a null session means "not known yet", not "nobody". */
export const firstSession = new Promise<void>((resolve) => (answered = resolve));

/** `timed`: a check nobody asked for, which acts only on an answer. */
export function loadSession(fetchImpl: typeof fetch = fetch, timed = false): Promise<void> {
  if (signedOutInBrowser) return Promise.resolve();
  const pending = readSession(fetchImpl, timed);
  pendingSession = pending;
  return pending.finally(() => {
    if (pendingSession === pending) pendingSession = undefined;
  });
}

/** An action in flight waits for any focus-triggered session check before rechecking its permissions. */
export async function settleSession(): Promise<void> {
  while (pendingSession) await pendingSession;
}

// The rights held stay until the lookup answers, and an unchanged answer changes nothing: every window focus asks again (a closing file
// picker is one), and dropping them first tore down the open form. A refused, failed or unreadable answer drops them (SPEC §8 Sign-in).
async function readSession(fetchImpl: typeof fetch, timed: boolean): Promise<void> {
  const current = ++requestId;
  const { found, unlisted, owner: unlistedOwner, failed } = await lookUp(fetchImpl);
  if (current !== requestId) return;
  if (timed && failed) return; // a moment without an answer must not close an open form
  // Someone not on the list has no session, but is still a different person from the last one.
  const owner = found ? (found.activityOwner ?? found.name) : unlistedOwner;
  let reopen = false;
  if (owner !== undefined) {
    if (lastOwner !== undefined && owner !== lastOwner) {
      // An open record is anyone's to read: someone not on the list gets it back, read anonymously (as after a sign-out elsewhere).
      reopen = !found && !!snapshot.get() && snapshot.get()?.visibility !== "private";
      clearTabSession();
      resetSessionState();
    }
    lastOwner = owner;
  }
  // Only an answer decides the banner (it stays up through a pending or failed lookup, so a window focus does not make it flicker).
  if (unlisted !== undefined) {
    if (!unlisted || unlistedOwner !== notOnListOwner.get()) notOnListAddress.set(undefined);
    notOnList.set(unlisted);
    notOnListOwner.set(unlistedOwner);
  }
  // Both sides are built by lookUp, in one key order (roles sorted), so equal text means nothing changed.
  if (JSON.stringify(found) !== JSON.stringify(session.get())) session.set(found);
  answered();
  if ((found && resumeRecordAccess()) || reopen) void refreshSnapshot().catch(() => {});
  // Not waited for: what the answer above changes, and whoever waits for it, does not depend on the address.
  if (unlisted && !notOnListAddress.get())
    void whoami(fetchImpl).then((address) => {
      // A newer check of the same person does not make the answer stale; another person, or a sign-out, does.
      if (notOnList.get() && notOnListOwner.get() === unlistedOwner && (address || !notOnListAddress.get())) notOnListAddress.set(address);
    });
}

/** The once-a-minute check of an open page: a changed role is taken on, and when the session is gone the record is read, so a private one is dropped. */
export async function checkOpenPage(): Promise<void> {
  const had = session.get();
  await loadSession(fetch, true);
  if (had && !session.get()) await readPassively().catch(() => {});
}

/** Whether `/api/session` has been asked since the record was refused: until then the shell does not know which reason to give. */
export const refusalAsked = atom(false);
accessRefused.listen((refused) => {
  if (refused) refusalAsked.set(false);
});

/** Try a refused record again, asking first who is signed in. `first`: straight after the refusal, when only a person on the list is worth another read. */
export async function tryRecord(first = false): Promise<void> {
  await loadSession(fetch, true);
  if (!first || session.get()) await refreshSnapshot().catch(() => {});
  refusalAsked.set(true);
}

/** What the shell shows in place of a record it does not hold; "record" when it holds one. */
export function shellView(s: {
  held: boolean;
  failed: boolean;
  refused: boolean;
  asked: boolean;
  unlisted: boolean;
  address: string | null | undefined;
}): "record" | "loading" | "not-listed" | "cannot-read" | "failed" {
  if (s.held) return "record";
  if (!s.failed && !s.refused) return "loading";
  if (s.unlisted) return s.address === undefined ? "loading" : "not-listed";
  if (s.refused) return s.asked ? "cannot-read" : "loading";
  return "failed";
}

/** Whom Access now names, beside `who`: the cookie is shared, so another window can change it unseen. "gone" is no session found, or no answer. */
export async function standing(who: Session, fetchImpl: typeof fetch = fetch): Promise<"same" | "other" | "gone"> {
  const { found } = await lookUp(fetchImpl);
  if (!found) return "gone";
  const other = found.activityOwner && who.activityOwner ? found.activityOwner !== who.activityOwner : found.name !== who.name;
  return other ? "other" : "same";
}

const isOwner = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);

async function lookUp(fetchImpl: typeof fetch): Promise<{ found: Session | null; unlisted?: boolean; owner?: string; failed?: boolean }> {
  if (SAMPLE) return { found: null };
  let unlisted: boolean | undefined;
  let unlistedOwner: string | undefined;
  const none = () => ({ found: null, ...(unlisted !== undefined && { unlisted }), ...(unlistedOwner && { owner: unlistedOwner }) });
  try {
    const response = await fetchImpl("/api/session", { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(30_000) });
    const refusal =
      response.status === 403 ? ((await response.json().catch(() => null)) as { error?: unknown; activityOwner?: unknown } | null) : null;
    unlisted = refusal?.error === "not-on-list";
    if (unlisted && isOwner(refusal!.activityOwner)) unlistedOwner = refusal!.activityOwner;
    if (!response.ok && response.status !== 403) void response.text().catch(() => {}); // read to its end, so its connection is free again
    if (!response.ok) return { ...none(), ...((response.status >= 500 || response.status === 429) && { failed: true }) };
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) return none();
    const data = value as Record<string, unknown>;
    if (
      typeof data["name"] !== "string" ||
      typeof data["admin"] !== "boolean" ||
      !data["roles"] ||
      typeof data["roles"] !== "object" ||
      Array.isArray(data["roles"])
    )
      return none();
    const roles = data["roles"] as Record<string, unknown>;
    if (!Object.entries(roles).every(([set, role]) => /^[a-z0-9][a-z0-9-]*$/.test(set) && (ROLES as readonly unknown[]).includes(role)))
      return none();
    const owner = data["activityOwner"];
    const founding = data["founding"];
    return {
      unlisted,
      found: {
        name: data["name"],
        admin: data["admin"],
        roles: Object.fromEntries(Object.entries(roles).sort()) as Record<string, string>,
        ...(typeof founding === "string" && /^(?:[a-z0-9][a-z0-9-]*)?$/.test(founding) && { founding }),
        ...(isOwner(owner) && { activityOwner: owner }),
      },
    };
  } catch {
    return { ...none(), failed: true };
  }
}

/** Passage and action to restore, including the source the member originally selected. */
export type PassageResume = {
  hash: string;
  pick: SelectionHit & { docId: string };
  action: "propose" | "menu";
  source: string;
  comparison?: "parent" | "current";
};
/** The passage intent, or the New proposal chooser. */
export type Resume = { set: string; passage?: PassageResume };
export const pendingResume = atom<Resume | null>(null);

export const RETURN_KEY = "librecanon/return";
/** What the Access trip must bring back: the route, and a selection to reopen. Held in `sessionStorage`, so sign-out and closing the tab clear it (SPEC §20).
 * Nobody is signed in when it is written, so it names no owner: reading it removes it, and after 15 minutes (`at`) it is not used. */
export type ReturnStash = { hash: string; resume?: Resume; at?: number };

const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const span = (start: unknown, end: unknown) => whole(start) && whole(end) && start <= end;

function validPassage(value: PassageResume | null, hash: string, set: string): value is PassageResume {
  if (!value || value.hash !== hashFor(parseHash(hash)) || typeof value.source !== "string") return false;
  const route = parseHash(hash);
  if ((route.kind !== "text" && route.kind !== "combine" && route.kind !== "proposal") || route.set !== set) return false;
  if (value.action !== "propose" && value.action !== "menu") return false;
  if (value.comparison !== undefined && value.comparison !== "parent" && value.comparison !== "current") return false;
  const pick = value.pick;
  return (
    !!pick &&
    typeof pick.docId === "string" &&
    typeof pick.quote === "string" &&
    Array.isArray(pick.paras) &&
    pick.paras.every((p) => Array.isArray(p) && p.length === 2 && span(p[0], p[1])) &&
    Array.isArray(pick.hunks) &&
    pick.hunks.every(
      (h) =>
        !!h &&
        span(h.start, h.end) &&
        Array.isArray(h.owners) &&
        h.owners.every((id) => typeof id === "string") &&
        (h.parentRelative === undefined || typeof h.parentRelative === "boolean"),
    ) &&
    (pick.paras.length > 0 || pick.hunks.length > 0)
  );
}

/** The stashed return, removed as it is read; null when there is none or it is not ours. */
export function takeReturn(
  store: Pick<Storage, "getItem" | "removeItem"> | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
): ReturnStash | null {
  try {
    const raw = store?.getItem(RETURN_KEY);
    if (!raw) return null;
    store!.removeItem(RETURN_KEY);
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || typeof (v as ReturnStash).hash !== "string") return null;
    const { hash, resume, at } = v as ReturnStash;
    if (at !== undefined && !(Date.now() - at <= 15 * 60_000)) return null;
    if (!resume || typeof resume.set !== "string" || Object.keys(resume).some((k) => k !== "set" && k !== "passage")) return { hash };
    if (resume.passage !== undefined)
      return { hash, ...(validPassage(resume.passage, hash, resume.set) && { resume: { set: resume.set, passage: resume.passage } }) };
    return { hash, resume: { set: resume.set } };
  } catch {
    return null;
  }
}

/** Any role in the set may comment; only a member or a chair may propose. */
export const mayComment = (who: Session | null, set: string): boolean => who?.roles[set] !== undefined;
/** Only a member or a chair may propose or amend; an alternate and a non-voting member may comment (SPEC §10). The Worker refuses the rest regardless. */
export const mayPropose = (who: Session | null, set: string): boolean => who?.roles[set] === "member" || who?.roles[set] === "chair";

/** The Access caller's email, or null when not signed in. A login page is never an identity. */
export async function whoami(fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (SAMPLE) return null;
  try {
    const response = await fetchImpl("/api/whoami", { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const email = (value as Record<string, unknown>)["email"];
    return typeof email === "string" && email.length > 0 ? email : null;
  } catch {
    return null;
  }
}

/**
 * Worker sign-in that stays on the current route. When the caller is already Access-signed-in the session loads in place; otherwise the
 * browser goes top-level to the Access-gated `/api/login`, which returns to `/` (SPEC §8 Sign-in). A plain reload would not do: on a
 * public or redacted instance `/` is not behind Access, so reloading it never reaches the login. The route is stashed first and
 * restored by App.svelte, because the hash may not survive Access's trip through the team domain.
 */
export async function ensureWorkerSession(
  fetchImpl: typeof fetch = fetch,
  go: (url: string) => void = (url) => window.location.assign(url),
  resume?: Resume,
): Promise<void> {
  if (SAMPLE) {
    sampleAsked.set(sampleAsked.get() + 1);
    return;
  }
  const onOrigin = () => !resume?.passage || resume.passage.hash === hashFor(parseHash(window.location.hash));
  if (session.get()?.name) {
    if (resume?.passage && onOrigin()) pendingResume.set(resume);
    return;
  }
  const started = sessionEpoch();
  signedOutInBrowser = false;
  const email = await whoami(fetchImpl);
  if (started !== sessionEpoch()) return;
  if (email) {
    await loadSession(fetchImpl);
    await settleSession();
    if (started === sessionEpoch() && resume && session.get()?.name && onOrigin()) pendingResume.set(resume);
    return;
  }
  if (!onOrigin()) return;
  try {
    if (typeof sessionStorage !== "undefined" && typeof window !== "undefined")
      sessionStorage.setItem(
        RETURN_KEY,
        JSON.stringify({ hash: window.location.hash, ...(resume && { resume }), at: Date.now() } satisfies ReturnStash),
      );
  } catch {
    /* the sign-in trip matters, not the stash */
  }
  go("/api/login");
}

type DraftStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
type TabStorage = Pick<Storage, "removeItem">;

function clearTabSession(tab: TabStorage | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage): void {
  try {
    tab?.removeItem(RETURN_KEY);
    tab?.removeItem(SUGGESTION_DRAFTS);
    tab?.removeItem(COMMENT_DRAFTS);
  } catch {
    /* storage can be blocked */
  }
}

/** The last sign-out (`SIGNOUT_KEY`) this tab has cleared for. */
const SIGNOUT_SEEN = "librecanon/sign-out-seen";

/** A tab that was not running when another signed out got no storage event: it drops its drafts and return stash when it next starts. */
export function catchUpSignOut(): void {
  try {
    const last = localStorage.getItem(SIGNOUT_KEY);
    if (last === null || last === sessionStorage.getItem(SIGNOUT_SEEN)) return;
    clearTabSession();
    sessionStorage.setItem(SIGNOUT_SEEN, last);
  } catch {
    /* storage can be blocked */
  }
}

function resetSessionState(): void {
  epoch++;
  pendingResume.set(null);
  setPrivateRecovery();
  writeRecovery.set(null);
  readInto.set(null);
  forgetRecord();
}

/** Sibling tabs pass null for shared storage: only the tab that initiated sign-out owns that cleanup. */
export function clearBrowserSession(
  local: DraftStorage | null | undefined = typeof localStorage === "undefined" ? undefined : localStorage,
  tab: TabStorage | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
): void {
  signedOutInBrowser = true;
  requestId++;
  // Only this sign-in's drafts go: a lapse without sign-out leaves another person's drafts under their own prefix, and sign-out keeps them for their return.
  const mine = ownedDraftPrefix(session.get()?.activityOwner ?? notOnListOwner.get());
  try {
    if (local)
      for (const k of Array.from({ length: local.length }, (_, i) => local.key(i))) {
        if (!k) continue;
        if (signoutClears(k, mine)) local.removeItem(k);
        else if (k.startsWith(ACTIVITY_PREFIX) && !k.startsWith(`${ACTIVITY_PREFIX}public:`)) {
          const kept = keptAtSignOut(k, local.getItem(k));
          local.removeItem(k);
          if (kept === null) continue;
          try {
            local.setItem(k, kept);
          } catch {
            /* a Done mark is lost; the clearing goes on */
          }
        }
      }
  } catch {
    /* nothing more can be forgotten */
  }
  clearTabSession(tab);
  lastOwner = undefined;
  session.set(null);
  answered();
  notOnList.set(false);
  notOnListOwner.set(undefined);
  notOnListAddress.set(undefined);
  resetSessionState();
}

/** Same-tab cleanup happens before the top-level Access logout. */
export function signOut(local?: DraftStorage, tab?: TabStorage, go: (url: string) => void = (url) => window.location.assign(url)): void {
  clearBrowserSession(local, tab);
  try {
    localStorage.setItem(SIGNOUT_KEY, crypto.randomUUID());
  } catch {
    /* Storage can be disabled. Logout still proceeds. */
  }
  catchUpSignOut(); // this tab is clear already: it need not clear again after signing back in
  go("/cdn-cgi/access/logout");
}

export type Unsent = { id: string; label: string; text: string };

/**
 * One person's unsent wording in this browser, as plain text to copy: the passage drafts (`localStorage`) and the suggestion drafts
 * (`sessionStorage`, keyed `[owner, set, target]`), each headed by its title and where it goes. It reads only. A person who is no longer
 * listed has no screen that opens a draft, and may have no record to find the place in: the words it was typed over say which it is.
 */
export function unsentWording(
  keys: readonly string[],
  read: (key: string) => string | null,
  suggestions: Record<string, { replacement?: unknown; excerpt?: unknown }>,
  owner: string | undefined,
): Unsent[] {
  const mine = ownedDraftPrefix(owner);
  if (mine === null) return [];
  const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
  // A stored draft may hold anything: each field is read on its own, so one bad value does not hide the rest.
  const list = (v: unknown) => (Array.isArray(v) ? v : []) as Array<Record<string, unknown> | null>;
  const short = (text: string) => {
    const words = text.split(/\s+/);
    return words.length > 8 ? `${words.slice(0, 8).join(" ")}…` : words.join(" ");
  };
  const block = (head: Array<[string, string]>, words: string) =>
    [
      head
        .filter(([, value]) => value)
        .map(([name, value]) => `${name}: ${value}`)
        .join("\n"),
      words,
    ]
      .filter(Boolean)
      .join("\n\n");
  const out: Unsent[] = [];
  for (const id of keys.filter((k) => k.startsWith(mine))) {
    try {
      const v = JSON.parse(read(id) ?? "null") as Record<string, unknown>;
      const motions = list(v["motions"]);
      const reasons = [list(v["body"]), ...motions.map((m) => [{ heading: "Title", text: m?.["title"] }, ...list(m?.["sections"])])]
        .flat()
        .filter((row) => str(row?.["text"]))
        .map((row) => `${str(row!["heading"])}\n${str(row!["text"])}`);
      const depends = str(v["condition"]);
      const words = [str(v["heading"]), str(v["text"]), ...new Set(reasons), depends && `Depends on\n${depends}`]
        .filter(Boolean)
        .join("\n\n");
      const title = str(v["title"]);
      const [, doc = "", target = "", , span = ""] = id.slice(mine.length).split("/");
      const [start, end] = span.split("-");
      const head: Array<[string, string]> = [
        ["Title", title],
        ["Document", doc],
        ["Written on", /^(~.*|adopted)$/.test(target) ? "" : `#${target.replace(/-r\d+$/, "")}`],
        // With no lines of its own (a new section) the draft holds the lines around the place.
        [start === end ? "Next to" : "In place of", str(v["ground"])],
      ];
      if (words)
        out.push({ id, label: title || motions.map((m) => str(m?.["title"])).find(Boolean) || short(words), text: block(head, words) });
    } catch {
      /* not a draft this can read */
    }
  }
  for (const [id, draft] of Object.entries(suggestions)) {
    const text = str(draft?.replacement);
    if (!text || !id.startsWith(`${JSON.stringify([owner]).slice(0, -1)},`)) continue;
    out.push({ id, label: short(text), text: block([["In place of", str(draft.excerpt)]], text) });
  }
  return out;
}
