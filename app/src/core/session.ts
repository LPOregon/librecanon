import { atom } from "nanostores";
import { ROLES } from "./members";

export type Session = { name: string; admin: boolean; roles: Record<string, string> };
export const session = atom<Session | null>(null);

let requestId = 0;
export async function loadSession(fetchImpl: typeof fetch = fetch): Promise<void> {
  const current = ++requestId;
  session.set(null);
  try {
    const response = await fetchImpl("/api/session", { cache: "no-store" });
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
export async function ensureWorkerSession(fetchImpl: typeof fetch = fetch, go: (url: string) => void = (url) => window.location.assign(url)): Promise<void> {
  if (session.get()?.name) return;
  if (await whoami(fetchImpl)) { await loadSession(fetchImpl); return; }
  try {
    if (typeof sessionStorage !== "undefined" && typeof window !== "undefined") sessionStorage.setItem("librecanon/return", window.location.hash);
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
