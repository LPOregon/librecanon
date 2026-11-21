import { atom } from "nanostores";
import { DRAFT_PREFIX } from "./edit/draft";
import type { Seed } from "./edit/selection";
import { ROLES } from "./members";

export type Session = { name: string; admin: boolean; roles: Record<string, string> };
export const session = atom<Session | null>(null);
/** Signed in at Access but not in the committee's tables (`403 not-on-list`): the app shows a standing banner, never a dead Sign in (SPEC §8). */
export const notOnList = atom<boolean>(false);

let requestId = 0;
export async function loadSession(fetchImpl: typeof fetch = fetch): Promise<void> {
  const current = ++requestId;
  session.set(null);
  try {
    const response = await fetchImpl("/api/session", { cache: "no-store" });
    // Only an answer decides the banner (it stays up through a pending or failed lookup, so a window focus does not make it flicker).
    const refused = !response.ok && response.status === 403 && ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error === "not-on-list";
    if (current === requestId) notOnList.set(refused);
    if (!response.ok) return;
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const data = value as Record<string, unknown>;
    if (typeof data["name"] !== "string" || typeof data["admin"] !== "boolean" || !data["roles"] || typeof data["roles"] !== "object" || Array.isArray(data["roles"])) return;
    const roles = data["roles"] as Record<string, unknown>;
    if (!Object.entries(roles).every(([set, role]) => /^[a-z0-9][a-z0-9-]*$/.test(set) && (ROLES as readonly unknown[]).includes(role))) return;
    if (current === requestId) session.set({ name: data["name"], admin: data["admin"], roles: roles as Record<string, string> });
  } catch {
    // A failed lookup never leaves earlier browser rights active.
  }
}

/** What to reopen once the person is signed in again, stashed with the route: the editor on a selection, or (no seed) the New proposal chooser. */
export type Resume = { set: string; seed?: Seed };
export const pendingResume = atom<Resume | null>(null);

export const RETURN_KEY = "librecanon/return";
/** What the Access trip must bring back: the route, and a selection to reopen. Held in `sessionStorage`, so sign-out and closing the tab clear it (SPEC §20). */
export type ReturnStash = { hash: string; resume?: Resume };

/** The stashed return, removed as it is read; null when there is none or it is not ours. */
export function takeReturn(store: Pick<Storage, "getItem" | "removeItem"> | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage): ReturnStash | null {
  try {
    const raw = store?.getItem(RETURN_KEY);
    if (!raw) return null;
    store!.removeItem(RETURN_KEY);
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || typeof (v as ReturnStash).hash !== "string") return null;
    const resume = (v as ReturnStash).resume;
    if (!resume || typeof resume.set !== "string") return { hash: (v as ReturnStash).hash };
    const seed = resume.seed;
    if (seed === undefined) return { hash: (v as ReturnStash).hash, resume: { set: resume.set } };
    const whole = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
    if (typeof seed.docId !== "string" || !whole(seed.start) || !whole(seed.end) || seed.start > seed.end || (seed.baseSha !== undefined && typeof seed.baseSha !== "string")) return { hash: (v as ReturnStash).hash };
    return { hash: (v as ReturnStash).hash, resume: { set: resume.set, seed: { docId: seed.docId, start: seed.start, end: seed.end, ...(seed.baseSha !== undefined && { baseSha: seed.baseSha }), ...(seed.section === true && { section: true }) } } };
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
  try {
    const response = await fetchImpl("/api/whoami", { cache: "no-store" });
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
export async function ensureWorkerSession(fetchImpl: typeof fetch = fetch, go: (url: string) => void = (url) => window.location.assign(url), resume?: Resume): Promise<void> {
  if (session.get()?.name) return;
  if (await whoami(fetchImpl)) {
    await loadSession(fetchImpl);
    if (resume && session.get()?.name) pendingResume.set(resume);
    return;
  }
  try {
    if (typeof sessionStorage !== "undefined" && typeof window !== "undefined") sessionStorage.setItem(RETURN_KEY, JSON.stringify({ hash: window.location.hash, ...(resume && { resume }) } satisfies ReturnStash));
  } catch { /* the sign-in trip matters, not the stash */ }
  go("/api/login");
}

/** The keys the retired token sign-in left in a browser. Drafts (`librecanon/draft/*`) are the person's own words and stay. */
const isLegacyToken = (key: string): boolean => key.startsWith("librecanon/access/") || key === "librecanon/token" || key === "librecanon/admin-token";

/** Forget any remembered personal token (SPEC §20: no browser holds a credential beyond its Access session). */
export function forgetLegacyTokens(store: Pick<Storage, "length" | "key" | "removeItem"> | undefined = typeof localStorage === "undefined" ? undefined : localStorage): void {
  try {
    if (!store) return;
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => k !== null && isLegacyToken(k));
    for (const k of keys) store.removeItem(k);
  } catch {
    /* storage may be blocked; there is then nothing to forget */
  }
}

/**
 * Leave: remove the browser's unsent wording and the stored return route (a shared-device privacy measure, SPEC §20), then go top-level to
 * Access's logout, a navigation so the CSP is unchanged. Each step is on its own: blocked storage (Safari private mode throws) never stops the sign-out.
 */
export function signOut(
  local: Pick<Storage, "length" | "key" | "removeItem"> | undefined = typeof localStorage === "undefined" ? undefined : localStorage,
  tab: Pick<Storage, "removeItem"> | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
  go: (url: string) => void = (url) => window.location.assign(url),
): void {
  try {
    if (local) for (const k of Array.from({ length: local.length }, (_, i) => local.key(i)).filter((k): k is string => k !== null && k.startsWith(DRAFT_PREFIX))) local.removeItem(k);
  } catch { /* nothing more can be forgotten */ }
  try {
    tab?.removeItem(RETURN_KEY);
  } catch { /* as above */ }
  session.set(null);
  notOnList.set(false);
  go("/cdn-cgi/access/logout");
}
