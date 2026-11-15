// Committee access: personal-token storage (SPEC.md §10).
// The token only ever leaves via init.headers (apiFetch) and is never logged or rendered.
import { atom } from "nanostores";
import { apiFetch } from "./api";

export type AccessMode = "personal-token";

export type AccessProvider = {
  mode: AccessMode;
  token(): string;
  name(): string;
  forget(): void;
};

export const JOIN_COPY =
  "Your name, proposals and comments are permanent and visible to everyone who can read this committee's proposals. " +
  "Comments can be removed on request by an admin; names in the change history cannot.";

// --- storage: localStorage when remembered, otherwise module memory ---

type Stored = { mode: AccessMode; name: string; token: string };
export const accessChanged = atom(0);
const notifyAccess = () => accessChanged.set(accessChanged.get() + 1);
const memory = new Map<string, Stored>();
const keyOf = (set: string): string => `librecanon/access/${set}`;

function readLocal(set: string): Stored | null {
  try {
    const raw = localStorage.getItem(keyOf(set));
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

export function loadAccess(set: string): Stored | null {
  return readLocal(set) ?? memory.get(set) ?? null;
}

export function saveAccess(set: string, data: Stored, remember: boolean): void {
  if (remember) {
    try {
      localStorage.setItem(keyOf(set), JSON.stringify(data));
      memory.delete(set);
    } catch {
      memory.set(set, data);
    }
  } else {
    try {
      localStorage.removeItem(keyOf(set));
    } catch {
      /* no localStorage (tests/SSR): memory only */
    }
    memory.set(set, data);
  }
  notifyAccess();
}

export function forgetAccess(set: string): void {
  memory.delete(set);
  try {
    localStorage.removeItem(keyOf(set));
  } catch {
    /* ignore */
  }
  notifyAccess();
}

/** Discard cached credentials on a 401; viewing is unaffected. Returns true when discarded. */
export function discardOn401(set: string, status: number): boolean {
  if (status !== 401) return false;
  forgetAccess(set);
  return true;
}

export function getAccess(set: string): AccessProvider | null {
  const s = loadAccess(set);
  if (!s) return null;
  return {
    mode: s.mode,
    token: () => loadAccess(set)?.token ?? (() => { throw new Error("Credentials missing: join again."); })(),
    name: () => loadAccess(set)?.name ?? "",
    forget: () => forgetAccess(set),
  };
}

// --- join ---

async function validatePush(token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  let res: Response;
  try {
    res = await apiFetch("", { headers: { authorization: `Bearer ${token}` } }, fetchImpl);
  } catch {
    throw new Error("Could not reach GitHub. Check your connection and try again.");
  }
  if (res.status === 401) throw new Error("Unauthorized (401): join again.");
  if (!res.ok) throw new Error("GitHub rejected the credentials. Ask the admin for help.");
  const repo = (await res.json()) as { permissions?: { push?: boolean } };
  if (!repo.permissions?.push) throw new Error("GitHub rejected the credentials. Ask the admin for help.");
}

/** Personal-token mode: no decrypt, no name markers written — the account is the evidence. */
export async function joinWithToken(
  set: string,
  name: string,
  token: string,
  remember: boolean,
  fetchImpl?: typeof fetch,
): Promise<AccessProvider> {
  await validatePush(token.trim(), fetchImpl);
  saveAccess(set, { mode: "personal-token", name, token: token.trim() }, remember);
  const provider = getAccess(set);
  if (!provider) throw new Error("Join failed. Try again.");
  return provider;
}
